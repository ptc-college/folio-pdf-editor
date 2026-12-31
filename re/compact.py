import sys,re
lines=sys.stdin.read().split('\n')
cur=None; items=[]
def flush():
    if cur is not None and items: print('#'+cur+' '+' '.join(items))
for i,line in enumerate(lines):
    m=re.match(r'\s+-- (\S+):(\d+)',line)
    if m:
        flush(); cur=m.group(1).replace('.go','')+':'+m.group(2); items=[]; continue
    if line.startswith('===='): flush(); print(line.strip()); cur=None; items=[]; continue
    m=re.search(r'; =\w+ "(.*)"$',line)
    if m:
        s=m.group(1); L=None
        for j in sorted(range(max(0,i-4),min(i+6,len(lines))),key=lambda j:(abs(j-i)+(0.5 if j<i else 0))):
            if j==i: continue
            mm=re.search(r'(?:MOV|ORR) X\d+, (?:XZR, )?#(0x[0-9a-f]+)$',lines[j])
            if mm and 0<int(mm.group(1),16)<200: L=int(mm.group(1),16); break
        s=s.encode().decode('unicode_escape','ignore') if '\\' in s else s
        items.append('S[%s]'%(s[:L] if L and L<200 else s[:30]+'…')); continue
    m=re.search(r'; (\S+)$',line)
    if m and not m.group(1).startswith('=') and 'morestack' not in m.group(1): items.append('C:'+m.group(1)); continue
    m=re.search(r'(?:MOV|ORR) (X\d+), (?:XZR, )?#(0x[0-9a-f]+|\d+)',line)
    if m: items.append('I:%s=%s'%(m.group(1),m.group(2))); continue
    m=re.search(r'CMP \w+, #(0x[0-9a-f]+)',line)
    if m: items.append('CMP:'+m.group(1)); continue
    m=re.search(r'MOVK (X\d+), #(0x[0-9a-f]+), LSL #(\d+)',line)
    if m: items.append('K:%s=%s<<%s'%m.groups())
flush()
