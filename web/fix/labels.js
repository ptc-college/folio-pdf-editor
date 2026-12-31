// Folio 1.7.7: page numbers that match print ("page labels" in PDF terms).
//
// A PDF can say what number each page shows in a reader, separately from its position in the
// file: an article that starts on page 233 of a journal can show 233, 234, ... and a book's front
// matter i, ii, iii. Nothing printed on the pages changes. Folio shows the label in the page box
// at the bottom ("233 (1 of 12)") and accepts a label typed there; Pages › Page numbers… sets them.
//
// Labels already in a file are read by the PDF engine (info.pageLabels, one string per page) and
// follow their pages when pages are moved. Once set in Folio they live in the document's state as
// ranges, labels: [{ start, style, prefix, first }] (start = page position from 0; style 'D' 1 2 3,
// 'r' i ii, 'R' I II, 'a' a b, 'A' A B, '' none), with [] meaning "no page numbering"; saving
// writes them into the file's catalogue (/PageLabels).
import { Pdf, Update, Ref, Name, Str } from './pdflite.js';

const X = () => window.__folioX;
const R_ = () => window.__folioR;
const h = (t, p, ...c) => R_().createElement(t, p, ...c);

// ---- numbers in each style

export function roman(n) {
  if (n < 1 || n > 4999) return String(n);
  const t = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
  let s = '';
  for (const [v, r] of t) while (n >= v) { s += r; n -= v; }
  return s;
}
export function unroman(s) {
  const v = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
  let n = 0;
  for (let i = 0; i < s.length; i++) {
    const a = v[s[i]], b = v[s[i + 1]] ?? 0;
    if (!a) return null;
    n += a < b ? -a : a;
  }
  return n > 0 && roman(n) === s ? n : null;
}
// a, b, ... z, aa, bb, ... zz, aaa (as PDF readers count)
export const letters = (n) => (n < 1 ? '' : String.fromCharCode(97 + ((n - 1) % 26)).repeat(Math.floor((n - 1) / 26) + 1));
const unletters = (s) => (/^([a-z])\1*$/.test(s) ? (s.length - 1) * 26 + (s.charCodeAt(0) - 96) : null);

export function num(style, n) {
  switch (style) {
    case 'D': return String(n);
    case 'r': return roman(n);
    case 'R': return roman(n).toUpperCase();
    case 'a': return letters(n);
    case 'A': return letters(n).toUpperCase();
    default: return '';
  }
}

/** the label of page i (from 0) under ranges */
export function labelFor(ranges, i) {
  let r = null;
  for (const x of ranges) if (x.start <= i && (!r || x.start >= r.start)) r = x;
  if (!r) return String(i + 1);
  return (r.prefix ?? '') + num(r.style, (r.first ?? 1) + i - r.start);
}

/** ranges that give these labels (for labels read from a file) */
export function parseLabels(labels) {
  const out = [];
  let prev = null;
  labels.forEach((s, i) => {
    s = s ?? '';
    let m, style = '', prefix = s, n = null;
    if ((m = /^(.*?)(\d+)$/.exec(s))) { style = 'D'; prefix = m[1]; n = Number(m[2]); }
    else if ((m = /^(.*?)([ivxlcdm]+)$/.exec(s)) && unroman(m[2])) { style = 'r'; prefix = m[1]; n = unroman(m[2]); }
    else if ((m = /^(.*?)([IVXLCDM]+)$/.exec(s)) && unroman(m[2].toLowerCase())) { style = 'R'; prefix = m[1]; n = unroman(m[2].toLowerCase()); }
    else if ((m = /^(.*?)(([a-z])\3*)$/.exec(s))) { style = 'a'; prefix = m[1]; n = unletters(m[2]); }
    else if ((m = /^(.*?)(([A-Z])\3*)$/.exec(s))) { style = 'A'; prefix = m[1]; n = unletters(m[2].toLowerCase()); }
    if (prev && prev.style === style && prev.prefix === prefix && (style === '' || n === prev.last + 1)) {
      prev.last = n;
      return;
    }
    prev = { start: i, style, prefix, first: n ?? 1, last: n };
    out.push(prev);
  });
  return out.map(({ start, style, prefix, first }) => ({ start, style, prefix, first }));
}

const plain = (labels) => labels.every((s, i) => s === String(i + 1));

/** the labels of the document's pages as they are now, or null if they are just 1, 2, 3 */
export function labelsOf(doc) {
  const st = doc.state;
  const n = st.pages.length;
  if (Array.isArray(st.labels)) {
    if (!st.labels.length) return null;
    const l = st.pages.map((_, i) => labelFor(st.labels, i));
    return plain(l) ? null : l;
  }
  let any = false;
  const l = st.pages.map((p, i) => {
    const s = doc.sources?.get(p.src)?.info?.pageLabels?.[p.index];
    if (s) any = true;
    return s || String(i + 1);
  });
  return any && n && !plain(l) ? l : null;
}

// cache by state object, so the page box doesn't recompute on every render
const cache = new WeakMap();
const cached = (doc) => {
  if (!doc?.state) return null;
  if (!cache.has(doc.state)) cache.set(doc.state, labelsOf(doc));
  return cache.get(doc.state);
};
export const labelOf = (doc, i) => cached(doc)?.[i] ?? null;
/** page number (from 1) whose label is s, or undefined */
export function findLabel(doc, s) {
  const l = cached(doc);
  if (!l || !s) return undefined;
  let i = l.indexOf(s);
  if (i < 0) i = l.findIndex((x) => x.toLowerCase() === s.toLowerCase());
  return i < 0 ? undefined : i + 1;
}

// ---- writing them into the file

const text = (s) => {
  if (/^[\x20-\x7e]*$/.test(s)) return new Str(new TextEncoder().encode(s));
  const b = [0xfe, 0xff];
  for (const c of s) {
    const u = c.codePointAt(0);
    if (u > 0xffff) { const v = u - 0x10000; b.push(0xd8 | (v >> 18), (v >> 10) & 255, 0xdc | ((v >> 8) & 3), v & 255); }
    else b.push(u >> 8, u & 255);
  }
  return new Str(new Uint8Array(b));
};

export async function writeLabels(bytes, ranges, count) {
  const pdf = await Pdf.open(bytes);
  if (pdf.trailer.has('Encrypt')) return bytes;
  const ref = pdf.trailer.get('Root');
  if (!(ref instanceof Ref)) return bytes;
  const root = new Map(await pdf.resolve(ref));
  const rs = ranges.filter((r) => r.start >= 0 && r.start < count).sort((a, b) => a.start - b.start);
  if (!rs.length) root.delete('PageLabels');
  else {
    if (rs[0].start !== 0) rs.unshift({ start: 0, style: 'D', prefix: '', first: 1 });
    const nums = [];
    for (const r of rs) {
      const d = new Map();
      if (r.style) d.set('S', new Name(r.style));
      if (r.prefix) d.set('P', text(r.prefix));
      if ((r.first ?? 1) !== 1) d.set('St', Math.max(1, Math.round(r.first)));
      nums.push(r.start, d);
    }
    root.set('PageLabels', new Map([['Nums', nums]]));
  }
  const up = new Update(pdf);
  up.set(ref, root);
  return up.build();
}

// ---- the dialog

const STYLES = [
  ['D', '1, 2, 3'],
  ['r', 'i, ii, iii'],
  ['R', 'I, II, III'],
  ['a', 'a, b, c'],
  ['A', 'A, B, C'],
  ['', 'No number (the text before it only)'],
];

function Dialog({ doc, done }) {
  const React = R_();
  const n = doc.state.pages.length;
  const cur = labelsOf(doc);
  const init = cur ? parseLabels(cur) : [{ start: 0, style: 'D', prefix: '', first: 1 }];
  const [rs, setRs] = React.useState(() => init.map((r) => ({ ...r, from: String(r.start + 1), firstS: String(r.first) })));
  const set = (i, p) => setRs((v) => v.map((r, k) => (k === i ? { ...r, ...p } : r)));
  const clean = rs
    .map((r) => ({ start: Math.max(0, Math.min(n - 1, (parseInt(r.from, 10) || 1) - 1)), style: r.style, prefix: r.prefix, first: Math.max(1, parseInt(r.firstS, 10) || 1) }))
    .sort((a, b) => a.start - b.start)
    .filter((r, i, a) => i === 0 || r.start !== a[i - 1].start);
  if (clean.length) clean[0].start = 0;
  const preview = [0, 1, 2].filter((i) => i < n).map((i) => labelFor(clean, i));
  const ends = clean.map((r, i) => (i + 1 < clean.length ? clean[i + 1].start - 1 : n - 1));
  const add = () => {
    const last = clean[clean.length - 1];
    const at = Math.min(n, (last?.start ?? 0) + 2);
    setRs((v) => [...v, { from: String(at), style: 'D', prefix: '', firstS: '1' }]);
  };
  const row = (r, i) =>
    h(
      'div',
      { key: i, className: 'pl-row', 'data-testid': 'pl-row' },
      h('label', null, 'From page'),
      i === 0
        ? h('span', { className: 'pl-first' }, '1')
        : h('input', { type: 'number', min: 2, max: n, value: r.from, onChange: (e) => set(i, { from: e.target.value }), 'data-testid': 'pl-from', 'aria-label': 'From page' }),
      h('select', { value: r.style, onChange: (e) => set(i, { style: e.target.value }), 'data-testid': 'pl-style', 'aria-label': 'Style' }, ...STYLES.map(([v, l]) => h('option', { key: v, value: v }, l))),
      h('input', { type: 'text', placeholder: 'Text before (optional)', value: r.prefix, onChange: (e) => set(i, { prefix: e.target.value }), 'data-testid': 'pl-prefix', 'aria-label': 'Text before the number' }),
      h('label', null, 'starting at'),
      h('input', { type: 'number', min: 1, value: r.firstS, disabled: !r.style, onChange: (e) => set(i, { firstS: e.target.value }), 'data-testid': 'pl-start', 'aria-label': 'Starting number' }),
      rs.length > 1 && i > 0 ? h('button', { className: 'ibtn small', title: 'Remove this part', onClick: () => setRs((v) => v.filter((_, k) => k !== i)) }, '×') : h('span'),
    );
  const summary = clean.map((r, i) => {
    const a = r.start, b = ends[i];
    const pages = a === b ? `Page ${a + 1}` : `Pages ${a + 1}–${b + 1}`;
    const first = labelFor(clean, a), last = labelFor(clean, b);
    return h('li', { key: i }, `${pages} show `, first === last ? `“${first}”` : `${first} to ${last}`);
  });
  return h(
    X().V,
    {
      title: 'Page numbers',
      sub: 'The page numbers Folio and other PDF readers show for this file, for example 233 for an article that starts on page 233 of a journal. Nothing printed on the pages changes. Some simple PDF readers ignore them and count from 1.',
      testid: 'pl-dialog',
      wide: true,
      onCancel: () => done(),
      footer: h(
        R_().Fragment,
        null,
        h('div', { className: 'left' }, h('button', { className: 'btn', onClick: () => done({ ranges: [] }), 'data-testid': 'pl-clear', disabled: !cur }, 'Remove page numbering')),
        h('button', { className: 'btn', onClick: () => done() }, 'Cancel'),
        h('button', { className: 'btn primary', onClick: () => done({ ranges: clean }), 'data-testid': 'pl-ok' }, 'OK'),
      ),
    },
    ...rs.map(row),
    h('button', { className: 'btn small', onClick: add, disabled: rs.length >= n, 'data-testid': 'pl-add', style: { marginTop: 4 } }, 'Add a part with different numbering…'),
    h('ul', { className: 'pl-summary', 'data-testid': 'pl-summary' }, ...summary),
    h('p', { className: 'hint' }, `The first pages will show: ${preview.join(', ')}${n > 3 ? ', …' : ''}`),
  );
}

export async function editLabels(doc) {
  doc = doc ?? window.__folioApp.active();
  if (!doc) return;
  const r = await X().B((done) => h(Dialog, { doc, done }));
  if (!r) return;
  doc.store.commit({ ...doc.state, labels: r.ranges }, 'Page numbers');
  const l = labelsOf(doc);
  X().U(l ? `Page numbers set: page 1 shows ${l[0]}` : 'Page numbering removed: pages count 1, 2, 3');
}

const css = document.createElement('style');
css.textContent = `.pl-row{display:grid;grid-template-columns:auto 64px 150px 1fr auto 74px 28px;gap:8px;align-items:center;margin:6px 0}
.pl-row .pl-first{text-align:center;color:var(--muted)}.pl-row label{color:var(--ink-2);white-space:nowrap}
.pl-summary{margin:12px 0 4px;padding-left:18px;color:var(--ink-2)}
.statusbar .pageinput{min-width:46px;width:auto;max-width:90px;field-sizing:content;padding:0 4px}`;
document.head.appendChild(css);

window.__folioLabelOf = labelOf;
window.__folioLabelFind = findLabel;
window.__folioLabelsEdit = editLabels;
window.__folioLabelsWrite = writeLabels;
window.__folioLabelsTest = { roman, unroman, letters, num, labelFor, parseLabels, labelsOf, writeLabels };
