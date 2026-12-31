// Folio 1.7.7: two-page view. Pages can be shown one at a time (as before), two side by side,
// or two side by side with the first page on its own, as in a printed book or journal (odd
// pages on the right). Chosen from the zoom menu; Folio remembers the choice.
//
// The viewer asks window.__folioLayout where each page goes: { items: [{ w, h, top, left }],
// height, width }, in page order. d = page sizes in points, f = points to pixels, vw = the
// viewer's width, pad = space above the first page, gap = space between rows.
const KEY = 'folio.spread';
const COL = 12; // the gap between facing pages

export function layout(d, f, vw, spread, pad, gap) {
  if (!spread) {
    let y = pad, wmax = 0;
    const items = d.map((g) => {
      const w = g.width * f, hh = g.height * f;
      wmax = Math.max(wmax, w);
      const top = y;
      y += hh + gap;
      return { w, h: hh, top };
    });
    const W = Math.max(vw, wmax + 48);
    return { items: items.map((e) => ({ ...e, left: (W - e.w) / 2 })), height: y + pad, width: W };
  }
  const rows = [];
  let i = 0;
  if (spread === 2 && d.length) {
    rows.push([null, 0]);
    i = 1;
  }
  for (; i < d.length; i += 2) rows.push([i, i + 1 < d.length ? i + 1 : null]);
  let half = 0;
  for (const g of d) half = Math.max(half, g.width * f);
  const W = Math.max(vw, half * 2 + COL + 48);
  const mid = W / 2;
  const items = Array(d.length);
  let y = pad;
  for (const [a, b] of rows) {
    let rh = 0;
    if (a != null) {
      const w = d[a].width * f, hh = d[a].height * f;
      items[a] = { w, h: hh, top: y, left: mid - COL / 2 - w };
      rh = Math.max(rh, hh);
    }
    if (b != null) {
      const w = d[b].width * f, hh = d[b].height * f;
      items[b] = { w, h: hh, top: y, left: mid + COL / 2 };
      rh = Math.max(rh, hh);
    }
    y += rh + gap;
  }
  return { items, height: y + pad, width: W };
}

export const saved = () => {
  const v = Number(localStorage.getItem(KEY) || 0);
  return v === 1 || v === 2 ? v : 0;
};

function choose(s, v) {
  localStorage.setItem(KEY, String(v));
  s.setView({ spread: v, scrollReq: { page: s.v.current } });
}

/** rows for the zoom menu */
export function menuItems(s, v) {
  const cur = v.spread ?? 0;
  const row = (n, label, testid) => ({ label, icon: cur === n ? 'checkmark' : 'none', testid, onClick: () => choose(s, n) });
  return [
    { separator: true },
    row(0, 'One page at a time', 'view-single'),
    row(1, 'Two pages side by side', 'view-two'),
    row(2, 'Two pages, first page on its own (like a book)', 'view-book'),
  ];
}

window.__folioLayout = layout;
window.__folioSpreadSaved = saved;
window.__folioSpreadItems = menuItems;
