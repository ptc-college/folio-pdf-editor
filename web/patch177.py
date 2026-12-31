# Folio 1.7.7 web changes over 1.7.6 (the output of patch176.py):
# - About Folio credits the libraries inside PDFium and Tesseract, carries the Independent JPEG
#   Group's sentence, and says where the licence texts are.
# - Files Word made ("hybrid" PDFs) keep their tags for screen readers when saved: every file
#   Folio reads goes through fix/unhybrid.js first.
# - Two-page view (fix/spread.js), chosen from the zoom menu.
# - Page numbers that match print (fix/labels.js): Pages > Page numbers..., shown in the page box.
# usage: patch177.py in.js out.js addon.min.js...  (the add-ons are appended in order)
import sys
src, out, addons = sys.argv[1], sys.argv[2], sys.argv[3:]
s = open(src, encoding='utf-8').read()
def rep(a, b):
    global s
    assert s.count(a) == 1, (s.count(a), a[:90])
    s = s.replace(a, b)

rep('Little CMS (MIT) for colour management, jpeg-js (BSD), and colour profiles from IDEAlliance and Heidelberg/ECI. Licence texts are in the installation folder.`})',
    'Little CMS (MIT) for colour management, jpeg-js (BSD), fflate (MIT), Emscripten (MIT), and colour profiles from IDEAlliance and Heidelberg/ECI. PDFium and Tesseract include FreeType, OpenJPEG, Skia, libjpeg-turbo, libpng, libtiff, zlib and others. The installer is made with NSIS (zlib licence).`}),(0,L.jsx)(`p`,{style:{color:`var(--muted)`,fontSize:12},children:`This software is based in part on the work of the Independent JPEG Group.`}),(0,L.jsx)(`p`,{style:{color:`var(--muted)`,fontSize:12},children:`The full licence texts are in the licenses folder where Folio is installed: %LOCALAPPDATA%\\\\Programs\\\\Folio\\\\licenses (type that into the File Explorer address bar).`})')
# Edited paragraphs: the new text keeps the tag marks (marked-content id and language) of the
# text it replaces, so screen readers still find it. (Worker code: no quotes or newlines.)
rep('for(let n of p)if(n.layout&&n.edit.frame)for(let r of n.layout.placed){',
    'for(let n of p)if(n.layout&&n.edit.frame&&(n.mk===void 0&&(n.mk=n.objs.find(x=>o.FPDFPageObj_GetType(x)===1&&o.FPDFPageObj_CountMarks(x)>0)??null),1))for(let r of n.layout.placed){')
rep('o.FPDFPageObj_SetMatrix(a,m),o.FPDFPage_InsertObject(t,a),l.push(a)}}finally{s.free(m)}',
    'o.FPDFPageObj_SetMatrix(a,m),n.mk&&this.copyMarks(e,n.mk,a),o.FPDFPage_InsertObject(t,a),l.push(a)}}finally{s.free(m)}')
rep('closeDocFonts(e){let t=this.docFonts.get(e);',
    'copyMarks(d,f,t){let{F:o,p:s}=this,c=o.FPDFPageObj_CountMarks(f);for(let i=0;i<c;i++){let m=o.FPDFPageObj_GetMark(f,i);if(!m)continue;let b=s.alloc(520),L=s.alloc(8),v=s.alloc(8);try{if(!o.FPDFPageObjMark_GetName(m,b,512,L))continue;let nm=s.mem.readU16String(b);if(!nm)continue;let k=o.FPDFPageObj_AddMark(t,nm);if(!k)continue;o.FPDFPageObjMark_GetParamIntValue(m,`MCID`,v)&&o.FPDFPageObjMark_SetIntParam(d,t,k,`MCID`,s.i32(v));s.zero(b,520);o.FPDFPageObjMark_GetParamStringValue(m,`Lang`,b,512,L)&&o.FPDFPageObjMark_SetStringParam(d,t,k,`Lang`,s.mem.readU16String(b))}catch{}finally{s.free(b),s.free(L),s.free(v)}}}closeDocFonts(e){let t=this.docFonts.get(e);')

# ---- two-page view
rep('zoom:1,fit:`width`,current:0,selAnnots', 'zoom:1,fit:`width`,spread:window.__folioSpreadSaved?.()??0,current:0,selAnnots')
rep('p=(0,I.useMemo)(()=>{let e=Kc,t=0,n=d.map(n=>{let r=n.width*f,i=n.height*f;t=Math.max(t,r);let a=e;return e+=i+Gc+14,{w:r,h:i,top:a}}),r=Math.max(i.w,t+48);return{items:n.map(e=>({...e,left:(r-e.w)/2})),height:e+Kc,width:r}},[d,f,i.w])',
    'p=(0,I.useMemo)(()=>window.__folioLayout(d,f,i.w,n.spread??0,Kc,Gc+14),[d,f,i.w,n.spread])')
rep('a=(i.w-48-16)/(t*qc)', 'a=(i.w-48-16-(n.spread?12:0))/(t*qc*(n.spread?2:1))')
rep('Math.abs(s-n.zoom)>.001&&e.setView({zoom:s})},[n.fit,i.w,i.h,d,n.current,e,n.zoom]);', 'Math.abs(s-n.zoom)>.001&&e.setView({zoom:s})},[n.fit,i.w,i.h,d,n.current,e,n.zoom,n.spread]);')
rep('{label:`Fit page`,icon:`pageFit`,onClick:()=>e.setView({fit:`page`})},', '{label:`Fit page`,icon:`pageFit`,onClick:()=>e.setView({fit:`page`})},...window.__folioSpreadItems(e,t),')

# ---- page numbers that match print
# the engine reads each page's label when it opens a file (worker code: no quotes or newlines)
rep('outline:f,encrypted:n.EPDF_IsEncrypted(t)', 'outline:f,pageLabels:Array.from({length:i},(x,k)=>r.readW((e,r)=>n.FPDF_GetPageLabel(t,k,e,r))),encrypted:n.EPDF_IsEncrypted(t)')
# saving writes labels set in Folio (whole document only; parts of a split keep what the file had)
rep('l=await n.save(c);return o?.kind===`protect`', 'l=await n.save(c);if(!t&&Array.isArray(r.labels))try{l.bytes=await window.__folioLabelsWrite(l.bytes,r.labels,r.pages.length)}catch(e){console.warn(e)}return o?.kind===`protect`')
# the page box: shows the label, with the position in brackets; a label can be typed
rep('value:r||String(Math.min(t.current+1,a)),onChange:e=>i(e.target.value.replace(/\\D/g,``))',
    'value:r||window.__folioLabelOf(e,Math.min(t.current,a-1))||String(Math.min(t.current+1,a)),onChange:e=>i(e.target.value.slice(0,16))')
rep('if(t.key===`Enter`){let n=parseInt(r,10);n>=1&&n<=a&&e.scrollToPage(n-1)', 'if(t.key===`Enter`){let n=window.__folioLabelFind(e,r.trim())??parseInt(r,10);n>=1&&n<=a&&e.scrollToPage(n-1)')
rep('t.target.blur()}}}),` `,`of `,a]})', 't.target.blur()}}}),` `,window.__folioLabelOf(e,Math.min(t.current,a-1))?`(${Math.min(t.current+1,a)} of ${a})`:`of ${a}`]})')
# Pages fold-out: Page numbers...
rep('{label:`Crop marks and bleed…`,icon:`pdf`,onClick:()=>void W2.__folioPrintMarks(e)}]}', '{label:`Crop marks and bleed…`,icon:`pdf`,onClick:()=>void W2.__folioPrintMarks(e)},{label:`Page numbers…`,icon:`list`,testid:`menu-labels`,onClick:()=>void window.__folioLabelsEdit(e)}]}')

# Split and Extract: bookmarks for pages left out are removed level by level, so a part no
# longer keeps headings (with their sub-headings' sub-headings gone) that lead nowhere.
rep('try{r(k,0);let $n=n.map(n=>t.EPDFOutline_GetObjectNumber(n)>>>0);for(let n of $n)n&&t.EPDFOutline_DeleteItem(e,n)}catch{}}',
    'try{for(let $q=0;$q<14;$q++){n.length=0;r(k,0);if(!n.length)break;let $n=n.map(n=>t.EPDFOutline_GetObjectNumber(n)>>>0);for(let n of $n)n&&t.EPDFOutline_DeleteItem(e,n)}}catch{}}')

rep('xa=`1.7.6`', 'xa=`1.7.7`')

# both hosts (the Windows one and the browser test one) read files here
a = 'async readFile(e){await window.__folioStampRead?.(e,this);'
assert s.count(a) == 2, s.count(a)
s = s.replace(a, 'async readFile(e){let r=await this.readFile0(e);return window.__folioUnhybrid?await window.__folioUnhybrid(r):r}async readFile0(e){await window.__folioStampRead?.(e,this);')
for a in addons:
    s += '\n' + open(a, encoding='utf-8').read()
open(out, 'w', encoding='utf-8').write(s)
print('ok', len(s))
