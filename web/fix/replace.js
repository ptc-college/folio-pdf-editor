// Folio 1.7.3: find and replace, checking each change.
//
// Finds a word or phrase in the document's text, lists every place it occurs with the words
// around it, and shows a picture of the paragraph before and after the change. Each place has
// a tick box, so you choose which ones to change; then "Replace ticked" makes all the chosen
// changes at once (one Undo takes them all back).
//
// It works on the same text blocks as Edit mode: a changed paragraph is set again by Folio in
// the paragraph's own fonts, so line endings in that paragraph can move. Places Folio can't
// change (for example text in a font it can't reuse) are listed but can't be ticked.

const X = () => window.__folioX;
const R_ = () => window.__folioR;
const h = (t, p, ...c) => R_().createElement(t, p, ...c);

// ---- searching -------------------------------------------------------------------------------

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** the search as a regular expression (null if there is nothing to find) */
export function pattern(find, { matchCase = false, wholeWords = false, quotes = true } = {}) {
  if (!find) return null;
  let src = '';
  for (const ch of find) {
    if (quotes && /['‘’]/.test(ch)) src += "['‘’]";
    else if (quotes && /["“”]/.test(ch)) src += '["“”]';
    else if (/\s/.test(ch)) src += '\\s+';
    else src += escRe(ch);
  }
  src = src.replace(/(\\s\+)+/g, '\\s+');
  if (wholeWords) src = `(?<![\\p{L}\\p{N}_])(?:${src})(?![\\p{L}\\p{N}_])`;
  return new RegExp(src, matchCase ? 'gu' : 'giu');
}

/** the page's text blocks as they are now (with Edit mode changes): like the editor's own list */
export function entities(page, blocks) {
  const edits = new Map((page.textEdits ?? []).map((e) => [e.id, e]));
  const out = [];
  for (const b of blocks ?? []) {
    const e = edits.get(b.id);
    edits.delete(b.id);
    if (e?.kind === 'delete') continue;
    let frame = b.frame;
    if (e?.kind === 'move') frame = frame && { ...frame, x: frame.x + (e.dx ?? 0), y: frame.y + (e.dy ?? 0) };
    if (e?.kind === 'replace') frame = e.frame ?? frame;
    out.push({
      id: b.id,
      runs: e?.kind === 'replace' ? e.runs ?? [] : b.runs ?? [],
      frame,
      remove: e?.remove ?? b.objects ?? [],
      quad: e?.kind === 'replace' && e.quad ? e.quad : e?.kind === 'move' ? shiftQuad(b.quad, e.dx ?? 0, e.dy ?? 0) : b.quad,
      editable: !!b.editable && !!frame,
      edit: e,
    });
  }
  for (const e of edits.values())
    if (e.kind === 'replace' && e.quad && e.frame) out.push({ id: e.id, runs: e.runs ?? [], frame: e.frame, remove: e.remove ?? [], quad: e.quad, editable: true, edit: e });
  return out;
}
const shiftQuad = (q, dx, dy) => (q ? q.map((v, i) => v + (i % 2 ? dy : dx)) : q);
export const quadBox = (q) => [Math.min(q[0], q[2], q[4], q[6]), Math.min(q[1], q[3], q[5], q[7]), Math.max(q[0], q[2], q[4], q[6]), Math.max(q[1], q[3], q[5], q[7])];

const flat = (runs) => runs.map((r) => r.text).join('');

/** every match in one block: { start, end, found, before, after } */
export function matchesIn(text, re) {
  const out = [];
  if (!re) return out;
  re.lastIndex = 0;
  let m;
  while ((m = re.exec(text))) {
    if (!m[0].length) {
      re.lastIndex++;
      continue;
    }
    const s = m.index, e = s + m[0].length;
    let before = text.slice(Math.max(0, s - 50), s), after = text.slice(e, e + 50);
    if (s > 50) before = '…' + before.replace(/^\S*\s/, '');
    if (e + 50 < text.length) after = after.replace(/\s\S*$/, '') + '…';
    out.push({ start: s, end: e, found: m[0], before: before.replace(/\s+/g, ' '), after: after.replace(/\s+/g, ' ') });
  }
  return out;
}

const sameStyle = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** runs with text[start, end) replaced by `text`, which takes the style of the first replaced letter */
export function replaceInRuns(runs, start, end, text) {
  let at = 0, style = runs[0]?.style;
  for (const r of runs) {
    if (start >= at && start < at + r.text.length) {
      style = r.style;
      break;
    }
    at += r.text.length;
    style = r.style;
  }
  const out = [];
  at = 0;
  let put = false;
  const push = (t, st) => {
    if (!t) return;
    const last = out[out.length - 1];
    if (last && sameStyle(last.style, st)) last.text += t;
    else out.push({ text: t, style: st });
  };
  for (const r of runs) {
    const a = at, b = at + r.text.length;
    at = b;
    push(r.text.slice(0, Math.max(0, Math.min(r.text.length, start - a))), r.style);
    if (!put && start <= b && start >= a) {
      push(text, style);
      put = true;
    }
    push(r.text.slice(Math.max(0, Math.min(r.text.length, end - a))), r.style);
  }
  if (!put) push(text, style);
  return out;
}

/** all places in the document: [{ key, page, uid, ent, start, end, found, before, after }] */
export async function search(doc, re, limit = 1000, prog) {
  const eng = await X().J();
  const out = [];
  const pages = doc.state.pages;
  let more = false;
  for (let i = 0; i < pages.length; i++) {
    prog?.(i / pages.length, `Searching page ${i + 1} of ${pages.length}`);
    const p = pages[i];
    const blocks = await eng.textBlocks(p.src, p.index).catch(() => []);
    for (const ent of entities(p, blocks)) {
      const text = flat(ent.runs);
      for (const m of matchesIn(text, re)) {
        if (out.length >= limit) {
          more = true;
          break;
        }
        out.push({ key: `${p.uid}:${ent.id}:${m.start}`, page: i, uid: p.uid, ent, ...m });
      }
    }
  }
  return { list: out, more };
}

/** the replacement written with the capitals of what it replaces: BUILD → CONSTRUCT, Build → Construct */
export function likeCase(found, repl) {
  const letters = found.replace(/[^\p{L}]/gu, '');
  if (!letters || !repl) return repl;
  if (letters.length > 1 && letters === letters.toUpperCase() && letters !== letters.toLowerCase()) return repl.toUpperCase();
  const f = [...letters][0];
  if (f !== f.toLowerCase() && f === f.toUpperCase()) return repl.charAt(0).toUpperCase() + repl.slice(1);
  return repl;
}

/** the new runs of every changed block, from the chosen places (later places first, so the
 * earlier positions stay right) */
export function plan(chosen, replacement, keepCase = false) {
  const by = new Map();
  for (const m of chosen) {
    const k = `${m.uid}:${m.ent.id}`;
    if (!by.has(k)) by.set(k, { uid: m.uid, page: m.page, ent: m.ent, places: [] });
    by.get(k).places.push(m);
  }
  const out = [];
  for (const g of by.values()) {
    let runs = g.ent.runs;
    for (const m of [...g.places].sort((a, b) => b.start - a.start)) runs = replaceInRuns(runs, m.start, m.end, keepCase ? likeCase(m.found, replacement) : replacement);
    out.push({ ...g, edit: { id: g.ent.id, kind: 'replace', remove: g.ent.remove, runs, frame: g.ent.frame } });
  }
  return out;
}

// ---- pictures of a paragraph before and after ---------------------------------------------------

let keyN = 0;
const rotOf = (doc, p) => {
  const own = doc.source?.(p.src)?.pages?.[p.index]?.rotate ?? 0;
  return (((p.rotate - own) / 90) % 4 + 4) % 4;
};

/** a picture of the area `box` (PDF space) of page p, drawn with `edits`; returns a data URL */
export async function picture(doc, p, box, edits, scale = 2) {
  const eng = await X().J();
  const g = doc.geom(p);
  const r = g.rectToDisplay(box);
  const pad = 4;
  const W = Math.round(g.width * scale), H = Math.round(g.height * scale);
  const x = Math.max(0, Math.floor((r[0] - pad) * scale)), y = Math.max(0, Math.floor((r[1] - pad) * scale));
  const w = Math.min(W - x, Math.ceil((r[2] - r[0] + 2 * pad) * scale)), hh = Math.min(H - y, Math.ceil((r[3] - r[1] + 2 * pad) * scale));
  if (w < 2 || hh < 2) return null;
  const px = await eng.renderPixels(p.src, p.index, { width: W, height: H, rotate: rotOf(doc, p), tile: { x, y, w, h: hh }, noAnnots: true, editKey: edits?.length ? `fr${++keyN}` : '', edits: edits?.length ? edits : undefined }, 2);
  const c = document.createElement('canvas');
  c.width = px.width;
  c.height = px.height;
  c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.data), px.width, px.height), 0, 0);
  return c.toDataURL('image/png');
}

const union = (a, b) => (a && b ? [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])] : a || b);

/** before and after pictures for one changed block (edit from plan()) */
export async function preview(doc, item) {
  const x = X();
  const eng = await x.J();
  const p = doc.state.pages.find((q) => q.uid === item.uid);
  if (!p) return null;
  await x._r(item.edit);
  const lay = await eng.layoutEdit(p.src, p.index, item.edit);
  const before = quadBox(item.ent.quad);
  const box = union(before, lay.rect);
  const others = (p.textEdits ?? []).filter((e) => e.id !== item.edit.id);
  const [a, b] = await Promise.all([picture(doc, p, box, p.textEdits ?? []), picture(doc, p, box, [...others, { ...item.edit, quad: lay.quad }])]);
  return { before: a, after: b, missing: lay.missing };
}

// ---- making the changes -----------------------------------------------------------------------

/** applies the plan to the document as one undoable change; returns problems found */
export async function apply(doc, items, label) {
  const x = X();
  const eng = await x.J();
  const notes = [];
  const done = [];
  for (const it of items) {
    const p = doc.state.pages.find((q) => q.uid === it.uid);
    if (!p) continue;
    await x._r(it.edit);
    const lay = await eng.layoutEdit(p.src, p.index, it.edit);
    const edit = { ...it.edit, quad: lay.quad };
    if (lay.missing?.length) notes.push(`Page ${it.page + 1}: no font Folio can use draws ${lay.missing.slice(0, 8).join(' ')}, so ${lay.missing.length === 1 ? 'it' : 'they'} will be missing.`);
    // does the paragraph now run into other text?
    const blocks = await eng.textBlocks(p.src, p.index).catch(() => []);
    const rect = lay.rect;
    const hit = entities(p, blocks).some((e) => {
      if (e.id === it.edit.id || !e.quad) return false;
      const o = quadBox(e.quad);
      return Math.min(rect[2], o[2]) - Math.max(rect[0], o[0]) > 2 && Math.min(rect[3], o[3]) - Math.max(rect[1], o[1]) > 2;
    });
    if (hit) notes.push(`Page ${it.page + 1}: the changed paragraph now runs into other text. Drag the text blocks apart in Edit mode to make room.`);
    done.push({ uid: it.uid, edit });
  }
  if (!done.length) return { changed: 0, notes };
  const byPage = new Map();
  for (const d of done) byPage.set(d.uid, [...(byPage.get(d.uid) ?? []), d.edit]);
  const st = doc.state;
  const pages = st.pages.map((p) => {
    const add = byPage.get(p.uid);
    if (!add) return p;
    const ids = new Set(add.map((e) => e.id));
    const keep = (p.textEdits ?? []).filter((e) => !ids.has(e.id));
    return { ...p, textEdits: [...keep, ...add] };
  });
  doc.store.commit({ ...st, pages }, label);
  return { changed: done.length, notes };
}

// ---- the dialog -------------------------------------------------------------------------------

const KEY = 'folio.replace';
const load = () => {
  try {
    return { find: '', repl: '', matchCase: false, wholeWords: false, quotes: true, keepCase: true, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { find: '', repl: '', matchCase: false, wholeWords: false, quotes: true, keepCase: true };
  }
};

function Pic({ src, label }) {
  return h(
    'figure',
    { style: { margin: '0 0 10px' } },
    h('figcaption', { style: { fontSize: 12, color: 'var(--muted)', marginBottom: 3 } }, label),
    src
      ? h('img', { src, alt: label, style: { maxWidth: '100%', border: '1px solid var(--rule-2)', background: '#fff', display: 'block' }, 'data-testid': `fr-pic-${label.toLowerCase()}` })
      : h('div', { style: { color: 'var(--faint)', fontSize: 12 } }, 'Drawing…'),
  );
}

function Dialog({ doc, initial, done }) {
  const React = R_();
  const [o, setO] = React.useState(() => ({ ...load(), ...(initial ? { find: initial } : {}) }));
  const [res, setRes] = React.useState(null); // { list, more }
  const [busy, setBusy] = React.useState(false);
  const [ticked, setTicked] = React.useState(new Set());
  const [sel, setSel] = React.useState(null);
  const [pics, setPics] = React.useState(null);
  const set = (p) => setO((v) => ({ ...v, ...p }));
  const re = React.useMemo(() => {
    try {
      return pattern(o.find, o);
    } catch {
      return null;
    }
  }, [o.find, o.matchCase, o.wholeWords, o.quotes]);
  React.useEffect(() => {
    if (!re) {
      setRes(null);
      return;
    }
    let live = true;
    setBusy(true);
    const t = setTimeout(async () => {
      try {
        const r = await search(doc, re);
        if (!live) return;
        setRes(r);
        setTicked(new Set(r.list.filter((m) => m.ent.editable).map((m) => m.key)));
        setSel(r.list[0]?.key ?? null);
      } finally {
        live && setBusy(false);
      }
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [re]);
  const list = res?.list ?? [];
  const cur = list.find((m) => m.key === sel) ?? null;
  // the picture shows the whole paragraph with every ticked change in it (and this one)
  React.useEffect(() => {
    if (!cur) {
      setPics(null);
      return;
    }
    let live = true;
    setPics(null);
    const t = setTimeout(async () => {
      const here = list.filter((m) => m.uid === cur.uid && m.ent.id === cur.ent.id && (ticked.has(m.key) || m.key === cur.key));
      const [item] = plan(here, o.repl, o.keepCase);
      try {
        const p = cur.ent.editable ? await preview(doc, item) : null;
        live && setPics(p ?? { before: null, after: null, locked: true });
      } catch (e) {
        live && setPics({ error: e?.message || String(e) });
      }
    }, 200);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [cur?.key, o.repl, o.keepCase, cur && [...ticked].filter((k) => k.startsWith(`${cur.uid}:${cur.ent.id}:`)).join()]);
  const n = list.filter((m) => ticked.has(m.key)).length;
  const toggle = (k) => setTicked((s) => {
    const t = new Set(s);
    t.has(k) ? t.delete(k) : t.add(k);
    return t;
  });
  const row = (m) =>
    h(
      'div',
      {
        key: m.key,
        className: `fr-row${m.key === sel ? ' sel' : ''}`,
        onClick: () => setSel(m.key),
        'data-testid': 'fr-row',
        style: { display: 'flex', gap: 8, alignItems: 'flex-start', padding: '6px 8px', borderBottom: '1px solid var(--rule-2)', cursor: 'pointer', background: m.key === sel ? 'var(--sel, rgba(0,120,212,.08))' : undefined },
      },
      h('input', { type: 'checkbox', checked: ticked.has(m.key), disabled: !m.ent.editable, onClick: (e) => e.stopPropagation(), onChange: () => toggle(m.key), 'aria-label': `Change this one (page ${m.page + 1})` }),
      h(
        'div',
        { style: { flex: 1, minWidth: 0 } },
        h('div', { style: { fontSize: 12, color: 'var(--muted)' } }, `Page ${m.page + 1}`, !m.ent.editable && ' · Folio can’t change the text here'),
        h(
          'div',
          { style: { lineHeight: 1.4 } },
          m.before,
          h('del', { style: { color: 'var(--danger, #b00)' } }, m.found),
          ticked.has(m.key) && o.repl ? h('ins', { style: { color: 'var(--ok, #070)', textDecoration: 'underline' } }, o.keepCase ? likeCase(m.found, o.repl) : o.repl) : null,
          m.after,
        ),
      ),
    );
  return h(
    X().V,
    {
      title: 'Find and replace',
      sub: `${doc.name}: tick the places to change, check each one in the pictures, then replace.`,
      testid: 'fr-dialog',
      wide: true,
      onCancel: () => done(),
      footer: h(
        R_().Fragment,
        null,
        h('span', { style: { marginRight: 'auto', color: 'var(--muted)' }, 'data-testid': 'fr-count' }, busy ? 'Searching…' : !re ? '' : list.length ? `${list.length}${res?.more ? '+' : ''} found, ${n} ticked` : 'Not found'),
        h('button', { className: 'btn', onClick: () => done() }, 'Cancel'),
        h('button', { className: 'btn primary', disabled: !n || busy, onClick: () => done({ ...o, chosen: list.filter((m) => ticked.has(m.key)) }), 'data-testid': 'fr-go' }, n ? `Replace ticked (${n})` : 'Replace'),
      ),
    },
    h(
      'div',
      { className: 'form-row' },
      h('label', { htmlFor: 'fr-find' }, 'Find'),
      h('input', { id: 'fr-find', type: 'text', value: o.find, autoFocus: true, onChange: (e) => set({ find: e.target.value }), 'data-testid': 'fr-find', style: { width: '100%' } }),
    ),
    h(
      'div',
      { className: 'form-row' },
      h('label', { htmlFor: 'fr-repl' }, 'Replace with'),
      h('input', { id: 'fr-repl', type: 'text', value: o.repl, onChange: (e) => set({ repl: e.target.value }), 'data-testid': 'fr-repl', style: { width: '100%' } }),
    ),
    h(
      'div',
      { className: 'check-row', style: { gap: 18, flexWrap: 'wrap' } },
      ...[
        ['matchCase', 'Match capitals'],
        ['wholeWords', 'Whole words only'],
        ['quotes', 'Curly and straight quotes alike'],
        ['keepCase', 'Keep capitals as found (Build → Construct)'],
      ].map(([k, l]) =>
        h('label', { key: k, style: { display: 'inline-flex', gap: 6, alignItems: 'center' } }, h('input', { type: 'checkbox', checked: o[k], onChange: (e) => set({ [k]: e.target.checked }), 'data-testid': `fr-${k}` }), l),
      ),
    ),
    list.length > 0 &&
      h(
        'div',
        { style: { display: 'flex', gap: 14, marginTop: 10, minHeight: 260 } },
        h(
          'div',
          { style: { flex: '1 1 50%', minWidth: 0 } },
          h(
            'div',
            { style: { display: 'flex', gap: 10, fontSize: 12, marginBottom: 4 } },
            h('button', { className: 'btn link', onClick: () => setTicked(new Set(list.filter((m) => m.ent.editable).map((m) => m.key))) }, 'Tick all'),
            h('button', { className: 'btn link', onClick: () => setTicked(new Set()) }, 'Untick all'),
          ),
          h('div', { style: { maxHeight: '46vh', overflow: 'auto', border: '1px solid var(--rule-2)', borderRadius: 4 }, 'data-testid': 'fr-list' }, list.map(row)),
        ),
        h(
          'div',
          { style: { flex: '1 1 50%', minWidth: 0, maxHeight: '50vh', overflow: 'auto' }, 'data-testid': 'fr-preview' },
          !cur
            ? null
            : pics?.error
              ? h('p', { className: 'hint' }, `The pictures couldn’t be drawn: ${pics.error}`)
              : pics?.locked
                ? h('p', { className: 'hint' }, 'Folio can’t change the text here: it can’t reuse this text’s font, or the text isn’t in a form Folio can set again. Change it in the program that made the PDF.')
                : h(
                    R_().Fragment,
                    null,
                    h(Pic, { src: pics?.before, label: 'Before' }),
                    h(Pic, { src: pics?.after, label: 'After' }),
                    pics?.missing?.length ? h('p', { className: 'hint', style: { color: 'var(--danger)' } }, `No font Folio can use draws ${pics.missing.join(' ')}.`) : null,
                    h('p', { className: 'hint' }, 'The paragraph is set again by Folio, so its line endings can move. All ticked changes in this paragraph are shown.'),
                  ),
        ),
      ),
  );
}

async function findReplace(doc, initial) {
  const x = X();
  doc = doc ?? window.__folioApp.active();
  if (!doc) return;
  if (doc.v?.textEditing) {
    x.U('Finish editing the text first (click outside the text box).');
    return;
  }
  if (x.Vt && !(await x.Vt(doc, 'modify'))) return;
  const o = await x.B((done) => h(Dialog, { doc, initial: typeof initial === 'string' ? initial : '', done }));
  if (!o) return;
  try {
    localStorage.setItem(KEY, JSON.stringify({ find: o.find, repl: o.repl, matchCase: o.matchCase, wholeWords: o.wholeWords, quotes: o.quotes, keepCase: o.keepCase }));
  } catch {
    /* not kept */
  }
  try {
    const items = plan(o.chosen, o.repl, o.keepCase);
    const r = await x.pt(`Replacing “${o.find}”`, () => apply(doc, items, `Replace “${o.find.slice(0, 30)}”`));
    const n = o.chosen.length;
    x.U(`Replaced ${n} ${n === 1 ? 'place' : 'places'} in ${r.changed} ${r.changed === 1 ? 'paragraph' : 'paragraphs'}. Undo (Ctrl+Z) takes ${n === 1 ? 'it' : 'them all'} back.`);
    if (r.notes.length) await x.H('Replaced, with some things to check', h('ul', null, ...[...new Set(r.notes)].map((t, i) => h('li', { key: i }, t))));
  } catch (e) {
    await x.H('The text couldn’t be replaced', e?.message || String(e));
  }
}

window.__folioFindReplace = findReplace;
window.__folioReplaceTest = { likeCase, pattern, entities, matchesIn, replaceInRuns, plan, search, apply, preview };
window.addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || e.key.toLowerCase() !== 'h') return;
  const t = e.target;
  if (t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) && !t.closest?.('.search')) return;
  if (document.querySelector('[role=dialog]')) return;
  const d = window.__folioApp?.active();
  if (!d) return;
  e.preventDefault();
  void findReplace(d, d.v?.search?.query || '');
});
