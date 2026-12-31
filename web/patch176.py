# Folio 1.7.6 web changes over 1.7.5 (the output of patch175.py):
# - The ... menu is grouped: Open recent, Pages, Text and comments, and Printing checks are
#   fold-outs (fix/menu.js draws them), so the menu is shorter and each thing has a place.
# - Extract pages and Split are in the menu (Pages fold-out) as well as on the Pages toolbar.
# - PDF settings: grey photographs get JPEG compression under Automatic, as colour ones do.
# - Split at bookmarks can also split inside a section (e.g. each book review in Book Reviews).
# usage: patch176.py in.js menu.min.js out.js
import sys
src, addon, out = sys.argv[1], sys.argv[2], sys.argv[3]
s = open(src, encoding='utf-8').read()
def rep(a, b):
    global s
    assert s.count(a) == 1, (s.count(a), a[:90])
    s = s.replace(a, b)

# menu rows are drawn by fix/menu.js, which knows about fold-outs
rep('children:e.items.map((e,t)=>e.separator?(0,L.jsx)(`div`,{className:`sep`},t):e.heading?(0,L.jsx)(`div`,{className:`heading`,children:e.heading},t):(0,L.jsxs)(`button`,{role:`menuitem`,disabled:e.disabled,"data-testid":e.testid,onClick:()=>{Ze.set(null),e.onClick?.()},children:[e.icon&&(0,L.jsx)(R,{name:e.icon}),e.render??(0,L.jsx)(`span`,{children:e.label}),e.kbd&&(0,L.jsx)(`span`,{className:`kbd`,children:e.kbd})]},t))})',
    'children:(0,L.jsx)(window.__folioMenuList,{items:e.items,R,close:()=>Ze.set(null)})})')
# up and down arrows move within the menu (or fold-out) that has the focus
rep('let n=[...t.current?.querySelectorAll(`button:not(:disabled)`)??[]]',
    'let n=[...(document.activeElement?.closest?.(`.menu`)??t.current)?.querySelectorAll(`:scope > button:not(:disabled)`)??[]]')

# the ... menu, grouped
old_start = 'function Zc(e,t){let n=jt.get().recent,r=['
i = s.index(old_start)
j = s.index('Qe(r,t,240)}', i) + len('Qe(r,t,240)}')
assert s.count(old_start) == 1
s = s[:i] + r'''function Zc(e,t){let n=jt.get().recent,W2=window,r=[{label:`Open…`,icon:`open`,kbd:`Ctrl+O`,onClick:()=>void Ao()},{label:`Open recent`,icon:`folder`,testid:`menu-recent`,items:n.length?n.slice(0,10).map(e=>({label:e.split(/[\\/]/).pop(),render:(0,L.jsxs)(`span`,{className:`recent-row`,title:e,children:[e.split(/[\\/]/).pop(),(0,L.jsx)(`small`,{children:e.replace(/[\\/][^\\/]*$/,``)})]}),icon:`pdf`,onClick:()=>void Oo([e])})):[{label:`No recent files yet`,disabled:!0}]},{label:`Create PDF from Word…`,icon:`document`,onClick:()=>void xo()},{label:`Combine files…`,icon:`merge`,onClick:()=>void Jo()},{separator:!0}];e?r.push({label:`Save`,icon:`save`,kbd:`Ctrl+S`,onClick:()=>void jo(e)},{label:`Save a copy…`,kbd:`Ctrl+Shift+S`,onClick:()=>void jo(e,{as:!0})},{label:`Save a copy with PDF settings…`,onClick:()=>void so(e)},{label:`Print…`,icon:`print`,kbd:`Ctrl+P`,onClick:()=>void Io(e)},{separator:!0},{label:`Pages`,icon:`pages`,testid:`menu-pages`,items:[{label:`Extract pages…`,icon:`extract`,testid:`menu-extract`,onClick:()=>void Go(e,Lo(e))},{label:`Split into separate PDFs…`,icon:`split`,testid:`menu-split`,onClick:()=>void qo(e)},{label:`Insert pages from a file…`,icon:`fileInsert`,onClick:()=>void Wo(e,Math.max(...Lo(e).map(t=>e.pageIndexOf(t)),0))},{separator:!0},{label:`Header & footer…`,icon:`textbox`,onClick:()=>void W2.__folioHF(e)},{label:`Watermark…`,icon:`pdf`,onClick:()=>void W2.__folioWM?.(e)},{label:`Make a booklet…`,icon:`print`,onClick:()=>void W2.__folioBooklet(e)},{label:`Crop marks and bleed…`,icon:`pdf`,onClick:()=>void W2.__folioPrintMarks(e)}]},{label:`Text and comments`,icon:`text`,testid:`menu-text`,items:[{label:`Find and replace…`,icon:`search`,kbd:`Ctrl+H`,onClick:()=>void W2.__folioFindReplace(e)},{label:`Recognise text (OCR)…`,icon:`text`,onClick:()=>void Ns(e)},{label:`Links…`,icon:`link`,onClick:()=>void W2.__folioLinks(e)},{label:`Contents page from bookmarks…`,icon:`list`,onClick:()=>void W2.__folioToc(e)},{label:`Export comments…`,icon:`comment`,onClick:()=>void W2.__folioExportComments(e)}]},{label:`Printing checks`,icon:`checkmark`,testid:`menu-checks`,items:[{label:`Printer check…`,icon:`checkmark`,onClick:()=>void W2.__folioPreflight(e)},{label:`Output preview…`,icon:`color`,onClick:()=>void Yr(e)},{label:`Compare with another version…`,icon:`copy`,onClick:()=>void W2.__folioCompare(e)}]},{separator:!0},{label:`Document properties…`,icon:`info`,kbd:`Ctrl+D`,onClick:()=>void ja(e)},{label:`Password protection…`,icon:`lock`,onClick:()=>void Gt(e)},{separator:!0}):r.push({label:`Printer check of a file…`,icon:`checkmark`,onClick:()=>void W2.__folioPreflight(null)},{label:`Compare two files…`,icon:`copy`,onClick:()=>void W2.__folioCompare(null)},{separator:!0}),r.push({label:`Settings`,icon:`settings`,onClick:()=>void B(e=>(0,I.createElement)(Es,{done:e}))},{label:`Keyboard shortcuts`,icon:`keyboard`,onClick:()=>void B(e=>(0,I.createElement)(Os,{done:e}))},{label:`About Folio`,icon:`info`,onClick:()=>void B(e=>(0,I.createElement)(ks,{done:e,version:xa}))}),Qe(r,t,260)}''' + s[j:]

# the bookmark tree, for Split
rep('var be=(t,n=t.state)=>n.outline??me(t,n);', 'var be=(t,n=t.state)=>n.outline??me(t,n);window.__folioBmTree=t=>be(t);')

# Split: top-level bookmarks, plus (if ticked) the bookmarks inside a section, e.g. each book review
rep('let n=e.state.pages.length,r=wt(e.name),i=(0,I.useMemo)(()=>{if(e.state.outline)return window.__folioBmTop(e);',
    'let n=e.state.pages.length,r=wt(e.name),[xs,setXs]=(0,I.useState)(()=>new Set),kids=(0,I.useMemo)(()=>{let t=new Map;try{let n=window.__folioBmTree?.(e)??[];for(let r of n){let n=(r.children??[]).map(t=>({title:t.title,page:t.uid==null?-1:e.pageIndexOf(t.uid)})).filter(e=>e.page>=0).sort((e,t)=>e.page-t.page);n.length>1&&t.set(r.title+`\\u0000`+(r.uid==null?-1:e.pageIndexOf(r.uid)),n)}}catch{}return t},[e]),i0=(0,I.useMemo)(()=>{if(e.state.outline)return window.__folioBmTop(e);')
rep('t.map(e=>({title:e.title,page:n.get(e.page)??-1})).filter(e=>e.page>=0).sort((e,t)=>e.page-t.page)},[e]),[a,o]=(0,I.useState)(i.length>1?`bookmarks`:`every`)',
    't.map(e=>({title:e.title,page:n.get(e.page)??-1})).filter(e=>e.page>=0).sort((e,t)=>e.page-t.page)},[e]),i=(0,I.useMemo)(()=>{let e=[];for(let t of i0){e.push(t);let n=kids.get(t.title+`\\u0000`+t.page);n&&xs.has(t.title+`\\u0000`+t.page)&&n.forEach(n=>n.page>=t.page&&e.push({...n,title:n.title,inside:t.title}))}return e.sort((e,t)=>e.page-t.page)},[i0,kids,xs]),[a,o]=(0,I.useState)(i0.length>1?`bookmarks`:`every`)')
rep('`At each top-level bookmark`,(0,L.jsx)(`div`,{className:`desc`,children:i.length?`${i.length} bookmarks, named after each one`:`This document has no bookmarks`})]})]})',
    '`At each top-level bookmark (one file per article)`,(0,L.jsx)(`div`,{className:`desc`,children:i0.length?`${i0.length} bookmarks, named after each one`:`This document has no bookmarks`}),kids.size>0&&(0,L.jsxs)(`div`,{className:`desc`,style:{marginTop:6,maxWidth:300},"data-testid":`split-inside`,children:[`Also make a separate file for each part of:`,[...kids.entries()].map(([t,n])=>(0,L.jsxs)(`label`,{style:{display:`flex`,gap:6,alignItems:`center`,marginTop:3,color:`var(--text)`},children:[(0,L.jsx)(`input`,{type:`checkbox`,checked:xs.has(t),onChange:e=>{o(`bookmarks`);setXs(n=>{let r=new Set(n);e.target.checked?r.add(t):r.delete(t);return r})}}),(0,L.jsx)(`span`,{style:{overflow:`hidden`,textOverflow:`ellipsis`,whiteSpace:`nowrap`,minWidth:0,flex:1},title:t.split(`\\u0000`)[0],children:`${t.split(`\\u0000`)[0]} (${n.length} parts)`})]},t))]})]})]})')
# wider left column, so the options and the folder can be read
rep('gridTemplateColumns:`1fr 1fr`,gap:20},children:[(0,L.jsxs)(`div`,{children:[(0,L.jsxs)(`div`,{className:`radio-row`,children:[(0,L.jsx)(`input`,{type:`radio`,id:`sp-e`',
    'gridTemplateColumns:`minmax(330px,1fr) minmax(0,1.2fr)`,gap:20},children:[(0,L.jsxs)(`div`,{style:{minWidth:0},children:[(0,L.jsxs)(`div`,{className:`radio-row`,children:[(0,L.jsx)(`input`,{type:`radio`,id:`sp-e`')
rep('(0,L.jsx)(`input`,{type:`text`,value:d,onChange:e=>f(e.target.value),"aria-label":`Folder`})',
    '(0,L.jsx)(`input`,{type:`text`,value:d,onChange:e=>f(e.target.value),"aria-label":`Folder`,title:d,style:{flex:1,minWidth:0}})')
rep('(0,L.jsx)(`div`,{children:(0,L.jsx)(`div`,{className:`filelist`,style:{maxHeight:330}',
    '(0,L.jsx)(`div`,{style:{minWidth:0},children:(0,L.jsx)(`div`,{className:`filelist`,style:{maxHeight:430}')
# the split points come from i (which now includes the parts inside ticked sections); disable test on i0
rep('disabled:!i.length,onChange:()=>o(`bookmarks`)', 'disabled:!i0.length,onChange:()=>o(`bookmarks`)')

# PDF settings, Automatic compression: grey photographs are now recognised as photographs (JPEG).
# The old test counted distinct colours, and a grey picture never has enough of them, so grey
# photos were always kept lossless (ZIP) and the file stayed big whatever quality was chosen.
rep('return o.size>1500||o.size>s*.25}',
    'if(r===1){let g=new Set,d=0,c=0;for(let n=1;n<i;n+=a)g.add(e[n]),n%t&&(c++,Math.abs(e[n]-e[n-1])>2&&d++);return g.size>40&&d>c*.3}return o.size>1500||o.size>s*.25}')
# a handle for the PDF settings checks in tests (run settings on bytes; make a preset)
rep('async function so(e){', 'window.__folioPS={run:(e,t,n)=>oo(e,t,n),preset:(e,t)=>Z(e,t)};async function so(e){')

rep('xa=`1.7.5`', 'xa=`1.7.6`')
s = s + '\n' + open(addon, encoding='utf-8').read()
open(out, 'w', encoding='utf-8').write(s)
print('ok', len(s))
