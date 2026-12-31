// A small PDF reader and incremental writer: enough to read Word's PDFs
// (cross-reference streams, object streams, Flate) and append changes.

export class Name {
  constructor(n) {
    this.n = n;
  }
}
export class Ref {
  constructor(num, gen = 0) {
    this.num = num;
    this.gen = gen;
  }
}
export class Str {
  constructor(bytes, hex = false) {
    this.bytes = bytes;
    this.hex = hex;
  }
}
export class Stream {
  constructor(dict, raw) {
    this.dict = dict;
    this.raw = raw;
  }
}
export class Op {
  constructor(op) {
    this.op = op;
  }
}

export const N = (n) => new Name(n);
export const isName = (v, n) => v instanceof Name && (n === undefined || v.n === n);
export const isDict = (v) => v instanceof Map;

// ------------------------------------------------------------------ Flate

async function pipe(bytes, stream) {
  const s = new Blob([bytes]).stream().pipeThrough(stream);
  return new Uint8Array(await new Response(s).arrayBuffer());
}
export const inflate = (b) => pipe(b, new DecompressionStream('deflate'));
export const inflateRaw = (b) => pipe(b, new DecompressionStream('deflate-raw'));
export const deflate = (b) => pipe(b, new CompressionStream('deflate'));

function unpredict(data, parms) {
  const pred = num(parms?.get('Predictor')) || 1;
  if (pred < 10) return data;
  const colors = num(parms.get('Colors')) || 1, bpc = num(parms.get('BitsPerComponent')) || 8, cols = num(parms.get('Columns')) || 1;
  const bpp = Math.max(1, Math.ceil((colors * bpc) / 8)), row = Math.ceil((colors * bpc * cols) / 8);
  const rows = Math.floor(data.length / (row + 1));
  const out = new Uint8Array(rows * row);
  for (let y = 0; y < rows; y++) {
    const f = data[y * (row + 1)];
    for (let x = 0; x < row; x++) {
      const raw = data[y * (row + 1) + 1 + x];
      const a = x >= bpp ? out[y * row + x - bpp] : 0, b = y ? out[(y - 1) * row + x] : 0, c = x >= bpp && y ? out[(y - 1) * row + x - bpp] : 0;
      let p = 0;
      if (f === 1) p = a;
      else if (f === 2) p = b;
      else if (f === 3) p = (a + b) >> 1;
      else if (f === 4) {
        const q = a + b - c, pa = Math.abs(q - a), pb = Math.abs(q - b), pc = Math.abs(q - c);
        p = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[y * row + x] = (raw + p) & 255;
    }
  }
  return out;
}

const num = (v) => (typeof v === 'number' ? v : 0);

// ------------------------------------------------------------------ lexing

const WS = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) WS[c] = 1;
const DELIM = new Uint8Array(256);
for (const c of '()<>[]{}/%') DELIM[c.charCodeAt(0)] = 1;

export class Lexer {
  constructor(buf, pos = 0) {
    this.b = buf;
    this.p = pos;
  }
  ws() {
    const b = this.b;
    for (;;) {
      while (this.p < b.length && WS[b[this.p]]) this.p++;
      if (b[this.p] === 37) {
        while (this.p < b.length && b[this.p] !== 10 && b[this.p] !== 13) this.p++;
      } else return;
    }
  }
  regular() {
    const b = this.b, s = this.p;
    while (this.p < b.length && !WS[b[this.p]] && !DELIM[b[this.p]]) this.p++;
    let t = '';
    for (let i = s; i < this.p; i++) t += String.fromCharCode(b[i]);
    return t;
  }
  /** one value, or an Op for a keyword; undefined at the end */
  value() {
    this.ws();
    const b = this.b;
    if (this.p >= b.length) return undefined;
    const c = b[this.p];
    if (c === 47) {
      this.p++;
      const raw = this.regular();
      return new Name(raw.replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))));
    }
    if (c === 40) return this.literal();
    if (c === 60) {
      if (b[this.p + 1] === 60) {
        this.p += 2;
        const d = new Map();
        for (;;) {
          this.ws();
          if (b[this.p] === 62 && b[this.p + 1] === 62) {
            this.p += 2;
            return d;
          }
          const k = this.value();
          if (!(k instanceof Name)) {
            if (k === undefined) return d;
            continue;
          }
          d.set(k.n, this.value());
        }
      }
      this.p++;
      let hex = '';
      while (this.p < b.length && b[this.p] !== 62) {
        const ch = b[this.p++];
        if (!WS[ch]) hex += String.fromCharCode(ch);
      }
      this.p++;
      if (hex.length % 2) hex += '0';
      const out = new Uint8Array(hex.length / 2);
      for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16) || 0;
      return new Str(out, true);
    }
    if (c === 91) {
      this.p++;
      const a = [];
      for (;;) {
        this.ws();
        if (b[this.p] === 93) {
          this.p++;
          return a;
        }
        const v = this.value();
        if (v === undefined) return a;
        a.push(v);
      }
    }
    if (c === 93 || c === 62 || c === 41 || c === 123 || c === 125) {
      this.p++;
      return new Op(String.fromCharCode(c));
    }
    const t = this.regular();
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(t)) {
      const n = parseFloat(t);
      // "num gen R"
      if (/^\d+$/.test(t)) {
        const save = this.p;
        this.ws();
        const g = this.regular();
        if (/^\d+$/.test(g)) {
          this.ws();
          if (b[this.p] === 82 && (this.p + 1 >= b.length || WS[b[this.p + 1]] || DELIM[b[this.p + 1]])) {
            this.p++;
            return new Ref(n, parseInt(g, 10));
          }
        }
        this.p = save;
      }
      return n;
    }
    if (t === 'true') return true;
    if (t === 'false') return false;
    if (t === 'null') return null;
    if (!t) {
      this.p++;
      return new Op('?');
    }
    return new Op(t);
  }
  literal() {
    const b = this.b;
    this.p++;
    const out = [];
    let depth = 1;
    while (this.p < b.length) {
      let c = b[this.p++];
      if (c === 92) {
        c = b[this.p++];
        const m = { 110: 10, 114: 13, 116: 9, 98: 8, 102: 12 }[c];
        if (m !== undefined) out.push(m);
        else if (c >= 48 && c <= 55) {
          let v = c - 48;
          for (let i = 0; i < 2 && b[this.p] >= 48 && b[this.p] <= 55; i++) v = v * 8 + (b[this.p++] - 48);
          out.push(v & 255);
        } else if (c === 13) {
          if (b[this.p] === 10) this.p++;
        } else if (c !== 10) out.push(c);
        continue;
      }
      if (c === 40) depth++;
      else if (c === 41 && --depth === 0) break;
      out.push(c);
    }
    return new Str(Uint8Array.from(out));
  }
}

// ------------------------------------------------------------------ writing values

export function fmt(n) {
  if (Number.isInteger(n)) return String(n);
  let s = n.toFixed(5).replace(/0+$/, '').replace(/\.$/, '');
  if (s === '-0') s = '0';
  return s;
}

export function ser(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') return fmt(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (v instanceof Name) return '/' + v.n.replace(/[^\x21-\x7e]|[#()<>[\]{}/%]/g, (c) => '#' + c.charCodeAt(0).toString(16).padStart(2, '0'));
  if (v instanceof Ref) return `${v.num} ${v.gen} R`;
  if (v instanceof Str) {
    let s = '<';
    for (const x of v.bytes) s += x.toString(16).padStart(2, '0');
    return s + '>';
  }
  if (Array.isArray(v)) return '[' + v.map(ser).join(' ') + ']';
  if (v instanceof Map) {
    let s = '<<';
    for (const [k, x] of v) s += ser(new Name(k)) + ' ' + ser(x) + ' ';
    return s + '>>';
  }
  if (v instanceof Op) return v.op;
  throw new Error('cannot write ' + v);
}

const latin1 = (s) => {
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 255;
  return out;
};
export { latin1 };

// ------------------------------------------------------------------ the document

export class Pdf {
  constructor(bytes) {
    this.b = bytes;
    this.xref = new Map(); // num -> {off} | {stm, idx}
    this.cache = new Map();
    this.trailer = new Map();
    this.objstm = new Map();
  }

  static async open(bytes) {
    const d = new Pdf(bytes);
    await d.readXref();
    return d;
  }

  async readXref() {
    const b = this.b;
    const tail = new TextDecoder('latin1').decode(b.subarray(Math.max(0, b.length - 2048)));
    const m = /startxref\s+(\d+)/g;
    let last = null, x;
    while ((x = m.exec(tail))) last = x;
    if (!last) throw new Error('No cross-reference table');
    let pos = parseInt(last[1], 10);
    const seen = new Set();
    this.startxref = pos;
    while (pos && !seen.has(pos)) {
      seen.add(pos);
      const lx = new Lexer(b, pos);
      lx.ws();
      let trailer;
      if (b[lx.p] === 120 /* x */) {
        lx.regular(); // xref
        for (;;) {
          lx.ws();
          const save = lx.p;
          const t = lx.regular();
          if (t === 'trailer') {
            trailer = lx.value();
            break;
          }
          if (!/^\d+$/.test(t)) {
            lx.p = save;
            trailer = new Map();
            break;
          }
          lx.ws();
          const count = parseInt(lx.regular(), 10);
          let start = parseInt(t, 10);
          for (let i = 0; i < count; i++) {
            lx.ws();
            const off = parseInt(lx.regular(), 10);
            lx.ws();
            lx.regular();
            lx.ws();
            const kind = lx.regular();
            const n = start + i;
            if (!this.xref.has(n)) this.xref.set(n, kind === 'n' ? { off } : { free: true });
          }
        }
        const xs = trailer.get('XRefStm');
        if (typeof xs === 'number') await this.xrefStream(xs);
      } else {
        trailer = await this.xrefStream(pos);
      }
      for (const [k, v] of trailer) if (!this.trailer.has(k)) this.trailer.set(k, v);
      const prev = trailer.get('Prev');
      pos = typeof prev === 'number' ? prev : 0;
    }
  }

  async xrefStream(pos) {
    const { value } = this.parseAt(pos);
    if (!(value instanceof Stream)) throw new Error('Bad cross-reference stream');
    const d = value.dict;
    const data = await this.streamBytes(value);
    const w = d.get('W');
    const size = d.get('Size');
    const index = d.get('Index') ?? [0, size];
    let p = 0;
    const rd = (n) => {
      let v = 0;
      for (let i = 0; i < n; i++) v = v * 256 + data[p++];
      return v;
    };
    for (let s = 0; s < index.length; s += 2) {
      for (let i = 0; i < index[s + 1]; i++) {
        const t = w[0] ? rd(w[0]) : 1, f2 = rd(w[1]), f3 = rd(w[2]);
        const n = index[s] + i;
        if (this.xref.has(n)) continue;
        if (t === 1) this.xref.set(n, { off: f2 });
        else if (t === 2) this.xref.set(n, { stm: f2, idx: f3 });
        else this.xref.set(n, { free: true });
      }
    }
    return d;
  }

  /** an object at a file offset: "n g obj value [stream]" */
  parseAt(pos) {
    const lx = new Lexer(this.b, pos);
    lx.value();
    lx.value();
    lx.ws();
    lx.regular(); // obj
    let value = lx.value();
    lx.ws();
    const save = lx.p;
    if (value instanceof Map && lx.regular() === 'stream') {
      let p = lx.p;
      if (this.b[p] === 13) p++;
      if (this.b[p] === 10) p++;
      let len = value.get('Length');
      if (len instanceof Ref) len = this.getSync(len.num);
      if (typeof len !== 'number' || p + len > this.b.length || !this.endsStream(p + len)) {
        const i = this.indexOf('endstream', p);
        len = i - p;
        while (len > 0 && (this.b[p + len - 1] === 10 || this.b[p + len - 1] === 13)) len--;
      }
      value = new Stream(value, this.b.subarray(p, p + len));
    } else lx.p = save;
    return { value };
  }
  endsStream(p) {
    const s = new TextDecoder('latin1').decode(this.b.subarray(p, p + 20));
    return /^\s*endstream/.test(s);
  }
  indexOf(word, from) {
    const w = latin1(word);
    outer: for (let i = from; i < this.b.length - w.length; i++) {
      for (let k = 0; k < w.length; k++) if (this.b[i + k] !== w[k]) continue outer;
      return i;
    }
    return this.b.length;
  }

  /** synchronous get for objects stored directly (used for stream lengths) */
  getSync(num) {
    const e = this.xref.get(num);
    if (!e || e.off === undefined) return null;
    return this.parseAt(e.off).value;
  }

  async get(num) {
    if (this.cache.has(num)) return this.cache.get(num);
    const e = this.xref.get(num);
    let v = null;
    if (e && e.off !== undefined) v = this.parseAt(e.off).value;
    else if (e && e.stm !== undefined) {
      let objs = this.objstm.get(e.stm);
      if (!objs) {
        const s = await this.get(e.stm);
        const data = await this.streamBytes(s);
        const n = s.dict.get('N'), first = s.dict.get('First');
        const lx = new Lexer(data);
        const heads = [];
        for (let i = 0; i < n; i++) heads.push([lx.value(), lx.value()]);
        objs = new Map();
        for (const [onum, off] of heads) {
          const l2 = new Lexer(data, first + off);
          objs.set(onum, l2.value());
        }
        this.objstm.set(e.stm, objs);
      }
      v = objs.get(num) ?? null;
    }
    this.cache.set(num, v);
    return v;
  }

  async resolve(v) {
    for (let i = 0; i < 32 && v instanceof Ref; i++) v = await this.get(v.num);
    return v;
  }

  async streamBytes(s) {
    let data = s.raw;
    let f = await this.resolve(s.dict.get('Filter'));
    let parms = await this.resolve(s.dict.get('DecodeParms'));
    const fs = Array.isArray(f) ? f : f ? [f] : [];
    const ps = Array.isArray(parms) ? parms : [parms];
    for (let i = 0; i < fs.length; i++) {
      const name = fs[i].n;
      if (name === 'FlateDecode' || name === 'Fl') {
        try {
          data = await inflate(data);
        } catch {
          data = await inflateLenient(data);
        }
        const p = await this.resolve(ps[i]);
        if (p instanceof Map) data = unpredict(data, p);
      } else throw new Error('Unsupported filter ' + name);
    }
    return data;
  }

  get maxNum() {
    let m = 0;
    for (const k of this.xref.keys()) m = Math.max(m, k);
    return Math.max(m, num(this.trailer.get('Size')) - 1);
  }

  async pages() {
    const root = await this.resolve(this.trailer.get('Root'));
    const out = [];
    const walk = async (ref, inherited, depth) => {
      const node = await this.resolve(ref);
      if (!(node instanceof Map) || depth > 64) return;
      const inh = { ...inherited };
      for (const k of ['Resources', 'MediaBox', 'CropBox', 'Rotate']) if (node.has(k)) inh[k] = node.get(k);
      if (isName(node.get('Type'), 'Page') || !node.has('Kids')) out.push({ ref, dict: node, inh });
      else for (const k of (await this.resolve(node.get('Kids'))) ?? []) await walk(k, inh, depth + 1);
    };
    await walk(root.get('Pages'), {}, 0);
    return out;
  }
}

async function inflateLenient(data) {
  // a stream without a proper end: take what decompresses
  const ds = new DecompressionStream('deflate');
  const w = ds.writable.getWriter();
  w.write(data).catch(() => {});
  w.close().catch(() => {});
  const r = ds.readable.getReader();
  const parts = [];
  try {
    for (;;) {
      const { value, done } = await r.read();
      if (done) break;
      parts.push(value);
    }
  } catch {
    /* truncated */
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** changes appended to a document: new and replaced objects */
export class Update {
  constructor(pdf) {
    this.pdf = pdf;
    this.objs = new Map();
    this.next = pdf.maxNum + 1;
  }
  add(v) {
    const ref = new Ref(this.next++, 0);
    this.objs.set(ref.num, v);
    return ref;
  }
  set(ref, v) {
    this.objs.set(ref.num, v);
  }
  build() {
    const pdf = this.pdf;
    if (!this.objs.size) return pdf.b;
    const parts = [];
    let len = pdf.b.length;
    const push = (u) => {
      parts.push(u);
      len += u.length;
    };
    if (pdf.b[pdf.b.length - 1] !== 10) push(latin1('\n'));
    const offs = new Map();
    for (const [n, v] of [...this.objs].sort((a, b) => a[0] - b[0])) {
      offs.set(n, len);
      if (v instanceof Stream) {
        const d = new Map(v.dict);
        d.set('Length', v.raw.length);
        push(latin1(`${n} 0 obj\n${ser(d)}\nstream\n`));
        push(v.raw);
        push(latin1('\nendstream\nendobj\n'));
      } else push(latin1(`${n} 0 obj\n${ser(v)}\nendobj\n`));
    }
    const xrefAt = len;
    let x = 'xref\n0 1\n0000000000 65535 f\r\n';
    const nums = [...offs.keys()].sort((a, b) => a - b);
    for (let i = 0; i < nums.length; ) {
      let j = i;
      while (j + 1 < nums.length && nums[j + 1] === nums[j] + 1) j++;
      x += `${nums[i]} ${j - i + 1}\n`;
      for (let k = i; k <= j; k++) x += `${String(offs.get(nums[k])).padStart(10, '0')} 00000 n\r\n`;
      i = j + 1;
    }
    const t = new Map();
    t.set('Size', Math.max(this.next, pdf.maxNum + 1));
    for (const k of ['Root', 'Info', 'ID']) if (pdf.trailer.has(k)) t.set(k, pdf.trailer.get(k));
    t.set('Prev', pdf.startxref);
    x += `trailer\n${ser(t)}\nstartxref\n${xrefAt}\n%%EOF\n`;
    push(latin1(x));
    const out = new Uint8Array(len);
    out.set(pdf.b, 0);
    let at = pdf.b.length;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  }
}

/** content stream → [{op, args, raw?}] (inline pictures kept as raw bytes) */
export function parseContent(data) {
  const lx = new Lexer(data);
  const ops = [];
  let args = [];
  for (;;) {
    const v = lx.value();
    if (v === undefined) break;
    if (v instanceof Op) {
      if (v.op === 'BI') {
        const start = lx.p - 2;
        // up to "EI" after the data
        let i = lx.p;
        const b = data;
        let id = -1;
        for (; i < b.length - 2; i++) if (b[i] === 73 && b[i + 1] === 68 && WS[b[i - 1]] && (WS[b[i + 2]] || i + 2 >= b.length)) { id = i; break; }
        let ei = b.length;
        for (let k = id + 3; k < b.length - 1; k++) {
          if (b[k] === 69 && b[k + 1] === 73 && WS[b[k - 1]] && (k + 2 >= b.length || WS[b[k + 2]])) { ei = k + 2; break; }
        }
        ops.push({ op: 'BI', args: [], raw: b.subarray(start, ei) });
        lx.p = ei;
        args = [];
        continue;
      }
      ops.push({ op: v.op, args });
      args = [];
    } else args.push(v);
  }
  return ops;
}

export function writeContent(ops) {
  const parts = [];
  let s = '';
  for (const o of ops) {
    if (o.raw) {
      parts.push(latin1(s));
      s = '';
      parts.push(o.raw, latin1('\n'));
      continue;
    }
    s += (o.args.length ? o.args.map(ser).join(' ') + ' ' : '') + o.op + '\n';
  }
  parts.push(latin1(s));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
