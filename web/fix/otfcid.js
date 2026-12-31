// Folio 1.7.5: OpenType fonts with PostScript outlines (.otf, as Adobe's fonts and Futura PT
// are) in text Folio adds: Edit mode, headers and footers, watermarks, contents pages.
//
// The PDF engine can draw with these fonts, but it stores them in the PDF as if they were
// TrueType fonts (a "FontFile2" holding the whole .otf file), which isn't what the PDF standard
// allows and which some printers reject. After each save this puts them right: the font's
// outlines (its CFF table) are turned into a CID-keyed CFF font holding only the letters used,
// stored as "FontFile3 / CIDFontType0C" in a CIDFontType0 font. That form is allowed in every
// PDF version, PDF/X-1a included.

import { Pdf, Update, Stream, Ref, Name, N, deflate, isName } from './pdflite.js';
import { sfntTables, CffFont, writeIndex, int5, opBytes, cat } from './otf.js';

const u16b = (v) => Uint8Array.of((v >> 8) & 255, v & 255);
const enc = (s) => new TextEncoder().encode(s);

/**
 * cff: a CFF font program (not CID-keyed). glyphs: [[cid, gid], ...] to keep, CID 0 first.
 * returns a CID-keyed CFF (registry Adobe, ordering Identity) where each CID draws that glyph.
 */
export function toCidCff(cff, glyphs) {
  const c = new CffFont(cff);
  if (!glyphs.length || glyphs[0][0] !== 0) glyphs = [[0, 0], ...glyphs.filter(([cid]) => cid !== 0)];
  const nStd = 391;
  const strings = [...c.strings, enc('Adobe'), enc('Identity')];
  const sidAdobe = nStd + c.strings.length, sidIdentity = sidAdobe + 1;
  const stringIdx = writeIndex(strings);
  const charStrings = writeIndex(glyphs.map(([, gid]) => c.charStrings[gid] ?? c.charStrings[0]));
  // charset: the CID of each glyph after .notdef (format 0)
  const charset = new Uint8Array(1 + (glyphs.length - 1) * 2);
  glyphs.slice(1).forEach(([cid], i) => charset.set(u16b(cid), 1 + i * 2));
  // FDSelect format 3: every glyph uses font dict 0
  const fdSelect = cat([Uint8Array.of(3), u16b(1), u16b(0), Uint8Array.of(0), u16b(glyphs.length)]);
  // the private dict, with its own subrs right after it
  const privRest = cat(c.priv.filter((e) => e[0] !== 19).map((e) => e[2]));
  const privLen = privRest.length + (c.lsubrsRaw ? 6 : 0);
  const priv = cat([privRest, c.lsubrsRaw ? cat([int5(privLen), opBytes(19)]) : new Uint8Array(0)]);
  // the font dict holds the font's matrix (as Adobe's CID fonts do; readers use it when the top
  // dict has none) and the private dict
  const fm = c.fontMatrix;
  const real = (v) => {
    // a CFF real number: nibbles, e.g. 0.001 -> 1e 0a 00 1f
    let t = String(+v.toPrecision(8)).replace('e-', 'm').replace('e+', 'e');
    const nib = [];
    for (const ch of t) nib.push(ch === '.' ? 10 : ch === 'e' ? 11 : ch === 'm' ? 12 : ch === '-' ? 14 : +ch);
    nib.push(15);
    if (nib.length % 2) nib.push(15);
    const out = [30];
    for (let i = 0; i < nib.length; i += 2) out.push((nib[i] << 4) | nib[i + 1]);
    return Uint8Array.from(out);
  };
  const fmBytes = cat(fm.map(real));
  const fdLen = fmBytes.length + 2 + 5 + 5 + 1;
  const fdArrayLen = writeIndex([new Uint8Array(fdLen)]).length;
  const nameIdx = writeIndex([c.name]);
  const skip = new Set([15, 16, 17, 18, 1207, 1230, 1234, 1236, 1237]);
  const topRest = cat(c.top.filter((e) => !skip.has(e[0])).map((e) => e[2]));
  const maxCid = Math.max(...glyphs.map(([cid]) => cid));
  const topLen = 3 * 5 + 2 + 5 + 2 + topRest.length + 5 + 1 + 5 + 2 + 5 + 2 + 5 + 1;
  const topIdxLen = writeIndex([new Uint8Array(topLen)]).length;
  const head = Uint8Array.of(1, 0, 4, 4);
  let at = head.length + nameIdx.length + topIdxLen + stringIdx.length + c.gsubrsRaw.length;
  const csAt = at;
  at += charset.length;
  const fdsAt = at;
  at += fdSelect.length;
  const chAt = at;
  at += charStrings.length;
  const fdaAt = at;
  at += fdArrayLen;
  const privAt = at;
  const fd = cat([fmBytes, opBytes(1207), int5(priv.length), int5(privAt), opBytes(18)]);
  const fdArray = writeIndex([fd]);
  const top = cat([
    int5(sidAdobe), int5(sidIdentity), int5(0), opBytes(1230),
    int5(maxCid + 1), opBytes(1234),
    topRest,
    int5(csAt), opBytes(15),
    int5(fdsAt), opBytes(1237),
    int5(fdaAt), opBytes(1236),
    int5(chAt), opBytes(17),
  ]);
  const topIdx = writeIndex([top]);
  if (topIdx.length !== topIdxLen || fdArray.length !== fdArrayLen) throw new Error('CFF layout');
  return cat([head, nameIdx, topIdx, stringIdx, c.gsubrsRaw, charset, fdSelect, charStrings, fdArray, priv, c.lsubrsRaw ?? new Uint8Array(0)]);
}

async function numArray(pdf, v) {
  const a = await pdf.resolve(v);
  if (!Array.isArray(a)) return null;
  const out = [];
  for (const x of a) {
    const y = await pdf.resolve(x);
    out.push(Array.isArray(y) ? await numArray(pdf, y) : Number(y));
  }
  return out;
}

/** the CIDs a CIDFont's widths (W) mention: the letters the PDF uses */
function cidsOfW(w) {
  const out = new Set([0]);
  for (let i = 0; i < w.length; ) {
    if (Array.isArray(w[i + 1])) {
      w[i + 1].forEach((_, k) => out.add(w[i] + k));
      i += 2;
    } else {
      for (let c = w[i]; c <= w[i + 1] && c - w[i] < 65536; c++) out.add(c);
      i += 3;
    }
  }
  return out;
}

/** puts right every .otf font the engine stored as TrueType; returns the bytes (the same ones
 * if there was nothing to do) and what it did */
export async function fixOtfFonts(bytes) {
  // quick look first: only files with an embedded TrueType-style font can need it
  const head = new TextDecoder('latin1').decode(bytes);
  if (!head.includes('/FontFile2')) return { bytes, fixed: 0 };
  const pdf = await Pdf.open(bytes);
  const descs = new Map(); // descriptor obj num -> { ref, dict, ff ref, cff }
  const cidFonts = [];
  for (const num of pdf.xref.keys()) {
    let o;
    try {
      o = await pdf.get(num);
    } catch {
      continue;
    }
    if (!(o instanceof Map)) continue;
    if (isName(o.get('Type'), 'FontDescriptor') && o.get('FontFile2') instanceof Ref) descs.set(num, { ref: new Ref(num), dict: o });
    if (isName(o.get('Subtype'), 'CIDFontType2')) cidFonts.push({ ref: new Ref(num), dict: o });
  }
  if (!descs.size) return { bytes, fixed: 0 };
  const up = new Update(pdf);
  let fixed = 0;
  const done = new Set();
  for (const cf of cidFonts) {
    const dref = cf.dict.get('FontDescriptor');
    if (!(dref instanceof Ref) || !descs.has(dref.num)) continue;
    const d = descs.get(dref.num);
    const ffRef = d.dict.get('FontFile2');
    const ff = await pdf.resolve(ffRef);
    if (!(ff instanceof Stream)) continue;
    let data;
    try {
      data = await pdf.streamBytes(ff);
    } catch {
      continue;
    }
    if (!(data[0] === 0x4f && data[1] === 0x54 && data[2] === 0x54 && data[3] === 0x4f)) continue; // OTTO
    const t = sfntTables(data);
    const ct = t.t['CFF '];
    if (!ct) continue;
    const cff = data.subarray(ct.off, ct.off + ct.len);
    // CID -> glyph: Identity, or the map's two bytes per CID
    const map = await pdf.resolve(cf.dict.get('CIDToGIDMap'));
    let gidOf = (cid) => cid;
    if (map instanceof Stream) {
      const m = await pdf.streamBytes(map);
      gidOf = (cid) => (cid * 2 + 1 < m.length ? (m[cid * 2] << 8) | m[cid * 2 + 1] : 0);
    }
    const w = await numArray(pdf, cf.dict.get('W'));
    let nGlyphs;
    try {
      nGlyphs = new CffFont(cff).charStrings.length;
    } catch {
      continue; // already CID-keyed or unreadable: leave it
    }
    const cids = w ? [...cidsOfW(w)] : [...Array(nGlyphs).keys()];
    cids.sort((a, b) => a - b);
    const glyphs = cids.map((cid) => [cid, gidOf(cid)]).filter(([, g]) => g < nGlyphs);
    let out;
    try {
      out = toCidCff(cff, glyphs);
    } catch {
      continue;
    }
    if (!done.has(dref.num)) {
      up.set(ffRef, new Stream(new Map([['Subtype', N('CIDFontType0C')], ['Filter', N('FlateDecode')]]), await deflate(out)));
      const nd = new Map(d.dict);
      nd.delete('FontFile2');
      nd.set('FontFile3', ffRef);
      up.set(d.ref, nd);
      done.add(dref.num);
    }
    const nf = new Map(cf.dict);
    nf.set('Subtype', N('CIDFontType0'));
    nf.delete('CIDToGIDMap');
    up.set(cf.ref, nf);
    fixed++;
  }
  return fixed ? { bytes: up.build(), fixed } : { bytes, fixed: 0 };
}

// after every build of a document (save, save a copy, sign, print settings...)
(function hook() {
  const O = window.__folioX?.Oi;
  if (!O?.prototype?.build || O.prototype.build.__otf) return;
  const orig = O.prototype.build;
  const wrapped = async function (...a) {
    const r = await orig.apply(this, a);
    if (r?.bytes instanceof Uint8Array) {
      try {
        const f = await fixOtfFonts(r.bytes);
        if (f.fixed) r.bytes = f.bytes;
      } catch (e) {
        console.warn('OpenType font fix skipped:', e);
      }
    }
    return r;
  };
  wrapped.__otf = true;
  O.prototype.build = wrapped;
})();

window.__folioOtfTest = { toCidCff, fixOtfFonts };
