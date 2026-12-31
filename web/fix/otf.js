// OpenType fonts with PostScript (CFF) outlines, as Adobe's fonts are:
// metrics, character map, and subsets for PDF (Type 1C, up to 255 glyphs each).
import { CFF_STD } from './cffstrings.js';

const u16 = (b, o) => (b[o] << 8) | b[o + 1];
const i16 = (b, o) => ((u16(b, o) << 16) >> 16);
const u32 = (b, o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;

export function sfntTables(b, face = 0) {
  let base = 0;
  if (b[0] === 0x74 && b[1] === 0x74 && b[2] === 0x63 && b[3] === 0x66) base = u32(b, 12 + face * 4);
  const n = u16(b, base + 4);
  const t = {};
  for (let i = 0; i < n; i++) {
    const r = base + 12 + i * 16;
    const tag = String.fromCharCode(b[r], b[r + 1], b[r + 2], b[r + 3]);
    t[tag] = { off: u32(b, r + 8), len: u32(b, r + 12) };
  }
  return { base, t, cff: b[base] === 0x4f && b[base + 1] === 0x54 && b[base + 2] === 0x54 && b[base + 3] === 0x4f };
}

// ------------------------------------------------------------------ CFF

function readIndex(b, o) {
  const count = u16(b, o);
  if (!count) return { items: [], end: o + 2 };
  const os = b[o + 2];
  const offAt = (i) => {
    let v = 0;
    for (let k = 0; k < os; k++) v = v * 256 + b[o + 3 + i * os + k];
    return v;
  };
  const dataStart = o + 3 + (count + 1) * os - 1;
  const items = [];
  for (let i = 0; i < count; i++) items.push(b.subarray(dataStart + offAt(i), dataStart + offAt(i + 1)));
  return { items, end: dataStart + offAt(count) };
}

function writeIndex(items) {
  if (!items.length) return Uint8Array.of(0, 0);
  const total = items.reduce((n, x) => n + x.length, 0) + 1;
  const os = total < 0x100 ? 1 : total < 0x10000 ? 2 : total < 0x1000000 ? 3 : 4;
  const out = new Uint8Array(3 + (items.length + 1) * os + total - 1);
  out[0] = items.length >> 8;
  out[1] = items.length & 255;
  out[2] = os;
  let off = 1, p = 3;
  const put = (v) => {
    for (let k = os - 1; k >= 0; k--) out[p + k] = v & 255, (v = Math.floor(v / 256));
    p += os;
  };
  put(off);
  for (const x of items) put((off += x.length));
  let d = 3 + (items.length + 1) * os;
  for (const x of items) {
    out.set(x, d);
    d += x.length;
  }
  return out;
}

/** a DICT as [[op, operands, rawOperandBytes]] */
function readDict(b) {
  const out = [];
  let ops = [], start = 0, i = 0;
  while (i < b.length) {
    const c = b[i];
    if (c <= 21) {
      let op = c;
      i++;
      if (c === 12) op = 1200 + b[i++];
      out.push([op, ops, b.subarray(start, i)]);
      ops = [];
      start = i;
    } else if (c === 28) {
      ops.push(i16(b, i + 1));
      i += 3;
    } else if (c === 29) {
      ops.push(u32(b, i + 1) | 0);
      i += 5;
    } else if (c === 30) {
      let s = '';
      i++;
      for (;;) {
        const v = b[i++];
        const nib = [v >> 4, v & 15];
        let end = false;
        for (const x of nib) {
          if (x === 15) { end = true; break; }
          s += x <= 9 ? x : x === 10 ? '.' : x === 11 ? 'E' : x === 12 ? 'E-' : x === 14 ? '-' : '';
        }
        if (end) break;
      }
      ops.push(parseFloat(s));
    } else if (c >= 32 && c <= 246) {
      ops.push(c - 139);
      i++;
    } else if (c >= 247 && c <= 250) {
      ops.push((c - 247) * 256 + b[i + 1] + 108);
      i += 2;
    } else if (c >= 251 && c <= 254) {
      ops.push(-(c - 251) * 256 - b[i + 1] - 108);
      i += 2;
    } else i++;
  }
  return out;
}

const int5 = (v) => Uint8Array.of(29, (v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
const opBytes = (op) => (op >= 1200 ? Uint8Array.of(12, op - 1200) : Uint8Array.of(op));
const cat = (parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
};

export class CffFont {
  constructor(b) {
    this.b = b;
    const hdr = b[2];
    const names = readIndex(b, hdr);
    const tops = readIndex(b, names.end);
    const strings = readIndex(b, tops.end);
    const gsubrs = readIndex(b, strings.end);
    this.name = names.items[0];
    this.top = readDict(tops.items[0]);
    this.stringsRaw = b.subarray(tops.end, strings.end);
    this.strings = strings.items;
    this.gsubrsRaw = b.subarray(strings.end, gsubrs.end);
    const get = (op) => this.top.find((e) => e[0] === op)?.[1];
    if (get(1230)) throw new Error('CID-keyed CFF fonts are not supported');
    this.charStrings = readIndex(b, get(17)[0]).items;
    const priv = get(18);
    this.privRaw = b.subarray(priv[1], priv[1] + priv[0]);
    this.priv = readDict(this.privRaw);
    const subrs = this.priv.find((e) => e[0] === 19)?.[1]?.[0];
    this.lsubrsRaw = subrs ? b.subarray(priv[1] + subrs, readIndex(b, priv[1] + subrs).end) : null;
    this.fontBBox = get(5) ?? [0, -250, 1000, 900];
    this.fontMatrix = get(1207) ?? [0.001, 0, 0, 0.001, 0, 0];
    // charset: SID of each glyph
    const n = this.charStrings.length;
    const sids = new Uint16Array(n);
    const cs = get(15)?.[0] ?? 0;
    if (cs > 2) {
      const fmt = b[cs];
      let p = cs + 1, g = 1;
      if (fmt === 0) for (; g < n; g++, p += 2) sids[g] = u16(b, p);
      else
        while (g < n) {
          const first = u16(b, p);
          const left = fmt === 1 ? b[p + 2] : u16(b, p + 2);
          p += fmt === 1 ? 3 : 4;
          for (let k = 0; k <= left && g < n; k++) sids[g++] = first + k;
        }
    } else for (let g = 1; g < n; g++) sids[g] = g; // ISOAdobe
    this.sids = sids;
  }

  /** horizontal ink extent of a glyph [xMin, xMax] in font units (control points; null when empty) */
  inkX(gid) {
    if (!this._ink) this._ink = new Map();
    if (this._ink.has(gid)) return this._ink.get(gid);
    let r = null;
    try {
      r = this.runCharString(gid);
    } catch {
      r = null;
    }
    this._ink.set(gid, r);
    return r;
  }

  runCharString(gid) {
    if (!this.lsubrs) this.lsubrs = this.lsubrsRaw ? readIndex(this.lsubrsRaw, 0).items : [];
    if (!this.gsubrs) this.gsubrs = readIndex(this.gsubrsRaw, 0).items;
    const bias = (n) => (n < 1240 ? 107 : n < 33900 ? 1131 : 32768);
    const lb = bias(this.lsubrs.length), gb = bias(this.gsubrs.length);
    let x = 0, y = 0, xMin = Infinity, xMax = -Infinity, stems = 0, haveWidth = false, done = false;
    const st = [];
    const pt = (dx, dy) => {
      x += dx;
      y += dy;
      if (x < xMin) xMin = x;
      if (x > xMax) xMax = x;
    };
    const move = (dx, dy) => {
      x += dx;
      y += dy;
    };
    const stemArgs = () => {
      if (!haveWidth && st.length % 2) st.shift();
      haveWidth = true;
      stems += st.length >> 1;
      st.length = 0;
    };
    const run = (cs, depth) => {
      let i = 0;
      while (i < cs.length && !done) {
        const v = cs[i];
        if (v >= 32 || v === 28) {
          if (v === 28) st.push(((cs[i + 1] << 24) >> 16) | cs[i + 2]), (i += 3);
          else if (v <= 246) st.push(v - 139), i++;
          else if (v <= 250) st.push((v - 247) * 256 + cs[i + 1] + 108), (i += 2);
          else if (v <= 254) st.push(-(v - 251) * 256 - cs[i + 1] - 108), (i += 2);
          else st.push(((cs[i + 1] << 24) | (cs[i + 2] << 16) | (cs[i + 3] << 8) | cs[i + 4]) / 65536), (i += 5);
          continue;
        }
        i++;
        switch (v) {
          case 1: case 3: case 18: case 23: stemArgs(); break;
          case 19: case 20:
            stemArgs();
            i += (stems + 7) >> 3;
            break;
          case 21:
            if (!haveWidth && st.length > 2) st.shift();
            haveWidth = true;
            move(st[0], st[1]);
            st.length = 0;
            break;
          case 22:
            if (!haveWidth && st.length > 1) st.shift();
            haveWidth = true;
            move(st[0], 0);
            st.length = 0;
            break;
          case 4:
            if (!haveWidth && st.length > 1) st.shift();
            haveWidth = true;
            move(0, st[0]);
            st.length = 0;
            break;
          case 5:
            for (let k = 0; k + 1 < st.length; k += 2) pt(st[k], st[k + 1]);
            st.length = 0;
            break;
          case 6: case 7: {
            let horiz = v === 6;
            for (const d of st) {
              horiz ? pt(d, 0) : pt(0, d);
              horiz = !horiz;
            }
            st.length = 0;
            break;
          }
          case 8:
            for (let k = 0; k + 5 < st.length; k += 6) pt(st[k], st[k + 1]), pt(st[k + 2], st[k + 3]), pt(st[k + 4], st[k + 5]);
            st.length = 0;
            break;
          case 24: {
            let k = 0;
            for (; k + 5 < st.length - 2; k += 6) pt(st[k], st[k + 1]), pt(st[k + 2], st[k + 3]), pt(st[k + 4], st[k + 5]);
            pt(st[k], st[k + 1]);
            st.length = 0;
            break;
          }
          case 25: {
            let k = 0;
            for (; k + 1 < st.length - 6; k += 2) pt(st[k], st[k + 1]);
            pt(st[k], st[k + 1]), pt(st[k + 2], st[k + 3]), pt(st[k + 4], st[k + 5]);
            st.length = 0;
            break;
          }
          case 26: case 27: {
            let k = 0;
            let d1 = 0;
            if (st.length % 4) d1 = st[k++];
            for (; k + 3 < st.length; k += 4) {
              if (v === 26) pt(d1, st[k]), pt(st[k + 1], st[k + 2]), pt(0, st[k + 3]);
              else pt(st[k], d1), pt(st[k + 1], st[k + 2]), pt(st[k + 3], 0);
              d1 = 0;
            }
            st.length = 0;
            break;
          }
          case 30: case 31: {
            let horiz = v === 31, k = 0;
            while (k + 3 < st.length) {
              const last = st.length - k === 5;
              if (horiz) pt(st[k], 0), pt(st[k + 1], st[k + 2]), pt(last ? st[k + 4] : 0, st[k + 3]);
              else pt(0, st[k]), pt(st[k + 1], st[k + 2]), pt(st[k + 3], last ? st[k + 4] : 0);
              k += last ? 5 : 4;
              horiz = !horiz;
            }
            st.length = 0;
            break;
          }
          case 10: case 29: {
            const n = st.pop() + (v === 10 ? lb : gb);
            const sub = (v === 10 ? this.lsubrs : this.gsubrs)[n];
            if (sub && depth < 10) run(sub, depth + 1);
            break;
          }
          case 11: return;
          case 14:
            if (!haveWidth && (st.length === 1 || st.length === 5)) st.shift();
            done = true;
            break;
          case 12: {
            const e = cs[i++];
            // flex family: points only
            if (e === 35) { for (let k = 0; k + 1 < 12; k += 2) pt(st[k], st[k + 1]); }
            else if (e === 34) { pt(st[0], 0), pt(st[1], st[2]), pt(st[3], 0), pt(st[4], 0), pt(st[5], -st[2]), pt(st[6], 0); }
            else if (e === 36) { pt(st[0], st[1]), pt(st[2], st[3]), pt(st[4], 0), pt(st[5], 0), pt(st[6], st[7]), pt(st[8], -(st[1] + st[3] + st[7])); }
            else if (e === 37) { const s0 = x, s1 = y; pt(st[0], st[1]), pt(st[2], st[3]), pt(st[4], st[5]), pt(st[6], st[7]), pt(st[8], st[9]); const dx = x - s0, dy = y - s1; Math.abs(dx) > Math.abs(dy) ? pt(st[10], -dy) : pt(-dx, st[10]); }
            st.length = 0;
            break;
          }
          default:
            st.length = 0;
        }
      }
    };
    run(this.charStrings[gid], 0);
    return xMin === Infinity ? null : [xMin, xMax];
  }

  glyphName(gid) {
    const sid = this.sids[gid];
    if (sid < CFF_STD.length) return CFF_STD[sid];
    const s = this.strings[sid - CFF_STD.length];
    return s ? String.fromCharCode(...s) : `g${gid}`;
  }

  /** a font of the given glyphs (gid 0 first), encoded with the given codes */
  subset(gids, codes) {
    const glyphs = [0, ...gids.filter((g) => g !== 0)];
    const enc = new Map(gids.map((g, i) => [g, codes[i]]));
    const charStrings = writeIndex(glyphs.map((g) => this.charStrings[g]));
    // charset (format 0) with the original names (SIDs; the string index is kept)
    const charset = new Uint8Array(1 + (glyphs.length - 1) * 2);
    glyphs.slice(1).forEach((g, i) => {
      charset[1 + i * 2] = this.sids[g] >> 8;
      charset[2 + i * 2] = this.sids[g] & 255;
    });
    // encoding (format 0): code of each glyph after .notdef
    const encoding = Uint8Array.from([0, glyphs.length - 1, ...glyphs.slice(1).map((g) => enc.get(g) ?? 0)]);
    const nameIdx = writeIndex([this.name]);
    const keep = (e) => ![15, 16, 17, 18].includes(e[0]);
    const topRest = cat(this.top.filter(keep).map((e) => e[2]));
    const topLen = topRest.length + 4 * 5 + 1 + 1 + 1 + 1 + 5; // charset, Encoding, CharStrings, Private (2 operands)
    const topIdxLen = writeIndex([new Uint8Array(topLen)]).length;
    // the private dict with its own subrs offset
    const privRest = cat(this.priv.filter((e) => e[0] !== 19).map((e) => e[2]));
    const privLen = privRest.length + (this.lsubrsRaw ? 6 : 0);
    const priv = cat([privRest, this.lsubrsRaw ? cat([int5(privLen), opBytes(19)]) : new Uint8Array(0)]);
    const head = Uint8Array.of(1, 0, 4, 4);
    let at = head.length + nameIdx.length + topIdxLen + this.stringsRaw.length + this.gsubrsRaw.length;
    const encAt = at;
    at += encoding.length;
    const csAt = at;
    at += charset.length;
    const chAt = at;
    at += charStrings.length;
    const privAt = at;
    const top = cat([topRest, int5(csAt), opBytes(15), int5(encAt), opBytes(16), int5(chAt), opBytes(17), int5(priv.length), int5(privAt), opBytes(18)]);
    const topIdx = writeIndex([top]);
    if (topIdx.length !== topIdxLen) throw new Error('CFF layout');
    return cat([head, nameIdx, topIdx, this.stringsRaw, this.gsubrsRaw, encoding, charset, charStrings, priv, this.lsubrsRaw ?? new Uint8Array(0)]);
  }
}

// ------------------------------------------------------------------ the OpenType wrapper

export class OtfFont {
  constructor(bytes, face = 0) {
    const b = (this.b = bytes);
    const { t, cff } = sfntTables(b, face);
    if (!cff || !t['CFF ']) throw new Error('not a CFF OpenType font');
    this.t = t;
    this.upm = u16(b, t.head.off + 18);
    const hhea = t.hhea.off;
    this.ascent = i16(b, hhea + 4);
    this.descent = i16(b, hhea + 6);
    const nh = u16(b, hhea + 34);
    const numGlyphs = u16(b, t.maxp.off + 4);
    this.adv = new Uint16Array(numGlyphs);
    for (let g = 0; g < numGlyphs; g++) this.adv[g] = u16(b, t.hmtx.off + Math.min(g, nh - 1) * 4);
    this.italicAngle = t.post ? (u32(b, t.post.off + 4) | 0) / 65536 : 0;
    const os2 = t['OS/2']?.off;
    this.weight = os2 ? u16(b, os2 + 4) : 400;
    this.capHeight = os2 && u16(b, os2) >= 2 ? i16(b, os2 + 88) : Math.round(this.ascent * 0.7);
    this.fsType = os2 ? u16(b, os2 + 8) : 0;
    this.cmap = this.readCmap();
    this.cff = new CffFont(b.subarray(t['CFF '].off, t['CFF '].off + t['CFF '].len));
    this.psName = String.fromCharCode(...this.cff.name);
  }

  readCmap() {
    const b = this.b, c = this.t.cmap.off;
    const n = u16(b, c + 2);
    let best = -1, bestScore = -1;
    for (let i = 0; i < n; i++) {
      const pid = u16(b, c + 4 + i * 8), eid = u16(b, c + 6 + i * 8);
      const score = pid === 3 && eid === 10 ? 3 : pid === 0 && eid >= 4 ? 3 : pid === 3 && eid === 1 ? 2 : pid === 0 ? 1 : 0;
      if (score > bestScore) (bestScore = score), (best = c + u32(b, c + 8 + i * 8));
    }
    const map = new Map();
    if (best < 0) return map;
    const fmt = u16(b, best);
    if (fmt === 4) {
      const segX2 = u16(b, best + 6);
      const ends = best + 14, starts = ends + segX2 + 2, deltas = starts + segX2, ranges = deltas + segX2;
      for (let s = 0; s < segX2 / 2; s++) {
        const end = u16(b, ends + s * 2), start = u16(b, starts + s * 2), delta = u16(b, deltas + s * 2), ro = u16(b, ranges + s * 2);
        for (let ch = start; ch <= end && ch !== 0xffff; ch++) {
          let g;
          if (!ro) g = (ch + delta) & 0xffff;
          else {
            const p = ranges + s * 2 + ro + (ch - start) * 2;
            g = u16(b, p);
            if (g) g = (g + delta) & 0xffff;
          }
          if (g) map.set(ch, g);
        }
      }
    } else if (fmt === 12) {
      const groups = u32(b, best + 12);
      for (let i = 0; i < groups; i++) {
        const r = best + 16 + i * 12;
        const s = u32(b, r), e = u32(b, r + 4), g0 = u32(b, r + 8);
        for (let ch = s; ch <= e && ch - s < 0x10000; ch++) map.set(ch, g0 + ch - s);
      }
    }
    return map;
  }

  glyph(cp) {
    if (cp === 0xa0 || cp === 9) cp = 32;
    return this.cmap.get(cp) ?? 0;
  }
  /** advance in thousandths of an em */
  width(gid) {
    return (this.adv[gid] * 1000) / this.upm;
  }
  /** ink [left, right] of a glyph in thousandths of an em */
  ink(gid) {
    const r = this.cff.inkX(gid);
    return r ? [(r[0] * 1000) / this.upm, (r[1] * 1000) / this.upm] : null;
  }
  textWidth(cps) {
    let w = 0;
    for (const c of cps) w += this.width(this.glyph(c));
    return w;
  }
}

/** family, weight and slant of a font file, from its name and OS/2 tables (for font files chosen by hand) */
export function faceInfo(bytes, face = 0) {
  const { t } = sfntTables(bytes, face);
  const b = bytes;
  const names = {};
  if (t.name) {
    const o = t.name.off, count = u16(b, o + 2), so = o + u16(b, o + 4);
    for (let i = 0; i < count; i++) {
      const r = o + 6 + i * 12;
      const pid = u16(b, r), id = u16(b, r + 6), len = u16(b, r + 8), off = u16(b, r + 10);
      if (![1, 2, 16, 17].includes(id) || names[id]) continue;
      let s = '';
      if (pid === 3 || pid === 0) for (let k = 0; k < len; k += 2) s += String.fromCharCode(u16(b, so + off + k));
      else for (let k = 0; k < len; k++) s += String.fromCharCode(b[so + off + k]);
      names[id] = s;
    }
  }
  const os2 = t['OS/2']?.off;
  const sel = os2 ? u16(b, os2 + 62) : 0, weight = os2 ? u16(b, os2 + 4) : 400;
  // the family as Word and Windows name it (name 1: "Arno Pro", "Arno Pro Caption", "Arno Pro Smbd"…)
  // with its four styles in name 2; the typographic family (name 16) puts every optical size and
  // weight under one name, so it is only the fallback
  if (names[1]) {
    const sub = (names[2] || '').toLowerCase();
    return { family: names[1], bold: (sel & 32) !== 0 || /bold/.test(sub), italic: (sel & 1) !== 0 || /italic|oblique/.test(sub) };
  }
  const sub = (names[17] || '').toLowerCase();
  return { family: names[16] || 'Font', bold: weight >= 600 || (sel & 32) !== 0 || /bold/.test(sub), italic: (sel & 1) !== 0 || /italic|oblique/.test(sub) };
}

// ------------------------------------------------------------------ TrueType outlines

/** a TrueType-outline font (glyf), with the same face interface as OtfFont */
export class TtfFont {
  constructor(bytes, face = 0) {
    const b = (this.b = bytes);
    const { t } = sfntTables(b, face);
    if (!t.glyf || !t.loca) throw new Error('not a TrueType-outline font');
    this.t = t;
    this.kind = 'tt';
    const head = t.head.off;
    this.upm = u16(b, head + 18);
    this.bbox = [i16(b, head + 36), i16(b, head + 38), i16(b, head + 40), i16(b, head + 42)];
    this.longLoca = i16(b, head + 50) === 1;
    const hhea = t.hhea.off;
    this.ascent = i16(b, hhea + 4);
    this.descent = i16(b, hhea + 6);
    const nh = u16(b, hhea + 34);
    this.numGlyphs = u16(b, t.maxp.off + 4);
    this.adv = new Uint16Array(this.numGlyphs);
    for (let g = 0; g < this.numGlyphs; g++) this.adv[g] = u16(b, t.hmtx.off + Math.min(g, nh - 1) * 4);
    this.italicAngle = t.post ? (u32(b, t.post.off + 4) | 0) / 65536 : 0;
    const os2 = t['OS/2']?.off;
    this.weight = os2 ? u16(b, os2 + 4) : 400;
    this.capHeight = os2 && u16(b, os2) >= 2 ? i16(b, os2 + 88) : Math.round(this.ascent * 0.7);
    this.fsType = os2 ? u16(b, os2 + 8) : 0;
    this.cmap = OtfFont.prototype.readCmap.call(this);
    this.psName = (nameOf(b, t, 6) || 'Font').replace(/[^\x21-\x7e]|[[\](){}<>/%#]/g, '');
  }
  loc(g) {
    const b = this.b, o = this.t.loca.off;
    return this.longLoca ? [u32(b, o + g * 4), u32(b, o + g * 4 + 4)] : [u16(b, o + g * 2) * 2, u16(b, o + g * 2 + 2) * 2];
  }
  glyph(cp) {
    if (cp === 0xa0 || cp === 9) cp = 32;
    return this.cmap.get(cp) ?? 0;
  }
  width(gid) {
    return (this.adv[gid] * 1000) / this.upm;
  }
  ink(gid) {
    const [a, z] = this.loc(gid);
    if (z <= a) return null;
    const o = this.t.glyf.off + a;
    return [(i16(this.b, o + 2) * 1000) / this.upm, (i16(this.b, o + 6) * 1000) / this.upm];
  }
  textWidth(cps) {
    let w = 0;
    for (const c of cps) w += this.width(this.glyph(c));
    return w;
  }
  /** the font with only the given glyphs' outlines (and their components); glyph numbers unchanged */
  subset(gids, extra = {}) {
    const b = this.b;
    const keep = new Set([0, ...gids]);
    const stack = [...keep];
    while (stack.length) {
      const g = stack.pop();
      const [a, z] = this.loc(g);
      if (z <= a) continue;
      let o = this.t.glyf.off + a;
      if (i16(b, o) >= 0) continue;
      o += 10;
      for (;;) {
        const flags = u16(b, o), comp = u16(b, o + 2);
        if (!keep.has(comp)) keep.add(comp), stack.push(comp);
        o += 4 + (flags & 1 ? 4 : 2) + (flags & 8 ? 2 : flags & 0x40 ? 4 : flags & 0x80 ? 8 : 0);
        if (!(flags & 0x20)) break;
      }
    }
    const parts = [];
    const loca = new Uint8Array((this.numGlyphs + 1) * 4);
    let at = 0;
    for (let g = 0; g < this.numGlyphs; g++) {
      wr32(loca, g * 4, at);
      if (!keep.has(g)) continue;
      const [a, z] = this.loc(g);
      if (z <= a) continue;
      const d = b.subarray(this.t.glyf.off + a, this.t.glyf.off + z);
      parts.push(d);
      at += d.length;
      if (at & 3) {
        const pad = 4 - (at & 3);
        parts.push(new Uint8Array(pad));
        at += pad;
      }
    }
    wr32(loca, this.numGlyphs * 4, at);
    const glyf = new Uint8Array(at);
    let p = 0;
    for (const x of parts) glyf.set(x, p), (p += x.length);
    const head = b.slice(this.t.head.off, this.t.head.off + this.t.head.len);
    head[50] = 0, head[51] = 1; // long offsets
    head[8] = head[9] = head[10] = head[11] = 0;
    const tables = { head, loca, glyf };
    for (const tag of ['hhea', 'hmtx', 'maxp', 'cvt ', 'fpgm', 'prep']) if (this.t[tag]) tables[tag] = b.subarray(this.t[tag].off, this.t[tag].off + this.t[tag].len);
    Object.assign(tables, extra);
    return writeSfnt(tables);
  }
}

function wr32(a, o, v) {
  a[o] = (v >>> 24) & 255, a[o + 1] = (v >>> 16) & 255, a[o + 2] = (v >>> 8) & 255, a[o + 3] = v & 255;
}

function writeSfnt(tables) {
  const tags = Object.keys(tables).sort();
  const n = tags.length;
  let size = 12 + n * 16;
  const offs = [];
  for (const t of tags) {
    offs.push(size);
    size += (tables[t].length + 3) & ~3;
  }
  const out = new Uint8Array(size);
  wr32(out, 0, 0x00010000);
  out[4] = n >> 8, out[5] = n & 255;
  let sr = 1, es = 0;
  while (sr * 2 <= n) sr *= 2, es++;
  out[6] = (sr * 16) >> 8, out[7] = (sr * 16) & 255, out[8] = 0, out[9] = es;
  out[10] = (n * 16 - sr * 16) >> 8, out[11] = (n * 16 - sr * 16) & 255;
  tags.forEach((t, i) => {
    const r = 12 + i * 16, d = tables[t];
    for (let k = 0; k < 4; k++) out[r + k] = t.charCodeAt(k);
    let sum = 0;
    for (let k = 0; k < d.length; k += 4) sum = (sum + (((d[k] << 24) | ((d[k + 1] ?? 0) << 16) | ((d[k + 2] ?? 0) << 8) | (d[k + 3] ?? 0)) >>> 0)) >>> 0;
    wr32(out, r + 4, sum);
    wr32(out, r + 8, offs[i]);
    wr32(out, r + 12, d.length);
    out.set(d, offs[i]);
  });
  return out;
}

function nameOf(b, t, id) {
  if (!t.name) return '';
  const o = t.name.off, count = u16(b, o + 2), so = o + u16(b, o + 4);
  let best = '';
  for (let i = 0; i < count; i++) {
    const r = o + 6 + i * 12;
    if (u16(b, r + 6) !== id) continue;
    const pid = u16(b, r), len = u16(b, r + 8), off = u16(b, r + 10);
    let s = '';
    if (pid === 3 || pid === 0) for (let k = 0; k < len; k += 2) s += String.fromCharCode(u16(b, so + off + k));
    else for (let k = 0; k < len; k++) s += String.fromCharCode(b[so + off + k]);
    if (s && (!best || pid === 3)) best = s;
  }
  return best;
}

/** a face from a font file: PostScript (CFF) or TrueType outlines */
export function loadFace(bytes, face = 0) {
  const { t, cff } = sfntTables(bytes, face);
  if (cff || t['CFF ']) {
    const f = new OtfFont(bytes, face);
    f.kind = 'cff';
    return f;
  }
  return new TtfFont(bytes, face);
}

/** may this font be embedded in a PDF (its licence bits)? */
export const embeddable = (fsType) => {
  const lic = fsType & 0x000f;
  return lic !== 0x0002 && !(fsType & 0x0200);
};

/** a (3,1) format 4 cmap of the given code points → glyphs */
export function cmapTable(pairs) {
  const segs = [...pairs].filter(([u]) => u < 0xffff).sort((a, b) => a[0] - b[0]);
  const n = segs.length + 1;
  const len = 16 + n * 8;
  const t = new Uint8Array(12 + len);
  const dv = new DataView(t.buffer);
  dv.setUint16(0, 0); dv.setUint16(2, 1); dv.setUint16(4, 3); dv.setUint16(6, 1); dv.setUint32(8, 12);
  const o = 12;
  dv.setUint16(o, 4); dv.setUint16(o + 2, len); dv.setUint16(o + 4, 0); dv.setUint16(o + 6, n * 2);
  let sr = 1, es = 0;
  while (sr * 2 <= n) sr *= 2, es++;
  dv.setUint16(o + 8, sr * 2); dv.setUint16(o + 10, es); dv.setUint16(o + 12, n * 2 - sr * 2);
  const ends = o + 14, starts = ends + n * 2 + 2, deltas = starts + n * 2, ranges = deltas + n * 2;
  segs.forEach(([u, g], i) => {
    dv.setUint16(ends + i * 2, u); dv.setUint16(starts + i * 2, u); dv.setUint16(deltas + i * 2, (g - u) & 0xffff); dv.setUint16(ranges + i * 2, 0);
  });
  const l = segs.length;
  dv.setUint16(ends + l * 2, 0xffff); dv.setUint16(starts + l * 2, 0xffff); dv.setUint16(deltas + l * 2, 1); dv.setUint16(ranges + l * 2, 0);
  return t;
}

// exported for otfcid.js (Folio 1.7.5)
export { readIndex, writeIndex, readDict, int5, opBytes, cat };
