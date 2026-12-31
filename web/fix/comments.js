// Folio 1.7.2: export the comments in a PDF (for example an editor's or author's proof
// corrections) to a Word document or a plain text file.
//
// The comments are read straight from the PDF (the saved file, or the document as it is now if
// it has unsaved changes), so comments Folio doesn't draw itself, such as Acrobat's "Insert
// text" and "Replace text" marks, are included too. For each comment the list gives its number,
// page (the printed page number if the PDF has one, and the PDF page), what kind of mark it is,
// the text it marks, what the comment says, who made it and when, then any replies and its
// review status (Accepted, Rejected, ...).
//
// Acrobat-style proof marks:
//   - crossed-out text = "Delete" (the text that is crossed out is listed);
//   - a caret (^) = "Insert" (the words either side of it are listed, so you can find the place);
//   - crossed-out text with a caret = "Replace" (the old and new text);
//   - highlight, underline, notes, text boxes, drawings, shapes and stamps by their names.

import { Pdf, Ref, Str, Name, Stream } from './pdflite.js';

const X = () => window.__folioX;
const R_ = () => window.__folioR;
const h = (t, p, ...c) => R_().createElement(t, p, ...c);

// ---- reading the PDF ---------------------------------------------------------------------------

const PDFDOC = {
  0x80: 0x2022, 0x81: 0x2020, 0x82: 0x2021, 0x83: 0x2026, 0x84: 0x2014, 0x85: 0x2013, 0x86: 0x0192, 0x87: 0x2044,
  0x88: 0x2039, 0x89: 0x203a, 0x8a: 0x2212, 0x8b: 0x2030, 0x8c: 0x201e, 0x8d: 0x201c, 0x8e: 0x201d, 0x8f: 0x2018,
  0x90: 0x2019, 0x91: 0x201a, 0x92: 0x2122, 0x93: 0xfb01, 0x94: 0xfb02, 0x95: 0x0141, 0x96: 0x0152, 0x97: 0x0160,
  0x98: 0x0178, 0x99: 0x017d, 0x9a: 0x0131, 0x9b: 0x0142, 0x9c: 0x0153, 0x9d: 0x0161, 0x9e: 0x017e, 0xa0: 0x20ac,
  0x18: 0x02d8, 0x19: 0x02c7, 0x1a: 0x02c6, 0x1b: 0x02d9, 0x1c: 0x02dd, 0x1d: 0x02db, 0x1e: 0x02da, 0x1f: 0x02dc,
};

/** a PDF text string (PDFDocEncoding, UTF-16 with a byte order mark, or UTF-8 with one) */
export function text(v) {
  if (v == null) return '';
  if (v instanceof Name) return v.n;
  if (!(v instanceof Str)) return typeof v === 'string' ? v : '';
  const b = v.bytes;
  if (b.length >= 2 && b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b.subarray(2));
  if (b.length >= 2 && b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b.subarray(2));
  if (b.length >= 3 && b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder('utf-8').decode(b.subarray(3));
  let s = '';
  for (const c of b) s += String.fromCharCode(PDFDOC[c] ?? c);
  return s;
}

/** D:YYYYMMDDHHmmSS+HH'mm' → Date (or null) */
export function pdfDate(s) {
  const m = /^(?:D:)?(\d{4})(\d{2})?(\d{2})?(\d{2})?(\d{2})?(\d{2})?\s*([Zz+-])?\s*(\d{2})?'?\s*(\d{2})?'?/.exec(s || '');
  if (!m) return null;
  const [y, mo = '01', d = '01', hh = '00', mi = '00', ss = '00'] = m.slice(1, 7);
  const utc = Date.UTC(+y, +mo - 1, +d, +hh, +mi, +ss);
  if (!m[7]) {
    const t = new Date(+y, +mo - 1, +d, +hh, +mi, +ss); // no time zone: take it as local time
    return isNaN(t) ? null : t;
  }
  const off = m[7] === 'Z' || m[7] === 'z' ? 0 : (m[7] === '-' ? -1 : 1) * ((+(m[8] || 0)) * 60 + +(m[9] || 0));
  const t = new Date(utc - off * 60000);
  return isNaN(t) ? null : t;
}

export const showDate = (t) =>
  t ? t.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';

function roman(n) {
  const r = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
  let s = '';
  for (const [v, l] of r) while (n >= v) (s += l), (n -= v);
  return s;
}
function letters(n) {
  const l = String.fromCharCode(97 + ((n - 1) % 26));
  return l.repeat(Math.floor((n - 1) / 26) + 1);
}

/** the printed page numbers (page labels) the PDF gives its pages, or null if none */
export async function pageLabels(pdf, count) {
  const root = await pdf.resolve(pdf.trailer.get('Root'));
  const tree = root instanceof Map ? await pdf.resolve(root.get('PageLabels')) : null;
  if (!(tree instanceof Map)) return null;
  const ranges = [];
  const walk = async (node, depth) => {
    if (!(node instanceof Map) || depth > 20) return;
    const nums = await pdf.resolve(node.get('Nums'));
    if (Array.isArray(nums)) for (let i = 0; i + 1 < nums.length; i += 2) ranges.push([Number(await pdf.resolve(nums[i])), await pdf.resolve(nums[i + 1])]);
    const kids = await pdf.resolve(node.get('Kids'));
    if (Array.isArray(kids)) for (const k of kids) await walk(await pdf.resolve(k), depth + 1);
  };
  await walk(tree, 0);
  if (!ranges.length) return null;
  ranges.sort((a, b) => a[0] - b[0]);
  const out = [];
  for (let p = 0; p < count; p++) {
    let r = null;
    for (const x of ranges) if (x[0] <= p) r = x;
    if (!r || !(r[1] instanceof Map)) {
      out.push(String(p + 1));
      continue;
    }
    const d = r[1];
    const st = await pdf.resolve(d.get('St'));
    const n = (Number(st) || 1) + p - r[0];
    const style = (await pdf.resolve(d.get('S')))?.n;
    const prefix = text(await pdf.resolve(d.get('P')));
    const num = style === 'D' ? String(n) : style === 'R' ? roman(n).toUpperCase() : style === 'r' ? roman(n) : style === 'A' ? letters(n).toUpperCase() : style === 'a' ? letters(n) : '';
    out.push(prefix + num || String(p + 1));
  }
  return out;
}

const SKIP = new Set(['Popup', 'Link', 'Widget', 'PrinterMark', 'TrapNet', 'Watermark', '3D', 'Screen', 'Movie', 'RichMedia', 'Redact', 'Projection']);
const SHAPES = new Set(['Ink', 'Square', 'Circle', 'Line', 'Polygon', 'PolyLine']);
const MARKUP = new Set(['Highlight', 'Underline', 'Squiggly', 'StrikeOut']);

async function nums(pdf, v) {
  const a = await pdf.resolve(v);
  if (!Array.isArray(a)) return null;
  const out = [];
  for (const x of a) out.push(Number(await pdf.resolve(x)) || 0);
  return out;
}
const normRect = (r) => (r && r.length >= 4 ? [Math.min(r[0], r[2]), Math.min(r[1], r[3]), Math.max(r[0], r[2]), Math.max(r[1], r[3])] : null);

/** every annotation on every page, as plain objects */
export async function readAnnots(bytes) {
  const pdf = await Pdf.open(bytes);
  const pages = await pdf.pages();
  const labels = await pageLabels(pdf, pages.length).catch(() => null);
  const all = [];
  let synthetic = -1;
  for (let i = 0; i < pages.length; i++) {
    const list = await pdf.resolve(pages[i].dict.get('Annots'));
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      const d = await pdf.resolve(item);
      if (!(d instanceof Map)) continue;
      const sub = (await pdf.resolve(d.get('Subtype')))?.n ?? '';
      if (SKIP.has(sub)) continue;
      const irt = d.get('IRT');
      const str = async (k) => text(await pdf.resolve(d.get(k)));
      let contents = (await str('Contents')).replace(/\r\n?/g, '\n').trim();
      if (!contents) {
        const rc = await pdf.resolve(d.get('RC'));
        const rcs = rc instanceof Stream ? new TextDecoder().decode(await pdf.streamBytes(rc)) : text(rc);
        if (rcs)
          contents = rcs
            .replace(/<\/(p|div)>|<br\s*\/?>/gi, '\n')
            .replace(/<[^>]*>/g, '')
            .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&')
            .trim();
      }
      const q = await nums(pdf, d.get('QuadPoints'));
      const quads = [];
      if (q) for (let k = 0; k + 7 < q.length; k += 8) quads.push(q.slice(k, k + 8));
      all.push({
        id: item instanceof Ref ? item.num : synthetic--,
        page: i,
        sub,
        contents,
        author: await str('T'),
        subject: await str('Subj'),
        date: pdfDate((await str('M')) || (await str('CreationDate'))),
        created: pdfDate(await str('CreationDate')),
        irt: irt instanceof Ref ? irt.num : null,
        rt: (await pdf.resolve(d.get('RT')))?.n ?? (irt ? 'R' : null),
        state: await str('State'),
        stateModel: await str('StateModel'),
        name: (await pdf.resolve(d.get('Name')))?.n ?? '',
        ends: (await pdf.resolve(d.get('LE'))) ?? null,
        rect: normRect(await nums(pdf, d.get('Rect'))),
        quads,
      });
    }
  }
  return { annots: all, pages: pages.length, labels };
}

// ---- the text a mark covers, or the words around a place ---------------------------------------

const quadRect = (q) => [Math.min(q[0], q[2], q[4], q[6]), Math.min(q[1], q[3], q[5], q[7]), Math.max(q[0], q[2], q[4], q[6]), Math.max(q[1], q[3], q[5], q[7])];

/** t = the engine's page text: { chars, boxes (x0,y0,x1,y1 in PDF space), generated } */
export function markedText(t, quads) {
  if (!t || !quads.length) return '';
  const rs = quads.map(quadRect);
  let s = '';
  for (let i = 0; i < t.chars.length; i++) {
    const c = t.chars[i];
    if (t.generated?.[i] && c !== ' ') {
      if (/[\r\n]/.test(c) && s && !/\s$/.test(s)) s += ' ';
      continue;
    }
    const x = (t.boxes[i * 4] + t.boxes[i * 4 + 2]) / 2, y = (t.boxes[i * 4 + 1] + t.boxes[i * 4 + 3]) / 2;
    if (rs.some((r) => x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3])) s += c;
    else if (s && !/\s$/.test(s) && /\S/.test(c)) s += ' '; // a gap between two marked pieces
  }
  return s.replace(/\s+/g, ' ').trim();
}

/** the words either side of a point: "the quick ‸ fox". far = how close a word must be (points) */
export function around(t, x, y0, y1, far = 30, caret = true) {
  if (!t || !t.chars.length) return '';
  let best = -1, bestD = Infinity;
  for (let i = 0; i < t.chars.length; i++) {
    if (t.generated?.[i] || !/\S/.test(t.chars[i])) continue;
    const bx0 = t.boxes[i * 4], by0 = t.boxes[i * 4 + 1], bx1 = t.boxes[i * 4 + 2], by1 = t.boxes[i * 4 + 3];
    if (!(bx1 > bx0 || by1 > by0)) continue;
    const dy = y1 < by0 ? by0 - y1 : y0 > by1 ? y0 - by1 : 0;
    const dx = x < bx0 ? bx0 - x : x > bx1 ? x - bx1 : 0;
    const d = dy * 3 + dx;
    if (d < bestD) (bestD = d), (best = i);
  }
  if (best < 0 || bestD > far) return '';
  const cx = (t.boxes[best * 4] + t.boxes[best * 4 + 2]) / 2;
  const at = x > cx ? best + 1 : best; // the caret goes before char `at`
  const flat = (i0, i1) => {
    let s = '';
    for (let i = i0; i < i1; i++) s += t.generated?.[i] && /[\r\n]/.test(t.chars[i]) ? ' ' : t.chars[i];
    return s.replace(/\s+/g, ' ');
  };
  const before = flat(Math.max(0, at - 40), at), after = flat(at, Math.min(t.chars.length, at + 40));
  const b = before.split(' '), a = after.split(' ');
  // whole words: drop a cut-off word at the far ends, keep up to 4 words each side
  if (at - 40 > 0 && b.length > 1) b.shift();
  if (at + 40 < t.chars.length && a.length > 1) a.pop();
  const left = b.slice(-4).join(' '), right = a.slice(0, 4).join(' ');
  if (!caret) return (left + right).replace(/\s+/g, ' ').trim();
  // a caret between words gets spaces either side; one inside a word doesn't
  const gap = /\s$/.test(left) || /^\s/.test(right) || !left || !right;
  return gap ? `${left.trim()} ‸ ${right.trim()}`.trim() : `${left.trimStart()}‸${right.trimEnd()}`;
}

// ---- turning annotations into a list of comments -----------------------------------------------

const KIND = {
  Highlight: 'Highlight', Underline: 'Underline', Squiggly: 'Squiggly underline', StrikeOut: 'Delete', Caret: 'Insert',
  Text: 'Note', FreeText: 'Text box', Ink: 'Drawing', Square: 'Rectangle', Circle: 'Ellipse', Polygon: 'Polygon',
  PolyLine: 'Lines', Stamp: 'Stamp', FileAttachment: 'Attached file', Sound: 'Sound',
};

function kindOf(a) {
  if (a.sub === 'Line') return Array.isArray(a.ends) && a.ends.some((e) => e instanceof Name && e.n !== 'None') ? 'Arrow' : 'Line';
  if (a.sub === 'Stamp') {
    const n = a.name.replace(/^SB/, '').replace(/^#/, '').replace(/([a-z])([A-Z])/g, '$1 $2');
    return n && !/^Folio/.test(a.name) ? `Stamp (${n})` : 'Stamp';
  }
  return KIND[a.sub] ?? a.sub;
}

/**
 * read = readAnnots(...) result; pageText(i) → the engine's text of page i (async)
 * returns { items: [{ n, page, label, kind, marked, comment, author, date, replies, status }], authors }
 */
export async function commentList(read, pageText, opts = {}) {
  const byId = new Map(read.annots.map((a) => [a.id, a]));
  const skipStamp = (a) => a.sub === 'Stamp' && /^Folio(Signature|Initials)$/.test(a.name);
  const statuses = new Map(); // root id -> [{ state, author, date }]
  const replies = new Map();
  const groups = new Map();
  const roots = [];
  const rootOf = (a) => {
    const seen = new Set();
    while (a.irt != null && byId.has(a.irt) && !seen.has(a.id)) (seen.add(a.id), (a = byId.get(a.irt)));
    return a;
  };
  for (const a of read.annots) {
    if (skipStamp(a)) continue;
    if (a.irt != null && byId.has(a.irt)) {
      const root = rootOf(a);
      if (a.state && (a.stateModel || 'Review') === 'Review') statuses.set(root.id, [...(statuses.get(root.id) ?? []), a]);
      else if (a.state) continue; // "Marked" check marks are private to the reader
      else if (a.rt === 'Group') groups.set(root.id, [...(groups.get(root.id) ?? []), a]);
      else replies.set(root.id, [...(replies.get(root.id) ?? []), a]);
      continue;
    }
    roots.push(a);
  }
  const texts = new Map();
  const tx = async (p) => {
    if (!texts.has(p)) texts.set(p, await pageText(p).catch(() => null));
    return texts.get(p);
  };
  const items = [];
  for (const a of roots) {
    const members = [a, ...(groups.get(a.id) ?? [])];
    const strike = members.find((m) => m.sub === 'StrikeOut');
    const caret = members.find((m) => m.sub === 'Caret');
    let kind = kindOf(a);
    if (strike && caret) kind = 'Replace';
    const shape = SHAPES.has(a.sub) || a.sub === 'Stamp';
    const comment = members.map((m) => m.contents).find(Boolean) ?? '';
    if (shape && !comment && opts.shapes === false) continue;
    let marked = '';
    const markup = members.filter((m) => MARKUP.has(m.sub));
    if (markup.length) {
      const t = await tx(a.page);
      marked = markup.map((m) => markedText(t, m.quads.length ? m.quads : m.rect ? [[m.rect[0], m.rect[3], m.rect[2], m.rect[3], m.rect[0], m.rect[1], m.rect[2], m.rect[1]]] : [])).filter(Boolean).join(' … ');
    } else if (caret?.rect) {
      const r = caret.rect;
      marked = around(await tx(a.page), (r[0] + r[2]) / 2, r[1], r[3]);
    } else if ((a.sub === 'Text' || a.sub === 'FileAttachment' || a.sub === 'Sound') && a.rect) {
      const w = around(await tx(a.page), a.rect[0], a.rect[3] - 16, a.rect[3], 24, false);
      if (w) marked = `Near: ${w}`;
    }
    const st = (statuses.get(a.id) ?? []).sort((p, q) => (p.date ?? 0) - (q.date ?? 0));
    const last = new Map();
    for (const s of st) last.set(s.author, s);
    const status = [...last.values()].filter((s) => s.state !== 'None').map((s) => ({ state: s.state, author: s.author, date: s.date }));
    items.push({
      id: a.id,
      page: a.page,
      label: read.labels ? read.labels[a.page] : String(a.page + 1),
      kind,
      marked,
      comment: kind === 'Replace' ? caret.contents || strike.contents || comment : comment,
      author: a.author,
      date: a.date ?? a.created,
      replies: (replies.get(a.id) ?? []).filter((r) => r.contents).sort((p, q) => (p.date ?? 0) - (q.date ?? 0)).map((r) => ({ author: r.author, date: r.date, text: r.contents })),
      status,
      y: a.rect ? -a.rect[3] : 0,
      x: a.rect ? a.rect[0] : 0,
    });
  }
  // in reading order: page, then top to bottom, then left to right (a line's height apart)
  items.sort((p, q) => p.page - q.page || (Math.abs(p.y - q.y) > 6 ? p.y - q.y : p.x - q.x));
  const authors = [...new Set(items.map((i) => i.author).filter(Boolean))].sort((a, b) => a.localeCompare(b));
  const chosen = opts.author ? items.filter((i) => i.author === opts.author) : items;
  chosen.forEach((it, k) => (it.n = k + 1));
  return { items: chosen, authors, total: items.length };
}

// ---- writing --------------------------------------------------------------------------------

const pageName = (it, read) => (read.labels && it.label !== String(it.page + 1) ? `${it.label} (PDF page ${it.page + 1})` : String(it.page + 1));
const quote = (s) => `“${s}”`;

/** one line saying what the comment asks for, used in the text file */
function summary(it) {
  const c = it.comment;
  switch (it.kind) {
    case 'Replace':
      return `Replace ${quote(it.marked)} with ${quote(c)}`;
    case 'Insert':
      return `Insert ${c ? quote(c) : '(nothing written)'}${it.marked ? ` at: ${it.marked}` : ''}`;
    case 'Delete':
      return `Delete ${quote(it.marked)}${c ? `: ${c}` : ''}`;
    default: {
      const m = it.marked ? (it.marked.startsWith('Near: ') ? ` (${it.marked.replace('Near: ', 'near: ')})` : ` ${quote(it.marked)}`) : '';
      return `${it.kind}${m}${c ? `: ${c}` : ''}`;
    }
  }
}

const statusText = (s) => s.map((x) => `${x.state}${x.author ? ` (${x.author})` : ''}`).join('; ');

export function toText(list, read, docName, when = new Date()) {
  const L = [];
  L.push(`Comments on ${docName}`);
  L.push(`Exported from Folio on ${showDate(when)}: ${list.items.length} ${list.items.length === 1 ? 'comment' : 'comments'}`);
  let page = -1;
  for (const it of list.items) {
    if (it.page !== page) {
      L.push('', `Page ${pageName(it, read)}`);
      page = it.page;
    }
    const who = [it.author, showDate(it.date)].filter(Boolean).join(', ');
    const body = summary(it).split('\n');
    L.push(`${it.n}. ${body[0]}${who ? `  [${who}]` : ''}`);
    for (const more of body.slice(1)) L.push(`   ${more}`);
    if (it.status.length) L.push(`   Status: ${statusText(it.status)}`);
    for (const r of it.replies) {
      const rw = [r.author || 'Reply', showDate(r.date)].filter(Boolean).join(', ');
      const t = r.text.split('\n');
      L.push(`   Reply from ${rw}: ${t[0]}`);
      for (const more of t.slice(1)) L.push(`      ${more}`);
    }
  }
  if (!list.items.length) L.push('', 'There are no comments.');
  return '\uFEFF' + L.join('\r\n') + '\r\n';
}

// a small .docx writer: one table, landscape A4

const esc = (s) =>
  String(s)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFF]/;

function run(s, { b, i, color, size } = {}) {
  const parts = String(s ?? '').split('\n');
  const rtl = RTL.test(s);
  const pr = `<w:rPr>${b ? '<w:b/><w:bCs/>' : ''}${i ? '<w:i/><w:iCs/>' : ''}${color ? `<w:color w:val="${color}"/>` : ''}${size ? `<w:sz w:val="${size}"/><w:szCs w:val="${size}"/>` : ''}${rtl ? '<w:rtl/>' : ''}</w:rPr>`;
  return parts.map((p, k) => `<w:r>${pr}${k ? '<w:br/>' : ''}<w:t xml:space="preserve">${esc(p)}</w:t></w:r>`).join('');
}
const para = (runs, { keep, after = 0, style, jc } = {}) =>
  `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}${keep ? '<w:keepNext/>' : ''}<w:spacing w:before="0" w:after="${after}"/>${jc ? `<w:jc w:val="${jc}"/>` : ''}</w:pPr>${runs}</w:p>`;

const COLS = [
  ['No.', 560],
  ['Page', 1000],
  ['Type', 1300],
  ['Text marked', 3500],
  ['Comment', 5110],
  ['By', 1500],
  ['Date', 1600],
];

function cell(content, w, { head } = {}) {
  return `<w:tc><w:tcPr><w:tcW w:w="${w}" w:type="dxa"/>${head ? '<w:shd w:val="clear" w:color="auto" w:fill="E7E6E6"/>' : ''}</w:tcPr>${content || para('')}</w:tc>`;
}

export function toDocxXml(list, read, docName, when = new Date()) {
  const rows = [];
  rows.push(`<w:tr><w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>${COLS.map(([t, w]) => cell(para(run(t, { b: true })), w, { head: true })).join('')}</w:tr>`);
  for (const it of list.items) {
    let comment = '';
    if (it.kind === 'Replace') comment = para(run('Replace with: ', { i: true, color: '595959' }) + run(it.comment || '(nothing written)'));
    else if (it.kind === 'Insert') comment = para(run('Insert: ', { i: true, color: '595959' }) + run(it.comment || '(nothing written)'));
    else if (it.comment) comment = para(run(it.comment));
    if (it.status.length) comment += para(run('Status: ', { i: true, color: '595959' }) + run(statusText(it.status)));
    for (const r of it.replies)
      comment += para(run(`Reply from ${[r.author || 'someone', showDate(r.date)].filter(Boolean).join(', ')}: `, { i: true, color: '595959' }) + run(r.text));
    const marked = it.marked.startsWith('Near: ') ? para(run('Near: ', { i: true, color: '595959' }) + run(it.marked.slice(6))) : para(run(it.marked));
    rows.push(
      `<w:tr><w:trPr><w:cantSplit/></w:trPr>${[
        cell(para(run(it.n)), COLS[0][1]),
        cell(para(run(pageName(it, read))), COLS[1][1]),
        cell(para(run(it.kind)), COLS[2][1]),
        cell(marked, COLS[3][1]),
        cell(comment, COLS[4][1]),
        cell(para(run(it.author)), COLS[5][1]),
        cell(para(run(showDate(it.date))), COLS[6][1]),
      ].join('')}</w:tr>`,
    );
  }
  const border = (s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="A6A6A6"/>`;
  const table = `<w:tbl><w:tblPr><w:tblW w:w="${COLS.reduce((n, c) => n + c[1], 0)}" w:type="dxa"/><w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="40" w:type="dxa"/><w:left w:w="80" w:type="dxa"/><w:bottom w:w="40" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr><w:tblGrid>${COLS.map((c) => `<w:gridCol w:w="${c[1]}"/>`).join('')}</w:tblGrid>${rows.join('')}</w:tbl>`;
  const n = list.items.length;
  const body =
    para(run(`Comments on ${docName}`, { b: true, size: 32 }), { after: 60, style: 'Title' }) +
    para(run(`Exported from Folio on ${showDate(when)}: ${n} ${n === 1 ? 'comment' : 'comments'}.`, { color: '595959' }), { after: 200 }) +
    (n ? table : para(run('There are no comments.'))) +
    para('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}<w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`;
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Times New Roman"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="en-AU" w:eastAsia="en-US" w:bidi="he-IL"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:rPr><w:sz w:val="32"/><w:szCs w:val="32"/></w:rPr></w:style><w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>`;

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
const crc32 = (b) => {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};
async function deflateRaw(b) {
  const s = new Blob([b]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}

/** files: [[name, string|Uint8Array]] → zip bytes */
export async function zip(files, when = new Date()) {
  const enc = new TextEncoder();
  const dosTime = ((when.getHours() << 11) | (when.getMinutes() << 5) | (when.getSeconds() >> 1)) & 0xffff;
  const dosDate = (((when.getFullYear() - 1980) << 9) | ((when.getMonth() + 1) << 5) | when.getDate()) & 0xffff;
  const parts = [], central = [];
  let off = 0;
  for (const [name, data] of files) {
    const raw = typeof data === 'string' ? enc.encode(data) : data;
    const comp = await deflateRaw(raw);
    const nm = enc.encode(name);
    const crc = crc32(raw);
    const head = new DataView(new ArrayBuffer(30));
    head.setUint32(0, 0x04034b50, true);
    head.setUint16(4, 20, true);
    head.setUint16(6, 0x0800, true); // names in UTF-8
    head.setUint16(8, 8, true);
    head.setUint16(10, dosTime, true);
    head.setUint16(12, dosDate, true);
    head.setUint32(14, crc, true);
    head.setUint32(18, comp.length, true);
    head.setUint32(22, raw.length, true);
    head.setUint16(26, nm.length, true);
    parts.push(new Uint8Array(head.buffer), nm, comp);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(10, 8, true);
    c.setUint16(12, dosTime, true);
    c.setUint16(14, dosDate, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, comp.length, true);
    c.setUint32(24, raw.length, true);
    c.setUint16(28, nm.length, true);
    c.setUint32(42, off, true);
    central.push(new Uint8Array(c.buffer), nm);
    off += 30 + nm.length + comp.length;
  }
  const size = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, files.length, true);
  end.setUint16(10, files.length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, off, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) (out.set(p, at), (at += p.length));
  return out;
}

export async function toDocx(list, read, docName, when = new Date()) {
  const iso = when.toISOString().replace(/\.\d+Z$/, 'Z');
  return zip(
    [
      ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`],
      ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`],
      ['word/_rels/document.xml.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`],
      ['word/document.xml', toDocxXml(list, read, docName, when)],
      ['word/styles.xml', STYLES],
      ['docProps/core.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(`Comments on ${docName}`)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified></cp:coreProperties>`],
    ],
    when,
  );
}

// ---- the dialog -----------------------------------------------------------------------------

const KEY = 'folio.exportComments';
const load = () => {
  try {
    return { format: 'docx', shapes: true, ...JSON.parse(localStorage.getItem(KEY) || '{}'), author: '' };
  } catch {
    return { format: 'docx', shapes: true, author: '' };
  }
};

function Dialog({ doc, read, first, pageText, done }) {
  const React = R_();
  const [o, setO] = React.useState(load);
  const [list, setList] = React.useState(first);
  const set = (p) => setO((v) => ({ ...v, ...p }));
  React.useEffect(() => {
    let live = true;
    commentList(read, pageText, o).then((l) => live && setList(l));
    return () => {
      live = false;
    };
  }, [o.shapes, o.author]);
  const n = list.items.length;
  const pages = new Set(list.items.map((i) => i.page)).size;
  return h(
    X().V,
    {
      title: 'Export comments',
      sub: `${doc.name}: a list of the comments, for example proof corrections, to read or send in Word or as plain text.`,
      testid: 'ec-dialog',
      onCancel: () => done(),
      footer: h(
        R_().Fragment,
        null,
        h('button', { className: 'btn', onClick: () => done() }, 'Cancel'),
        h('button', { className: 'btn primary', disabled: !n, onClick: () => done({ ...o, list }), 'data-testid': 'ec-save' }, 'Save…'),
      ),
    },
    h(
      'div',
      { className: 'form-row' },
      h('label', { htmlFor: 'ec-format' }, 'Save as'),
      h(
        'select',
        { id: 'ec-format', value: o.format, onChange: (e) => set({ format: e.target.value }), 'data-testid': 'ec-format' },
        h('option', { value: 'docx' }, 'A Word document (.docx), as a table'),
        h('option', { value: 'txt' }, 'Plain text (.txt)'),
      ),
    ),
    list.authors.length > 1 &&
      h(
        'div',
        { className: 'form-row' },
        h('label', { htmlFor: 'ec-author' }, 'Comments by'),
        h(
          'select',
          { id: 'ec-author', value: o.author, onChange: (e) => set({ author: e.target.value }), 'data-testid': 'ec-author' },
          h('option', { value: '' }, 'Everyone'),
          ...list.authors.map((a) => h('option', { key: a, value: a }, a)),
        ),
      ),
    h(
      'div',
      { className: 'check-row' },
      h('input', { type: 'checkbox', id: 'ec-shapes', checked: o.shapes, onChange: (e) => set({ shapes: e.target.checked }), 'data-testid': 'ec-shapes' }),
      h('label', { htmlFor: 'ec-shapes' }, 'Include drawings, shapes and stamps that have no comment written on them'),
    ),
    h(
      'p',
      { 'data-testid': 'ec-count', style: { marginTop: 12 } },
      n ? `${n} ${n === 1 ? 'comment' : 'comments'} on ${pages} ${pages === 1 ? 'page' : 'pages'}, in page order, with their replies and status.` : 'There are no comments to export.',
    ),
    read.labels &&
      h('p', { style: { color: 'var(--muted)' } }, 'Pages are given by the page numbers printed in this PDF, with the PDF page number in brackets where it differs.'),
    doc.dirty && h('p', { style: { color: 'var(--muted)' } }, 'This includes the changes you haven’t saved yet.'),
  );
}

async function exportComments(doc) {
  const x = X();
  const host = x.G();
  doc = doc ?? window.__folioApp.active();
  if (!doc) return;
  const eng = await x.J();
  let opened = null;
  try {
    const prep = await x.pt('Reading the comments', async () => {
      const bytes = doc.path && !doc.dirty ? await host.readFile(doc.path) : (await doc.build()).bytes;
      const read = await readAnnots(bytes);
      const r = await x.Di(bytes, doc.name, x.To);
      opened = r.info.id;
      const pageText = (i) => eng.text(opened, i, 3);
      const first = await commentList(read, pageText, { ...load() });
      return { read, pageText, first };
    });
    const o = await x.B((done) => h(Dialog, { doc, ...prep, done }));
    if (!o) return;
    try {
      localStorage.setItem(KEY, JSON.stringify({ format: o.format, shapes: o.shapes }));
    } catch {
      /* not kept */
    }
    const ext = o.format === 'txt' ? '.txt' : '.docx';
    const base = doc.name.replace(/\.pdf$/i, '');
    let out = await host.saveFileDialog({
      title: 'Save the list of comments',
      defaultName: `${base} (comments)${ext}`,
      defaultDir: doc.suggestedDir(),
      filters: [o.format === 'txt' ? { name: 'Text files', pattern: '*.txt' } : { name: 'Word documents', pattern: '*.docx' }],
    });
    if (!out) return;
    if (!out.toLowerCase().endsWith(ext)) out += ext;
    const when = new Date();
    const data = o.format === 'txt' ? new TextEncoder().encode(toText(o.list, prep.read, doc.name, when)) : await toDocx(o.list, prep.read, doc.name, when);
    await host.writeFile(out, data);
    const n = o.list.items.length;
    const app = window.go?.main?.App;
    x.U(`Saved ${n} ${n === 1 ? 'comment' : 'comments'} in ${x.W(out)}`, {
      action: app?.OpenDocument
        ? { label: o.format === 'txt' ? 'Open it' : 'Open in Word', run: () => void app.OpenDocument(out).catch((e) => x.H('The file couldn’t be opened', e?.message || String(e))) }
        : host.kind === 'windows'
          ? { label: 'Show in folder', run: () => void host.showInFolder(out) }
          : undefined,
    });
    return out;
  } catch (e) {
    await x.H('The comments couldn’t be exported', e?.message || String(e));
  } finally {
    if (opened != null) eng.close(opened).catch(() => {});
  }
}

window.__folioExportComments = exportComments;
window.__folioCommentsTest = { readAnnots, commentList, toText, toDocx, toDocxXml, markedText, around, pdfDate, pageLabels, text };
window.__folioZip = zip;
