// Folio 1.7.4: booklet printing.
//
// Makes a copy of the document laid out as a booklet: two pages side by side on each side of a
// sheet, in the order that, printed on both sides and folded in the middle, gives the pages in
// order (saddle-stitched, like a magazine or an order of service). For thicker booklets the
// pages can be split into sections of a few sheets each, folded separately and then stacked.
//
// Blank pages are added to make each section a multiple of four pages. Right-to-left binding
// (for Hebrew or Arabic books) puts page 1 on the right of the fold's other side. The copy is a
// normal PDF: print it double-sided, flipping on the short edge, then fold.
//
// Comments and form fields are not carried over (they belong to the original pages); text,
// pictures and drawings are, unchanged and still sharp (each page is placed as it is, scaled
// only if the sheet size asks for it).

import { Pdf, Update, Stream, Ref, Name, N, latin1, deflate } from './pdflite.js';

const X = () => window.__folioX;
const R_ = () => window.__folioR;
const h = (t, p, ...c) => R_().createElement(t, p, ...c);
const MM = 72 / 25.4;
const f = (n) => (Math.round(n * 10000) / 10000).toString();

/** the order of pages on the sheets: [{ front: [left, right], back: [left, right] }] of page
 * numbers from 0, or null for a blank. count = pages; perSection = sheets per section (0 = one
 * booklet); rtl = right-to-left binding; keepBack = keep the last page as the back cover */
export function imposition(count, { perSection = 0, rtl = false, keepBack = false } = {}) {
  let pages = [...Array(count).keys()];
  const total = Math.ceil(count / 4) * 4;
  // blanks go before the back cover if it's kept, else at the end
  if (total > count) {
    const blanks = Array(total - count).fill(null);
    pages = keepBack && count > 1 ? [...pages.slice(0, -1), ...blanks, pages[count - 1]] : [...pages, ...blanks];
  }
  const sheets = [];
  const per = perSection > 0 ? perSection * 4 : pages.length;
  for (let s0 = 0; s0 < pages.length; s0 += per) {
    let sec = pages.slice(s0, s0 + per);
    if (sec.length % 4) sec = [...sec, ...Array(4 - (sec.length % 4)).fill(null)];
    const n = sec.length;
    for (let i = 0; i < n / 4; i++) {
      let front = [sec[n - 1 - 2 * i], sec[2 * i]];
      let back = [sec[2 * i + 1], sec[n - 2 - 2 * i]];
      if (rtl) (front = [front[1], front[0]]), (back = [back[1], back[0]]);
      sheets.push({ front, back, section: Math.floor(s0 / per), inSection: i, sheetsInSection: n / 4 });
    }
  }
  return sheets;
}

async function box(pdf, v) {
  const a = await pdf.resolve(v);
  if (!Array.isArray(a) || a.length !== 4) return null;
  const n = [];
  for (const x of a) n.push(Number(await pdf.resolve(x)) || 0);
  return [Math.min(n[0], n[2]), Math.min(n[1], n[3]), Math.max(n[0], n[2]), Math.max(n[1], n[3])];
}

/** the page's visible area, rotation and size as shown */
async function pageGeom(pdf, p) {
  const media = (await box(pdf, p.inh.MediaBox)) ?? [0, 0, 612, 792];
  let c = (await box(pdf, p.inh.CropBox)) ?? media;
  c = [Math.max(c[0], media[0]), Math.max(c[1], media[1]), Math.min(c[2], media[2]), Math.min(c[3], media[3])];
  if (c[2] <= c[0] || c[3] <= c[1]) c = media;
  const rot = ((Number(await pdf.resolve(p.inh.Rotate)) || 0) % 360 + 360) % 360;
  const w = c[2] - c[0], hh = c[3] - c[1];
  return { crop: c, rot, w: rot % 180 ? hh : w, h: rot % 180 ? w : hh };
}

/** maps the crop box, rotated as the page is shown, onto [0, w] × [0, h] */
function showMatrix(g) {
  const [x0, y0, x1, y1] = g.crop;
  switch (g.rot) {
    case 90:
      return [0, -1, 1, 0, -y0, x1];
    case 180:
      return [-1, 0, 0, -1, x1, y1];
    case 270:
      return [0, 1, -1, 0, y1, -x0];
    default:
      return [1, 0, 0, 1, -x0, -y0];
  }
}
const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];

/** a page as a form (a reusable drawing) */
async function pageForm(pdf, up, p, g) {
  const contents = await pdf.resolve(p.dict.get('Contents'));
  const list = contents == null ? [] : Array.isArray(contents) ? contents : [p.dict.get('Contents')];
  const d = new Map([
    ['Type', N('XObject')],
    ['Subtype', N('Form')],
    ['BBox', g.crop],
  ]);
  const res = p.inh.Resources;
  d.set('Resources', res ?? new Map());
  const grp = p.dict.get('Group');
  if (grp) d.set('Group', grp);
  let raw;
  const streams = [];
  for (const c of list) {
    const s = await pdf.resolve(c);
    if (s instanceof Stream) streams.push(s);
  }
  if (streams.length === 1) {
    // the page's own stream, still compressed as it is
    const s = streams[0];
    for (const k of ['Filter', 'DecodeParms']) if (s.dict.has(k)) d.set(k, await pdf.resolve(s.dict.get(k)));
    raw = s.raw;
  } else {
    const parts = [];
    for (const s of streams) parts.push(await pdf.streamBytes(s), latin1('\n'));
    const all = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
    let at = 0;
    for (const x of parts) (all.set(x, at), (at += x.length));
    raw = await deflate(all);
    d.set('Filter', N('FlateDecode'));
  }
  return up.add(new Stream(d, raw));
}

const SHEETS = {
  double: null,
  a4: [210, 297],
  a3: [297, 420],
  letter: [215.9, 279.4],
  tabloid: [279.4, 431.8],
};

/**
 * opts: { sheet: 'double' | 'a4' | 'a3' | 'letter' | 'tabloid', perSection, rtl, keepBack, creep (mm per sheet), marks }
 * returns { bytes, sheets, blanks, size: [w, h] mm, scaled }
 */
export async function makeBooklet(bytes, opts = {}) {
  const pdf = await Pdf.open(bytes);
  const pages = await pdf.pages();
  if (!pages.length) throw new Error('The document has no pages.');
  const up = new Update(pdf);
  const geoms = [];
  for (const p of pages) geoms.push(await pageGeom(pdf, p));
  // the largest page sets the size of each half of the sheet
  const pw = Math.max(...geoms.map((g) => g.w)), ph = Math.max(...geoms.map((g) => g.h));
  let sw = pw * 2, sh = ph, scale = 1;
  const named = SHEETS[opts.sheet];
  if (named) {
    [sw, sh] = [Math.max(...named) * MM, Math.min(...named) * MM]; // landscape
    scale = Math.min(sw / 2 / pw, sh / ph);
  }
  const order = imposition(pages.length, opts);
  const forms = new Map();
  const formOf = async (i) => {
    if (!forms.has(i)) forms.set(i, await pageForm(pdf, up, pages[i], geoms[i]));
    return forms.get(i);
  };
  const creep = Math.max(0, opts.creep ?? 0) * MM;
  const kids = [];
  const pagesRef = up.add(null); // filled in below
  for (const sh0 of order) {
    for (const side of [sh0.front, sh0.back]) {
      // creep: folded, the inner sheets of a section stick out further at the outer edge, so
      // their pages are moved towards the fold by the creep for each sheet nearer the middle
      // (the inner margin loses that much; the page stays clipped to its own half)
      const shift = creep * sh0.inSection;
      let content = '';
      const xo = new Map();
      side.forEach((pi, k) => {
        if (pi == null) return;
        const g = geoms[pi];
        const w = g.w * scale, hh = g.h * scale;
        // each page touches the fold in the middle and is centred top to bottom
        const fold = sw / 2;
        const x = k === 0 ? fold - w : fold;
        const y = (sh - hh) / 2;
        const dx = k === 0 ? x + shift : x - shift;
        const m = mul(mul(showMatrix(g), [scale, 0, 0, scale, 0, 0]), [1, 0, 0, 1, dx, y]);
        const name = `P${k}`;
        xo.set(name, pi);
        content += `q ${f(x)} ${f(y)} ${f(w)} ${f(hh)} re W n ${m.map(f).join(' ')} cm /${name} Do Q\n`;
      });
      if (opts.marks) content += `q 0.3 w 0.5 G [3 3] 0 d ${f(sw / 2)} 0 m ${f(sw / 2)} ${f(Math.min(12, (sh - ph * scale) / 2 + 6))} l S ${f(sw / 2)} ${f(sh)} m ${f(sw / 2)} ${f(sh - Math.min(12, (sh - ph * scale) / 2 + 6))} l S Q\n`;
      const xobj = new Map();
      for (const [name, pi] of xo) xobj.set(name, await formOf(pi));
      const cs = up.add(new Stream(new Map([['Filter', N('FlateDecode')]]), await deflate(latin1(content))));
      kids.push(
        up.add(
          new Map([
            ['Type', N('Page')],
            ['Parent', pagesRef],
            ['MediaBox', [0, 0, Math.round(sw * 100) / 100, Math.round(sh * 100) / 100]],
            ['Resources', new Map([['XObject', xobj]])],
            ['Contents', cs],
          ]),
        ),
      );
    }
  }
  up.set(pagesRef, new Map([['Type', N('Pages')], ['Kids', kids], ['Count', kids.length]]));
  const rootRef = pdf.trailer.get('Root');
  const root = new Map(await pdf.resolve(rootRef));
  root.set('Pages', pagesRef);
  // things that point at the old pages
  for (const k of ['Outlines', 'StructTreeRoot', 'MarkInfo', 'OpenAction', 'PageLabels', 'Threads', 'AcroForm', 'PageMode', 'Dests'])
    root.delete(k);
  if (rootRef instanceof Ref) up.set(rootRef, root);
  else throw new Error('This PDF’s catalogue can’t be updated.');
  const blanks = order.reduce((n, s) => n + [...s.front, ...s.back].filter((x) => x == null).length, 0);
  return { bytes: up.build(), sheets: order.length, blanks, size: [sw / MM, sh / MM], scaled: scale, pages: pages.length };
}

// ---- the dialog -------------------------------------------------------------------------------

const KEY = 'folio.booklet';
const DEF = { sheet: 'double', perSection: 0, rtl: false, keepBack: false, creep: 0, marks: false };
const load = () => {
  try {
    return { ...DEF, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { ...DEF };
  }
};

function Diagram({ count, o }) {
  const sheets = imposition(count, o).slice(0, 2);
  const cell = (p) => h('span', { style: { display: 'inline-block', width: 34, height: 46, lineHeight: '46px', textAlign: 'center', border: '1px solid var(--rule-2)', background: p == null ? 'repeating-linear-gradient(45deg,#f4f4f4 0 4px,#fff 4px 8px)' : '#fff', fontSize: 12 } }, p == null ? '' : String(p + 1));
  const side = (s, l) => h('div', { style: { display: 'flex', alignItems: 'center', gap: 6 } }, h('span', { style: { width: 86, fontSize: 12, color: 'var(--muted)' } }, l), h('span', { style: { display: 'inline-flex', borderRight: 0 } }, cell(s[0]), h('span', { style: { width: 1, background: '#999' } }), cell(s[1])));
  return h(
    'div',
    { style: { display: 'flex', flexDirection: 'column', gap: 6, margin: '8px 0' }, 'data-testid': 'bk-diagram' },
    ...sheets.flatMap((s, i) => [side(s.front, `Sheet ${i + 1} front`), side(s.back, `Sheet ${i + 1} back`)]),
  );
}

function Dialog({ doc, count, sizeMm, done }) {
  const React = R_();
  const [o, setO] = React.useState(load);
  const set = (p) => setO((v) => ({ ...v, ...p }));
  const total = Math.ceil(count / 4) * 4;
  const sheets = imposition(count, o).length;
  const blank = sheets * 4 - count;
  return h(
    X().V,
    {
      title: 'Make a booklet',
      sub: `${doc.name}: a copy laid out two pages to a side, to print on both sides and fold in the middle.`,
      testid: 'bk-dialog',
      wide: true,
      onCancel: () => done(),
      footer: h(R_().Fragment, null, h('button', { className: 'btn', onClick: () => done() }, 'Cancel'), h('button', { className: 'btn primary', onClick: () => done(o), 'data-testid': 'bk-save' }, 'Save the booklet…')),
    },
    h(
      'div',
      { className: 'form-row' },
      h('label', { htmlFor: 'bk-sheet' }, 'Sheet size'),
      h(
        'select',
        { id: 'bk-sheet', value: o.sheet, onChange: (e) => set({ sheet: e.target.value }), 'data-testid': 'bk-sheet' },
        h('option', { value: 'double' }, `Twice the page, pages at their own size (${sizeMm})`),
        h('option', { value: 'a4' }, 'A4, pages made smaller or larger to fit'),
        h('option', { value: 'a3' }, 'A3, pages made smaller or larger to fit'),
        h('option', { value: 'letter' }, 'US Letter, pages made smaller or larger to fit'),
        h('option', { value: 'tabloid' }, 'Tabloid (11 × 17 in), pages made smaller or larger to fit'),
      ),
    ),
    h(
      'div',
      { className: 'form-row' },
      h('label', { htmlFor: 'bk-sec' }, 'Folding'),
      h(
        'select',
        { id: 'bk-sec', value: String(o.perSection), onChange: (e) => set({ perSection: Number(e.target.value) }), 'data-testid': 'bk-sec' },
        h('option', { value: '0' }, 'One booklet: all sheets folded together'),
        ...[1, 2, 3, 4, 5, 6, 8, 10].map((n) => h('option', { key: n, value: String(n) }, `Sections of ${n} ${n === 1 ? 'sheet' : 'sheets'} (${n * 4} pages), folded separately and stacked`)),
      ),
    ),
    h(
      'div',
      { className: 'form-row' },
      h('label', { htmlFor: 'bk-rtl' }, 'Binding'),
      h(
        'select',
        { id: 'bk-rtl', value: o.rtl ? 'rtl' : 'ltr', onChange: (e) => set({ rtl: e.target.value === 'rtl' }), 'data-testid': 'bk-rtl' },
        h('option', { value: 'ltr' }, 'Left: opens like an English book'),
        h('option', { value: 'rtl' }, 'Right: opens like a Hebrew or Arabic book'),
      ),
    ),
    h(
      'div',
      { className: 'check-row' },
      h('input', { type: 'checkbox', id: 'bk-back', checked: o.keepBack, onChange: (e) => set({ keepBack: e.target.checked }), 'data-testid': 'bk-back' }),
      h('label', { htmlFor: 'bk-back' }, 'Keep the last page as the back cover (blank pages go before it)'),
    ),
    h(
      'div',
      { className: 'check-row' },
      h('input', { type: 'checkbox', id: 'bk-marks', checked: o.marks, onChange: (e) => set({ marks: e.target.checked }), 'data-testid': 'bk-marks' }),
      h('label', { htmlFor: 'bk-marks' }, 'Short fold marks at the top and bottom of the middle'),
    ),
    h(
      'div',
      { className: 'form-row' },
      h('label', { htmlFor: 'bk-creep' }, 'Creep'),
      h(
        'div',
        null,
        h('input', { id: 'bk-creep', type: 'number', min: 0, max: 2, step: 0.05, value: o.creep, style: { width: 80 }, onChange: (e) => set({ creep: Math.max(0, Number(e.target.value) || 0) }), 'data-testid': 'bk-creep' }),
        ' mm for each sheet (for thick booklets: moves the inner pages towards the fold; usually 0, or about the paper’s thickness)',
      ),
    ),
    h(Diagram, { count, o }),
    h(
      'p',
      { 'data-testid': 'bk-summary' },
      `${count} ${count === 1 ? 'page' : 'pages'} on ${sheets} ${sheets === 1 ? 'sheet' : 'sheets'}`,
      blank ? `, with ${blank} blank ${blank === 1 ? 'page' : 'pages'} added` : '',
      '. Print it on both sides of the paper, choosing “flip on short edge”, then fold.',
      total !== count && !o.keepBack ? ' The blank pages are at the end.' : '',
    ),
    h('p', { style: { color: 'var(--muted)' } }, 'Comments and form fields are not carried over to the booklet. To keep them, first use Save a copy with PDF settings and tick “Print comments into the pages”.'),
  );
}

async function run(doc) {
  const x = X();
  const host = x.G();
  doc = doc ?? window.__folioApp.active();
  if (!doc) return;
  const n = doc.state.pages.length;
  const p0 = doc.state.pages[0];
  const g = p0 ? doc.geom(p0) : null;
  const sizeMm = g ? `${Math.round((g.width * 2) / MM)} × ${Math.round(g.height / MM)} mm` : '';
  const o = await x.B((done) => h(Dialog, { doc, count: n, sizeMm, done }));
  if (!o) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(o));
  } catch {
    /* not kept */
  }
  let out = await host.saveFileDialog({ title: 'Save the booklet', defaultName: doc.suggestedName(' (booklet)'), defaultDir: doc.suggestedDir(), filters: [{ name: 'PDF documents', pattern: '*.pdf' }] });
  if (!out) return;
  if (!/\.pdf$/i.test(out)) out += '.pdf';
  try {
    const res = await x.pt('Making the booklet', async () => {
      const b = (await doc.build({ keepEncryption: false })).bytes;
      return makeBooklet(b, o);
    });
    await host.writeFile(out, res.bytes);
    x.U(`Saved ${x.W(out)}: ${res.sheets} ${res.sheets === 1 ? 'sheet' : 'sheets'} (${Math.round(res.size[0])} × ${Math.round(res.size[1])} mm). Print both sides, flip on short edge.`, {
      action: { label: 'Open it', run: () => void window.__folioApp.commands.openPaths([out]) },
    });
    return out;
  } catch (e) {
    await x.H('The booklet couldn’t be made', e?.message || String(e));
  }
}

window.__folioBooklet = run;
window.__folioBookletTest = { imposition, makeBooklet };
