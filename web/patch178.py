# Folio 1.7.8 web changes over 1.7.7 (the output of patch177.py):
# - Save as a Word document (fix/pdf2word.js), in the ⋯ menu after the other ways of saving.
# usage: patch178.py in.js out.js addon.min.js...
import sys
src, out, addons = sys.argv[1], sys.argv[2], sys.argv[3:]
s = open(src, encoding='utf-8').read()
def rep(a, b):
    global s
    assert s.count(a) == 1, (s.count(a), a[:90])
    s = s.replace(a, b)

rep('{label:`Save a copy with PDF settings…`,onClick:()=>void so(e)},',
    '{label:`Save a copy with PDF settings…`,onClick:()=>void so(e)},{label:`Save as a Word document…`,icon:`document`,testid:`menu-word`,onClick:()=>void W2.__folioPdfToWord(e)},')
rep('xa=`1.7.7`', 'xa=`1.7.8`')
for a in addons:
    s += '\n' + open(a, encoding='utf-8').read()
open(out, 'w', encoding='utf-8').write(s)
print('ok', len(s))
