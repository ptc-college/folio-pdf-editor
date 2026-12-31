# Folio 1.7.4 web changes over 1.7.3 (the output of patch173.py):
# - Booklet printing (fix/booklet.js): main menu "Make a booklet…".
# usage: patch174.py in.js booklet.min.js out.js
import sys
src, addon, out = sys.argv[1], sys.argv[2], sys.argv[3]
s = open(src, encoding='utf-8').read()
def rep(a, b):
    global s
    assert s.count(a) == 1, (s.count(a), a[:90])
    s = s.replace(a, b)

rep('{label:`Crop marks and bleed…`,icon:`pdf`,onClick:()=>void window.__folioPrintMarks(e)}',
    '{label:`Crop marks and bleed…`,icon:`pdf`,onClick:()=>void window.__folioPrintMarks(e)},{label:`Make a booklet…`,icon:`print`,onClick:()=>void window.__folioBooklet(e)}')
rep('xa=`1.7.3`', 'xa=`1.7.4`')
s = s + '\n' + open(addon, encoding='utf-8').read()
open(out, 'w', encoding='utf-8').write(s)
print('ok', len(s))
