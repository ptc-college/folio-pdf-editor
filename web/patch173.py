# Folio 1.7.3 web changes over 1.7.2 (the output of patch172.py):
# - Find and replace (fix/replace.js): main menu "Find and replace…", Ctrl+H, and
#   "Replace…" in the Find box.
# usage: patch173.py in.js replace.min.js out.js
import sys
src, addon, out = sys.argv[1], sys.argv[2], sys.argv[3]
s = open(src, encoding='utf-8').read()
def rep(a, b):
    global s
    assert s.count(a) == 1, (s.count(a), a[:90])
    s = s.replace(a, b)

rep('{label:`Export comments…`,icon:`copy`,onClick:()=>void window.__folioExportComments(e)}',
    '{label:`Export comments…`,icon:`copy`,onClick:()=>void window.__folioExportComments(e)},{label:`Find and replace…`,icon:`search`,kbd:`Ctrl+H`,onClick:()=>void window.__folioFindReplace(e)}')
rep('(0,L.jsx)(z,{icon:`dismiss`,small:!0,tip:`Close search`',
    '(0,L.jsx)(`button`,{className:`btn link`,style:{fontSize:12,padding:`0 4px`},title:`Find and replace (Ctrl+H)`,onClick:()=>void window.__folioFindReplace(e,n),"data-testid":`search-replace`,children:`Replace…`}),(0,L.jsx)(z,{icon:`dismiss`,small:!0,tip:`Close search`')
rep('get On(){return On}}', 'get On(){return On},get Vt(){return Vt}}')
rep('xa=`1.7.2`', 'xa=`1.7.3`')
s = s + '\n' + open(addon, encoding='utf-8').read()
open(out, 'w', encoding='utf-8').write(s)
print('ok', len(s))
