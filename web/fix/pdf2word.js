// Folio 1.7.8: save a PDF as a Word document (useful when an author's original is lost).
//
// The PDF engine already finds the paragraphs on each page for text editing (textBlocks: runs of
// text with their font, size, bold, italic and colour, and how the paragraph is aligned). This
// turns them back into flowing Word text:
//   - running headers, footers and page numbers (text that repeats at the top or bottom of the
//     pages) are left out;
//   - footnotes (smaller text below the body at the foot of a page, starting with its number) become
//     real Word footnotes, linked from the small raised numbers in the text, and footnotes that run
//     on to the next page are joined up;
//   - paragraphs broken by a page end are joined again;
//   - headings come from the bookmarks where there are any (Heading 1, 2, 3 by their level), else
//     from short lines in larger type;
//   - pictures are copied in at their place in the text, at the size they appear;
//   - the page size and margins follow the PDF's first page.
// Tables, columns and text boxes come out as ordinary paragraphs, and a scan has no text to copy
// until text is recognised (OCR). The PDF itself is not changed.

const X = () => window.__folioX;
const R_ = () => window.__folioR;
const h = (t, p, ...c) => R_().createElement(t, p, ...c);

// ---------------------------------------------------------------------------------------- reading

const textOf = (runs) => runs.map((r) => r.text).join('');
const norm = (s) => s.toLowerCase().replace(/[\u2018\u2019\u201c\u201d'"]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const rnd = (n) => Math.round(n * 2) / 2;

/** split a block's runs into paragraphs at its line feeds */
export function paragraphsOf(runs) {
  const out = [[]];
  for (const r of runs) {
    const parts = r.text.split('\n');
    parts.forEach((t, i) => {
      if (i > 0) out.push([]);
      if (t && !(r.style?.size > 0 && r.style.size < 2)) out[out.length - 1].push({ text: t, style: r.style });
    });
  }
  return out.filter((p) => p.some((r) => r.text.trim()));
}

/** the most common value of key(run), counted by characters */
function mostCommon(runs, key) {
  const m = new Map();
  for (const r of runs) {
    const k = key(r);
    if (k == null) continue;
    m.set(k, (m.get(k) ?? 0) + r.text.replace(/\s/g, '').length);
  }
  let best = null, n = -1;
  for (const [k, v] of m) if (v > n) ((best = k), (n = v));
  return best;
}

/** pages: [{ w, h, blocks: [{ rect (display: x0, y0 top, x1, y1), align, paras }], images }] */
export function analyse(pages, outline, opts = {}) {
  const all = pages.flatMap((p) => p.blocks.flatMap((b) => b.paras.flat()));
  const body = mostCommon(all, (r) => rnd(r.style.size)) ?? 11;
  const bodyFamily = mostCommon(all.filter((r) => rnd(r.style.size) === body), (r) => r.style.family) ?? 'Times New Roman';
  const sizeOf = (runs) => mostCommon(runs, (r) => rnd(r.style.size)) ?? body;

  // running headers and footers: text in the top or bottom band that repeats on other pages
  // (numbers aside), or that is only a page number
  const key = (b) => norm(b.paras.map(textOf).join(' ')).replace(/\d+/g, '#');
  const seen = new Map();
  for (const p of pages) for (const b of p.blocks) seen.set(key(b), (seen.get(key(b)) ?? 0) + 1);
  const repeat = Math.max(2, Math.min(3, Math.ceil(pages.length * 0.3)));
  for (const p of pages)
    for (const b of p.blocks) {
      const t = b.paras.map(textOf).join(' ').trim();
      const band = b.rect[3] < p.h * 0.12 || b.rect[1] > p.h * 0.9;
      b.running = opts.dropRunning !== false && band && t.length < 160 && (/^[\divxlcdm.\s–-]+$/i.test(t) || seen.get(key(b)) >= repeat);
    }

  // footnotes: smaller text below the lowest body-size text on the page
  for (const p of pages) {
    const text = p.blocks.filter((b) => !b.running);
    // a note starts with its number set small and raised
    const numbered = (b) => b.paras.some((runs) => runs.length > 1 && /^\s*\d{1,3}\s*$/.test(runs[0].text) && runs[0].style.size <= sizeOf(runs) * 0.8);
    const small = (b) => sizeOf(b.paras.flat()) <= body * 0.95;
    const bodyBottom = Math.max(0, ...text.filter((b) => !small(b) && !numbered(b)).map((b) => b.rect[3]));
    for (const b of text) b.foot = opts.footnotes !== false && (small(b) || numbered(b)) && b.rect[1] >= bodyBottom - 2 && bodyBottom > 0;
  }

  // headings from the bookmarks
  const titles = new Map();
  const walk = (list, d) => {
    for (const o of list ?? []) {
      const n = norm(o.title);
      if (n && !titles.has(n)) titles.set(n, Math.min(3, d + 1));
      walk(o.children, d + 1);
    }
  };
  walk(outline, 0);
  const headingSizes = [...new Set(all.map((r) => rnd(r.style.size)).filter((s) => s >= body * 1.15))].sort((a, b) => b - a).slice(0, 3);

  const isRef = (r, size) => /^\s*\d{1,3}\s*$/.test(r.text) && r.style.size <= Math.max(size, body) * 0.8;
  const items = []; // { kind: 'p', runs, align, heading, pageStart } | { kind: 'img', ... } | { kind: 'break' }
  const notes = new Map(); // number -> runs
  let lastNote = null; // the key of the note being read, `${page}:${number}`
  let lastNum = null;
  let prevBody = null;
  let prevRect = null;
  const endsSentence = (runs) => /[.!?:;\u201d\u2019")\]…]\s*$/.test(textOf(runs).trimEnd()) || /^\s*\d+\s*$/.test(textOf(runs.slice(-1)));

  pages.forEach((p, pi) => {
    prevRect = null;
    if (pi > 0 && opts.pageBreaks) items.push({ kind: 'break' }), (prevBody = null);
    // pictures go before the first text that starts below them
    const imgs = [...(p.images ?? [])].sort((a, b) => a.rect[1] - b.rect[1]);
    const flushImages = (y) => {
      while (imgs.length && imgs[0].rect[1] <= y) items.push({ kind: 'img', ...imgs.shift() }), (prevBody = null);
    };
    const foot = [];
    // reading order: the file's own order, unless it jumps back up the page more than once (as in
    // forms), then top to bottom and left to right
    const live = p.blocks.filter((b) => !b.running && !b.foot);
    const jumps = live.filter((b, i) => i && b.rect[1] < live[i - 1].rect[1] - 20).length;
    const order = jumps < 2 ? p.blocks : p.blocks.map((b, i) => [b, i]).sort(([a, i], [c, k]) => (Math.abs(a.rect[1] - c.rect[1]) > 2 ? a.rect[1] - c.rect[1] : a.rect[0] - c.rect[0] || i - k)).map(([b]) => b);
    for (const b of order) {
      if (b.running) continue;
      if (b.foot) {
        foot.push(b);
        continue;
      }
      flushImages(b.rect[1]);
      // a block that starts beside the last one (a word in another script set on its own, say)
      // carries on the same paragraph
      const inline = prevBody && prevRect && b.rect[1] < prevRect[3] - 2 && b.rect[3] > prevRect[1];
      const topOfPage = prevRect === null;
      prevRect = b.rect;
      b.paras.forEach((runs, k) => {
        const size = sizeOf(runs);
        const t = textOf(runs).trim();
        let heading = 0;
        const n = norm(t);
        if (t.length < 220) {
          if (titles.has(n)) heading = titles.get(n);
          else if (titles.size) for (const [tt, lv] of titles) if (tt.length > 12 && n.startsWith(tt)) ((heading = lv), 0);
          if (!heading && !titles.size && t.length < 120 && headingSizes.includes(size)) heading = headingSizes.indexOf(size) + 1;
        }
        const marked = runs.map((r) => (isRef(r, size) ? { ...r, ref: Number(r.text.trim()), pg: pi } : r));
        // a note number set apart from its line belongs to the text before it
        if (prevBody && marked.every((r) => r.ref != null || !r.text.trim())) {
          prevBody.runs.push(...marked.filter((r) => r.ref != null));
          return;
        }
        // a paragraph broken by the end of a page or a column: join it to the one before
        if (!heading && prevBody && k === 0 && (inline || (!endsSentence(prevBody.runs) && (topOfPage || /^[\p{Ll}\p{N}(,;–—]/u.test(t))))) {
          const last = prevBody.runs[prevBody.runs.length - 1];
          if (last && !/[\s\u00ad-]$/.test(last.text)) prevBody.runs.push({ text: ' ', style: last.style });
          if (last && /\u00ad$/.test(last.text)) last.text = last.text.slice(0, -1);
          prevBody.runs.push(...marked);
          return;
        }
        const item = { kind: 'p', runs: marked, align: b.align, heading, size, pg: pi };
        items.push(item);
        prevBody = heading ? null : item;
      });
    }
    flushImages(Infinity);
    // footnotes on this page, top to bottom; text without a number continues the previous note,
    // and pieces set on the same line (a Hebrew word, a note number on its own) join up
    let prevFoot = null;
    for (const b of foot.sort((a, c) => Math.round(a.rect[1]) - Math.round(c.rect[1]) || a.rect[0] - c.rect[0])) {
      const inline = prevFoot && b.rect[1] < prevFoot[3] - 2 && b.rect[3] > prevFoot[1];
      prevFoot = b.rect;
      b.paras.forEach((runs, k) => {
        const t = textOf(runs);
        const own = sizeOf(runs);
        const lone = /^\s*\d{1,3}\s*$/.test(t) && runs.every((r) => r.style.size <= body * 0.7);
        const raised = lone || (runs.length > 1 && /^\s*\d{1,3}\s*$/.test(runs[0].text) && runs[0].style.size <= own * 0.8);
        const m = raised ? /^\s*(\d{1,3})/.exec(runs[0].text) : /^\s*(\d{1,3})[\s.]\s*/.exec(t);
        let num = m ? Number(m[1]) : null;
        // a number at the start of a line is a new note only if it's set raised or comes next in order
        if (num != null && !raised && !(lastNum == null ? num <= 2 : num === lastNum + 1)) num = null;
        if (num != null && !notes.has(`${pi}:${num}`)) {
          let rest;
          if (raised) rest = lone ? [] : runs.slice(1);
          else {
            let cut = m[0].length;
            rest = [];
            for (const r of runs) {
              if (cut >= r.text.length) {
                cut -= r.text.length;
                continue;
              }
              rest.push({ ...r, text: r.text.slice(cut) });
              cut = 0;
            }
          }
          lastNote = `${pi}:${num}`;
          lastNum = num;
          notes.set(lastNote, [rest]);
        } else if (lastNote != null) {
          const paras = notes.get(lastNote);
          const prev = paras[paras.length - 1];
          if (!prev.length || (k === 0 && inline) || !endsSentence(prev)) {
            const last = prev[prev.length - 1];
            if (last && !/\s$/.test(last.text) && !/^\s/.test(t)) prev.push({ text: ' ', style: last.style });
            prev.push(...runs);
          } else paras.push(runs);
        } else items.push({ kind: 'p', runs, align: b.align, heading: 0, size: own }); // small text that isn't a footnote
      });
    }
  });
  // references: a raised number links to the note with that number on the same page (articles
  // in one file each number their notes from 1), else on the nearest page
  const byNum = new Map();
  for (const k of notes.keys()) {
    const [pg, n] = k.split(':').map(Number);
    if (!byNum.has(n)) byNum.set(n, []);
    byNum.get(n).push({ k, pg });
  }
  let used = 0;
  const linked = new Set();
  for (const it of items)
    if (it.kind === 'p')
      for (const r of it.runs) {
        if (r.ref == null || typeof r.ref !== 'number') continue;
        const c = (byNum.get(r.ref) ?? []).filter((x) => !linked.has(x.k) && Math.abs(x.pg - r.pg) <= 2).sort((a, b) => Math.abs(a.pg - r.pg) - Math.abs(b.pg - r.pg) || b.pg - a.pg)[0];
        if (c) ((r.ref = c.k), used++, linked.add(c.k));
        else ((r.sup = true), delete r.ref);
      }
  // a note whose number wasn't found in the text is kept, linked from the end of the last
  // paragraph on its page
  const unlinked = [...notes.keys()].filter((k) => !linked.has(k));
  for (const k of unlinked) {
    const pg = Number(k.split(':')[0]);
    const host = items.filter((it) => it.kind === 'p' && !it.heading && it.pg <= pg).pop();
    if (host) (host.runs.push({ text: '', style: host.runs[host.runs.length - 1]?.style ?? {}, ref: k }), used++);
  }
  const footSize = mostCommon([...notes.values()].flat(2), (r) => rnd(r.style.size)) ?? Math.max(8, body - 2);
  return { items, notes, body, bodyFamily, footSize, refs: used, unlinked };
}

// ---------------------------------------------------------------------------------------- writing

const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
const hex = (c) => (c ?? [0, 0, 0]).slice(0, 3).map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase();
const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;

function runXml(r, base, ctx) {
  const s = r.style;
  const pr = [];
  if (s.family && s.family !== base.family) pr.push(`<w:rFonts w:ascii="${esc(s.family)}" w:hAnsi="${esc(s.family)}" w:cs="${esc(s.family)}"/>`);
  if (s.bold && !base.bold) pr.push('<w:b/><w:bCs/>');
  if (s.italic) pr.push('<w:i/><w:iCs/>');
  const c = hex(s.color);
  if (c !== '000000') pr.push(`<w:color w:val="${c}"/>`);
  if (!r.sup && rnd(s.size) !== base.size && s.size > 0) pr.push(`<w:sz w:val="${Math.round(s.size * 2)}"/><w:szCs w:val="${Math.round(s.size * 2)}"/>`);
  if (r.sup) pr.push('<w:vertAlign w:val="superscript"/>');
  if (RTL.test(r.text)) pr.push('<w:rtl/>');
  const rpr = pr.length ? `<w:rPr>${pr.join('')}</w:rPr>` : '';
  if (r.ref != null && ctx.notes.has(r.ref))
    return `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="${ctx.noteId(r.ref)}"/></w:r>` + (/\s$/.test(r.text) ? '<w:r><w:t xml:space="preserve"> </w:t></w:r>' : '');
  return r.text
    .split('\t')
    .map((t, i) => (i ? '<w:r><w:tab/></w:r>' : '') + (t ? `<w:r>${rpr}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>` : ''))
    .join('');
}

function paraXml(p, ctx) {
  const ppr = [];
  if (p.heading) ppr.push(`<w:pStyle w:val="Heading${p.heading}"/>`);
  if (p.align === 'justify') ppr.push('<w:jc w:val="both"/>');
  else if (p.align === 'center') ppr.push('<w:jc w:val="center"/>');
  else if (p.align === 'right') ppr.push('<w:jc w:val="right"/>');
  if (RTL.test(textOf(p.runs)) && !/[A-Za-z]/.test(textOf(p.runs))) ppr.push('<w:bidi/>');
  const base = p.heading ? { family: ctx.bodyFamily, size: rnd(ctx.headSize[p.heading]), bold: true } : { family: ctx.bodyFamily, size: ctx.body };
  const runs = p.runs.slice();
  // tidy the ends of the paragraph
  if (runs.length) runs[0] = { ...runs[0], text: runs[0].text.replace(/^\s+/, '') };
  if (runs.length) runs[runs.length - 1] = { ...runs[runs.length - 1], text: runs[runs.length - 1].text.replace(/\s+$/, '') };
  return `<w:p>${ppr.length ? `<w:pPr>${ppr.join('')}</w:pPr>` : ''}${runs.map((r) => runXml(r, base, ctx)).join('')}</w:p>`;
}

function imageXml(img, ctx) {
  const id = ctx.images.length + 1;
  ctx.images.push(img);
  const cx = Math.round(Math.min(img.wPt, ctx.textWidth) * 12700);
  const cy = Math.round(img.hPt * (Math.min(img.wPt, ctx.textWidth) / img.wPt) * 12700);
  return `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${id}" name="Picture ${id}"/><wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${id}" name="image${id}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="rIdImg${id}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"';

export async function toDocx(a, page, meta = {}) {
  const zip = window.__folioZip;
  const ids = new Map();
  const ctx = {
    ...a,
    images: [],
    headSize: { 1: Math.max(a.body * 1.6, 16), 2: Math.max(a.body * 1.3, 13), 3: Math.max(a.body * 1.1, 12) },
    textWidth: page.w - page.left - page.right,
    noteId: (n) => (ids.has(n) || ids.set(n, ids.size + 1), ids.get(n)),
  };
  const body = a.items.map((it) => (it.kind === 'p' ? paraXml(it, ctx) : it.kind === 'img' ? imageXml(it, ctx) : '<w:p><w:r><w:br w:type="page"/></w:r></w:p>')).join('\n');
  const tw = (pt) => Math.round(pt * 20);
  const sect = `<w:sectPr><w:footnotePr><w:numFmt w:val="decimal"/></w:footnotePr><w:pgSz w:w="${tw(page.w)}" w:h="${tw(page.h)}"/><w:pgMar w:top="${tw(page.top)}" w:right="${tw(page.right)}" w:bottom="${tw(page.bottom)}" w:left="${tw(page.left)}" w:header="${tw(Math.min(36, page.top / 2))}" w:footer="${tw(Math.min(36, page.bottom / 2))}" w:gutter="0"/></w:sectPr>`;
  const doc = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ${NS}><w:body>${body}${sect}</w:body></w:document>`;
  const fbase = { family: a.bodyFamily, size: a.footSize };
  const notes = [...ids].map(([n, id]) => {
    const paras = a.notes.get(n);
    return `<w:footnote w:id="${id}">${paras
      .map((runs, i) => `<w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr>${i === 0 ? '<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> </w:t></w:r>' : ''}${runs.map((r, k) => runXml(k === 0 ? { ...r, text: r.text.replace(/^\s+/, '') } : r, fbase, ctx)).join('')}</w:p>`)
      .join('')}</w:footnote>`;
  });
  const footXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:footnotes ${NS}><w:footnote w:type="separator" w:id="-1"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>${notes.join('')}</w:footnotes>`;
  const f = esc(a.bodyFamily);
  const hs = (n) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="9"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="${n === 1 ? 360 : 240}" w:after="120"/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="${Math.round(ctx.headSize[n] * 2)}"/><w:szCs w:val="${Math.round(ctx.headSize[n] * 2)}"/></w:rPr></w:style>`;
  const styles = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${f}" w:hAnsi="${f}" w:cs="${f}" w:eastAsia="${f}"/><w:sz w:val="${Math.round(a.body * 2)}"/><w:szCs w:val="${Math.round(a.body * 2)}"/><w:lang w:val="en-AU"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="120" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${hs(1)}${hs(2)}${hs(3)}<w:style w:type="paragraph" w:styleId="FootnoteText"><w:name w:val="footnote text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="40" w:line="240" w:lineRule="auto"/><w:jc w:val="both"/></w:pPr><w:rPr><w:sz w:val="${Math.round(a.footSize * 2)}"/><w:szCs w:val="${Math.round(a.footSize * 2)}"/></w:rPr></w:style><w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style><w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style></w:styles>`;
  const imgs = [];
  for (let i = 0; i < ctx.images.length; i++) imgs.push([`word/media/image${i + 1}.png`, await ctx.images[i].png()]);
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>${ctx.images.map((_, i) => `<Relationship Id="rIdImg${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/image${i + 1}.png"/>`).join('')}</Relationships>`;
  const settings = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;
  const when = new Date();
  const iso = when.toISOString().replace(/\.\d+Z$/, 'Z');
  return zip(
    [
      ['[Content_Types].xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`],
      ['_rels/.rels', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`],
      ['word/_rels/document.xml.rels', rels],
      ['word/document.xml', doc],
      ['word/styles.xml', styles],
      ['word/footnotes.xml', footXml],
      ['word/settings.xml', settings],
      ...imgs,
      ['docProps/core.xml', `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(meta.title ?? '')}</dc:title><dc:creator>${esc(meta.author ?? '')}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified></cp:coreProperties>`],
    ],
    when,
  );
}

// ---------------------------------------------------------------------------------------- reading the PDF

async function readPages(eng, id, info, opts, progress) {
  const x = X();
  const pages = [];
  for (let i = 0; i < info.pageCount; i++) {
    progress?.((i + 1) / info.pageCount, `Reading page ${i + 1} of ${info.pageCount}`);
    const pg = info.pages[i];
    const g = new x.Si(pg.box, pg.rotate);
    const blocks = [];
    for (const b of await eng.textBlocks(id, i)) {
      if (!b.runs?.length || (b.frame?.angle && Math.abs(b.frame.angle) > 1)) continue;
      const paras = paragraphsOf(b.runs);
      if (!paras.length) continue;
      blocks.push({ rect: g.rectToDisplay(b.rect), align: b.frame?.align ?? 'left', paras });
    }
    const images = [];
    if (opts.pictures !== false)
      for (const im of await eng.pageImages(id, i)) {
        const q = im.quad;
        const xs = [q[0], q[2], q[4], q[6]], ys = [q[1], q[3], q[5], q[7]];
        const r = g.rectToDisplay([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]);
        const w = r[2] - r[0], hh = r[3] - r[1];
        if (w < 20 || hh < 20) continue; // rules, dots and the like
        if (w > g.width * 0.95 && hh > g.height * 0.95 && blocks.length) continue; // a page background
        const scale = Math.min(3, Math.max(1, 2000 / Math.max(w, hh)));
        const R = [Math.max(0, r[0]), Math.max(0, r[1]), Math.min(g.width, r[2]), Math.min(g.height, r[3])];
        images.push({
          rect: R,
          wPt: R[2] - R[0],
          hPt: R[3] - R[1],
          png: async () => {
            const px = await eng.renderPixels(id, i, { width: g.width * scale, height: g.height * scale, rotate: 0, noAnnots: true, tile: { x: R[0] * scale, y: R[1] * scale, w: (R[2] - R[0]) * scale, h: (R[3] - R[1]) * scale } });
            const c = new OffscreenCanvas(px.width, px.height);
            c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(px.data.buffer ?? px.data), px.width, px.height), 0, 0);
            return new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer());
          },
        });
      }
    pages.push({ w: g.width, h: g.height, blocks, images });
  }
  return pages;
}

function pageSetup(pages) {
  const p = pages[0] ?? { w: 595, h: 842, blocks: [] };
  const text = pages.flatMap((q) => q.blocks.filter((b) => !b.running && !b.foot).map((b) => ({ b, q })));
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  if (!text.length) return { w: p.w, h: p.h, left: 72, right: 72, top: 72, bottom: 72 };
  const left = Math.min(...text.map(({ b }) => b.rect[0]));
  const right = p.w - Math.max(...text.map(({ b }) => b.rect[2]));
  const top = Math.min(...text.map(({ b }) => b.rect[1]));
  const bottom = p.h - Math.max(...pages.flatMap((q) => q.blocks.filter((b) => !b.running).map((b) => b.rect[3])));
  return { w: p.w, h: p.h, left: clamp(left - 1, 28, p.w / 3), right: clamp(right - 1, 28, p.w / 3), top: clamp(top - 4, 28, p.h / 4), bottom: clamp(bottom - 4, 28, p.h / 4) };
}

export async function convert(eng, id, info, opts, progress) {
  const pages = await readPages(eng, id, info, opts, progress);
  const chars = pages.reduce((n, p) => n + p.blocks.reduce((m, b) => m + b.paras.flat().reduce((k, r) => k + r.text.length, 0), 0), 0);
  const a = analyse(pages, info.outline, opts);
  const setup = pageSetup(pages);
  const bytes = await toDocx(a, setup, { title: info.title, author: info.author });
  return { bytes, chars, notes: a.notes.size, refs: a.refs, pictures: a.items.filter((i) => i.kind === 'img').length, paragraphs: a.items.filter((i) => i.kind === 'p').length, pages: pages.length };
}

// ---------------------------------------------------------------------------------------- the dialog

const KEY = 'folio.pdfToWord';
const DEF = { dropRunning: true, footnotes: true, pictures: true, pageBreaks: false };
const load = () => {
  try {
    return { ...DEF, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { ...DEF };
  }
};

function Dialog({ doc, done }) {
  const React = R_();
  const [o, setO] = React.useState(load);
  const check = (k, label, testid) =>
    h('div', { className: 'check-row' }, h('input', { type: 'checkbox', id: 'w2-' + k, checked: !!o[k], onChange: (e) => setO((v) => ({ ...v, [k]: e.target.checked })), 'data-testid': testid }), h('label', { htmlFor: 'w2-' + k }, label));
  return h(
    X().V,
    {
      title: 'Save as a Word document',
      sub: `${doc.name}: its text, with fonts, bold and italic, headings, footnotes and pictures, as a Word document you can edit. The PDF isn’t changed.`,
      testid: 'w2-dialog',
      onCancel: () => done(),
      footer: h(R_().Fragment, null, h('button', { className: 'btn', onClick: () => done() }, 'Cancel'), h('button', { className: 'btn primary', onClick: () => done(o), 'data-testid': 'w2-save' }, 'Save as Word…')),
    },
    check('dropRunning', 'Leave out running headers, footers and page numbers', 'w2-running'),
    check('footnotes', 'Make Word footnotes from the notes at the foot of the pages', 'w2-notes'),
    check('pictures', 'Include pictures', 'w2-pictures'),
    check('pageBreaks', 'Start a new Word page where each PDF page starts (otherwise the text flows on)', 'w2-breaks'),
    h('p', { className: 'hint' }, 'Tables, columns and text boxes come out as ordinary paragraphs, so check the layout in Word. A scanned page has no text to copy until you use Recognise text first.'),
  );
}

export async function run(doc) {
  const x = X();
  const host = x.G();
  doc = doc ?? window.__folioApp.active();
  if (!doc) return;
  const o = await x.B((done) => h(Dialog, { doc, done }));
  if (!o) return;
  try {
    localStorage.setItem(KEY, JSON.stringify(o));
  } catch {
    /* not kept */
  }
  const base = doc.name.replace(/\.pdf$/i, '');
  let out = await host.saveFileDialog({ title: 'Save as a Word document', defaultName: `${base}.docx`, defaultDir: doc.suggestedDir(), filters: [{ name: 'Word documents', pattern: '*.docx' }] });
  if (!out) return;
  if (!out.toLowerCase().endsWith('.docx')) out += '.docx';
  const eng = await x.J();
  let id = null;
  try {
    const r = await x.pt('Making the Word document', async (progress) => {
      const { bytes } = await doc.build({ keepEncryption: false });
      const opened = await x.Di(bytes, doc.name, x.To);
      id = opened.info.id;
      const res = await convert(eng, id, opened.info, o, progress);
      await host.writeFile(out, res.bytes);
      return res;
    });
    if (r.chars < 20) {
      await x.H('There was almost no text to copy', 'This PDF’s pages look like pictures (a scan). Use Recognise text first, then save it as a Word document again.');
      return out;
    }
    const app = window.go?.main?.App;
    x.U(`Saved ${x.W(out)}: ${r.paragraphs} paragraphs${r.notes ? `, ${r.notes} footnotes` : ''}${r.pictures ? `, ${r.pictures} ${r.pictures === 1 ? 'picture' : 'pictures'}` : ''}.`, {
      ms: 10000,
      action: app?.OpenDocument
        ? { label: 'Open in Word', run: () => void app.OpenDocument(out).catch((e) => x.H('The file couldn’t be opened', e?.message || String(e))) }
        : host.kind === 'windows'
          ? { label: 'Show in folder', run: () => void host.showInFolder(out) }
          : undefined,
    });
    window.__folioLastWord = r;
    return out;
  } catch (e) {
    if (e?.name !== 'Ei') await x.H('The Word document couldn’t be made', e?.message || String(e));
  } finally {
    if (id != null) eng.close(id).catch(() => {});
  }
}

window.__folioPdfToWord = run;
window.__folioPdfToWordTest = { analyse, toDocx, convert, paragraphsOf };
