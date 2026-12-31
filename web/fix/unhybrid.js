// Folio 1.7.7: keep the hidden structure (tags for screen readers, and anything else) of
// PDFs made by Word when Folio saves them.
//
// Word writes "hybrid" PDFs: an old-style cross-reference table for most objects plus a second,
// compressed table (/XRefStm) for the objects it packed into object streams, which in Word's
// files are the whole tag tree. The PDF engine reads both, but when it writes a file it leaves
// out the packed objects, so the saved file pointed at a tag tree that was no longer there.
//
// (Appending an update that repeats the packed objects is not enough: the engine still drops
// them.) So when Folio reads such a file, this writes it out again as one plain PDF with a single
// old-style table: the same objects under the same numbers, with the packed ones unpacked.
// Nothing in the document changes. Files that are encrypted or signed are left alone.
import { Pdf, Stream, Name, ser, latin1 } from './pdflite.js';

const has = (b, word) => {
  const w = [...word].map((c) => c.charCodeAt(0));
  const first = w[0];
  for (let i = b.indexOf(first); i >= 0 && i <= b.length - w.length; i = b.indexOf(first, i + 1)) {
    let k = 1;
    while (k < w.length && b[i + k] === w[k]) k++;
    if (k === w.length) return true;
  }
  return false;
};

export async function unhybrid(bytes) {
  try {
    if (!(bytes instanceof Uint8Array) || bytes.length < 64) return bytes;
    if (!has(bytes, '/XRefStm')) return bytes;
    if (has(bytes, '/ByteRange')) return bytes;
    const pdf = await Pdf.open(bytes);
    if (pdf.trailer.has('Encrypt')) return bytes;
    const objs = [];
    for (const [n, e] of pdf.xref) {
      if (n === 0 || e.free) continue;
      let v = e.off !== undefined ? pdf.parseAt(e.off).value : await pdf.get(n);
      if (v === null || v === undefined) continue;
      if (v instanceof Stream) {
        const t = v.dict.get('Type');
        if (t instanceof Name && (t.n === 'ObjStm' || t.n === 'XRef')) continue;
      }
      objs.push([n, v]);
    }
    if (!objs.some(([n]) => pdf.xref.get(n).stm !== undefined)) return bytes;
    objs.sort((a, b) => a[0] - b[0]);
    const parts = [];
    let len = 0;
    const push = (u) => {
      parts.push(u);
      len += u.length;
    };
    const head = /^%PDF-\d\.\d/.exec(new TextDecoder('latin1').decode(bytes.subarray(0, 8)))?.[0] ?? '%PDF-1.7';
    push(latin1(head + '\n%\xe2\xe3\xcf\xd3\n'));
    const offs = new Map();
    for (const [n, v] of objs) {
      offs.set(n, len);
      if (v instanceof Stream) {
        const d = new Map(v.dict);
        d.set('Length', v.raw.length);
        push(latin1(`${n} 0 obj\n${ser(d)}\nstream\n`));
        push(v.raw);
        push(latin1('\nendstream\nendobj\n'));
      } else push(latin1(`${n} 0 obj\n${ser(v)}\nendobj\n`));
    }
    const size = objs[objs.length - 1][0] + 1;
    const xrefAt = len;
    const rows = ['xref\n0 ' + size + '\n'];
    for (let n = 0; n < size; n++)
      rows.push(offs.has(n) ? String(offs.get(n)).padStart(10, '0') + ' 00000 n\r\n' : '0000000000 ' + (n ? '00001' : '65535') + ' f\r\n');
    const t = new Map();
    t.set('Size', size);
    for (const k of ['Root', 'Info', 'ID']) if (pdf.trailer.has(k)) t.set(k, pdf.trailer.get(k));
    push(latin1(rows.join('') + `trailer\n${ser(t)}\nstartxref\n${xrefAt}\n%%EOF\n`));
    const out = new Uint8Array(len);
    let at = 0;
    for (const p of parts) {
      out.set(p, at);
      at += p.length;
    }
    return out;
  } catch (e) {
    console.warn('Folio: could not unpack the compressed objects of a hybrid PDF', e);
    return bytes;
  }
}

window.__folioUnhybrid = unhybrid;
