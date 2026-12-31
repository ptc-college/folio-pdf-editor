# Checks a booklet made from a test PDF whose pages say "page N": which page is on the left and
# right half of each side (needs poppler's pdftotext).
# usage: python3 booklet_check.py booklet.pdf "-,1 2,- 6,3 4,5"   (- = blank)
import re, subprocess, sys
from pypdf import PdfReader
f, want = sys.argv[1], sys.argv[2].split()
r = PdfReader(f); got = []
for i, p in enumerate(r.pages, 1):
    w, h = float(p.mediabox.width), float(p.mediabox.height)
    halves = []
    for x in (0, w / 2):
        t = subprocess.run(['pdftotext', '-f', str(i), '-l', str(i), '-x', str(int(x)), '-y', '0', '-W', str(int(w / 2)), '-H', str(int(h) + 1), '-r', '72', f, '-'], capture_output=True, text=True).stdout
        m = re.search(r'page (\d+)', t)
        halves.append(m.group(1) if m else '-')
    got.append(','.join(halves))
print(' '.join(got))
ok = got == want
print('OK' if ok else 'MISMATCH', len(r.pages), [round(float(v) / 72 * 25.4) for v in r.pages[0].mediabox[2:]])
sys.exit(0 if ok else 1)
