# Folio 1.7.2 web changes over 1.7.1 (the output of patch170.py):
# - Export comments (fix/comments.js): main menu "Export comments…" and "Export…" in the
#   Comments panel; saves a Word table (.docx) or a text file.
# usage: patch172.py in.js comments.min.js out.js
import sys
src, addon, out = sys.argv[1], sys.argv[2], sys.argv[3]
s = open(src, encoding='utf-8').read()
def rep(a, b):
    global s
    assert s.count(a) == 1, (s.count(a), a[:90])
    s = s.replace(a, b)

rep('{label:`Crop marks and bleed…`,icon:`pdf`,onClick:()=>void window.__folioPrintMarks(e)}',
    '{label:`Crop marks and bleed…`,icon:`pdf`,onClick:()=>void window.__folioPrintMarks(e)},{label:`Export comments…`,icon:`copy`,onClick:()=>void window.__folioExportComments(e)}')
rep("children:[`Comments `,(0,L.jsx)(`span`,{style:{color:`var(--faint)`,fontWeight:400},children:a||``})]})",
    "children:[`Comments `,(0,L.jsx)(`span`,{style:{color:`var(--faint)`,fontWeight:400},children:a||``}),a?(0,L.jsx)(`button`,{className:`btn link`,style:{marginLeft:`auto`,fontWeight:400},title:`Save the comments as a Word document or a text file`,onClick:()=>void window.__folioExportComments(e),\"data-testid\":`comments-export`,children:`Export…`}):null]})")
rep('xa=`1.7.1`', 'xa=`1.7.2`')
s = s + '\n' + open(addon, encoding='utf-8').read()
open(out, 'w', encoding='utf-8').write(s)
print('ok', len(s))
