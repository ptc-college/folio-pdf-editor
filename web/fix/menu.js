// Folio 1.7.6: menus can hold fold-outs (sub-menus).
// An item { label, icon, items: [...] } shows a › and opens its own small menu beside the main one,
// on hover, on click, or with the right arrow key (left arrow or Escape goes back).
// The main menu's renderer calls window.__folioMenuList({ items, R, close }) for its rows.
const React = window.__folioR;
const h = React.createElement;

function Row({ it, R, close, open, setOpen, idx }) {
  const ref = React.useRef(null);
  const sub = Array.isArray(it.items);
  const timer = React.useRef(0);
  const enter = () => {
    clearTimeout(timer.current);
    if (sub) setOpen(idx);
    else if (open !== null) timer.current = setTimeout(() => setOpen(null), 120);
  };
  const onKey = (e) => {
    if (sub && (e.key === 'ArrowRight' || e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault(); e.stopPropagation();
      setOpen(idx);
      setTimeout(() => ref.current?.parentElement?.querySelector(`.submenu[data-for="${idx}"] button:not(:disabled)`)?.focus(), 0);
    }
  };
  const btn = h('button', {
    ref, role: 'menuitem', disabled: it.disabled, 'data-testid': it.testid,
    'aria-haspopup': sub ? 'menu' : undefined, 'aria-expanded': sub ? open === idx : undefined,
    className: sub && open === idx ? 'focus' : undefined,
    onMouseEnter: enter, onFocus: () => { if (!sub && open !== null) setOpen(null); },
    onKeyDown: onKey,
    onClick: () => { if (sub) { setOpen(open === idx ? null : idx); return; } close(); it.onClick?.(); },
  },
    it.icon ? h(R, { name: it.icon }) : null,
    it.render ?? h('span', null, it.label),
    it.kbd ? h('span', { className: 'kbd' }, it.kbd) : null,
    sub ? h('span', { className: 'kbd fold' }, h(R, { name: 'chevronRight', size: 14 })) : null);
  return h(React.Fragment, null, btn, sub && open === idx ? h(Sub, { it, R, close, anchor: ref, idx, back: () => { setOpen(null); ref.current?.focus(); } }) : null);
}

function Sub({ it, R, close, anchor, idx, back }) {
  const ref = React.useRef(null);
  const [pos, setPos] = React.useState({ top: 0, left: -9999 });
  React.useLayoutEffect(() => {
    const a = anchor.current, m = ref.current;
    if (!a || !m) return;
    const parent = a.closest('.menu').getBoundingClientRect();
    const w = m.offsetWidth, hgt = m.offsetHeight;
    // open to the left when there is no room on the right (the main menu sits at the right edge)
    const left = parent.right + w + 4 <= window.innerWidth ? parent.width - 4 : -w + 4;
    let top = a.offsetTop - 5;
    const absTop = parent.top + top;
    if (absTop + hgt > window.innerHeight - 4) top = Math.max(-parent.top + 4, window.innerHeight - 4 - hgt - parent.top);
    setPos({ top, left });
  }, []);
  const onKey = (e) => {
    if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); back(); }
  };
  return h('div', { className: 'menu submenu', role: 'menu', ref, 'data-for': idx, onKeyDown: onKey, 'data-testid': it.testid ? it.testid + '-menu' : undefined,
    style: { position: 'absolute', top: pos.top, left: pos.left, minWidth: 220 } },
    it.items.map((c, i) => c.separator ? h('div', { className: 'sep', key: i })
      : c.heading ? h('div', { className: 'heading', key: i }, c.heading)
      : h('button', { key: i, role: 'menuitem', disabled: c.disabled, 'data-testid': c.testid, onClick: () => { close(); c.onClick?.(); } },
          c.icon ? h(R, { name: c.icon }) : null, c.render ?? h('span', null, c.label), c.kbd ? h('span', { className: 'kbd' }, c.kbd) : null)));
}

function MenuList({ items, R, close }) {
  const [open, setOpen] = React.useState(null);
  return h(React.Fragment, null, items.map((it, i) => it.separator ? h('div', { className: 'sep', key: i })
    : it.heading ? h('div', { className: 'heading', key: i }, it.heading)
    : h(Row, { key: i, it, R, close, open, setOpen, idx: i })));
}
window.__folioMenuList = MenuList;

const css = document.createElement('style');
css.textContent = `.menu .kbd.fold{display:flex;align-items:center;color:var(--muted)}.menu .kbd.fold .icon{width:14px;height:14px}
.menu.submenu{z-index:101}
.recent-row{display:flex;flex-direction:column;line-height:1.25;min-width:0}.recent-row small{color:var(--faint);font-size:11px;max-width:380px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.menu.submenu button:has(.recent-row){height:auto;padding:5px 10px}`;
document.head.appendChild(css);
