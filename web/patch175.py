# Folio 1.7.5 web changes over 1.7.4 (the output of patch174.py):
# - OpenType (.otf, PostScript outline) fonts usable for text Folio adds: the engine accepts
#   them as edit fonts, the font list includes .otf files, Adobe Fonts and font files added in
#   PDF settings, and fix/otfcid.js stores them the standard way after every build.
# - Printing draws pages at 300 dpi (was 150).
# usage: patch175.py in.js otfcid.min.js out.js
import sys
src, addon, out = sys.argv[1], sys.argv[2], sys.argv[3]
s = open(src, encoding='utf-8').read()
def rep(a, b):
    global s
    assert s.count(a) == 1, (s.count(a), a[:90])
    s = s.replace(a, b)

# inside the engine worker's source text (no quotes or newlines here)
rep('return!r.hasGlyf||!r.embeddable?!1:(this.editFonts.set(e,r),!0)',
    'return!r.embeddable||!(r.hasGlyf||r.dir.has(`CFF `))?!1:(this.editFonts.set(e,r),!0)')
# the fonts text can be set in: every installed font, Adobe Fonts and added font files
rep('async function zt(){return[...await _t(),...await he(),...await le(H(nt)),...await le(window.__folioUserFontPaths??[])]}',
    'async function zt(){return[...await _t(),...await he(),...await le(H(nt)),...await le(window.__folioUserFontPaths??[])]}window.__folioAllFonts=zt;')
rep('return ir||=G().listFonts().catch(()=>[]).then(e=>{ar=e.filter(e=>/\\.(ttf|ttc)$/i.test(e.path));for(let e of ar)or.set(lr(e),e);return ar}),ir',
    'return ir||=G().listFonts().catch(()=>[]).then(async e=>{let t=e;try{window.__folioAllFonts&&(t=[...e,...await window.__folioAllFonts()])}catch{}let n=new Set;ar=t.filter(e=>(e.adobe||/\\.(ttf|ttc|otf)$/i.test(e.path))&&!n.has(lr(e))&&(n.add(lr(e)),!0)).map(({bytes:e,...t})=>t);for(let e of ar)or.set(lr(e),e);return ar}),ir')
# printing: pages drawn at 300 dpi (200 for very long documents) instead of 150, so text prints sharp
rep('l=Math.round(c.width*150/72),u=Math.round(c.height*150/72)',
    'l=Math.round(c.width*(o.info.pageCount>150?200:300)/72),u=Math.round(c.height*(o.info.pageCount>150?200:300)/72)')
rep('xa=`1.7.4`', 'xa=`1.7.5`')
s = s + '\n' + open(addon, encoding='utf-8').read()
open(out, 'w', encoding='utf-8').write(s)
print('ok', len(s))
