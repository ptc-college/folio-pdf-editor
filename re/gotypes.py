import struct, sys, pefile
path=sys.argv[1]; want=sys.argv[2] if len(sys.argv)>2 else 'main.'
d=open(path,'rb').read(); pe=pefile.PE(path, fast_load=True); base=pe.OPTIONAL_HEADER.ImageBase
secs=[(base+s.VirtualAddress, s.PointerToRawData, max(s.SizeOfRawData,s.Misc_VirtualSize)) for s in pe.sections]
def off(va):
    for v,p,n in secs:
        if v<=va<v+n: return p+va-v
def u64(va): return struct.unpack_from('<Q',d,off(va))[0]
def i32(va): return struct.unpack_from('<i',d,off(va))[0]
pcoff=d.find(bytes([0xf1,0xff,0xff,0xff,0,0,4,8]))
pcva=None
for v,p,n in secs:
    if p<=pcoff<p+n: pcva=v+pcoff-p
md=None; pat=struct.pack('<Q',pcva); i=d.find(pat)
while i>=0:
    md=i; break
mdva=[v+md-p for v,p,n in secs if p<=md<p+n][0]
# moduledata fields (8-byte words). find types/etypes: after 'end' etc. Locate typelinks by scanning words.
W=[struct.unpack_from('<Q',d,md+8*k)[0] for k in range(80)]
# layout go1.24: 0 pcHeader,1-3 funcnametab,4-6 cutab,7-9 filetab,10-12 pctab,13-15 pclntable,16-18 ftab,19 findfunctab,20 minpc,21 maxpc,22 text,23 etext,24 noptrdata,25 enoptrdata,26 data,27 edata,28 bss,29 ebss,30 noptrbss,31 enoptrbss,32 covctrs,33 ecovctrs,34 end,35 gcdata,36 gcbss,37 types,38 etypes,39 rodata,40 gofunc,41-43 textsectmap,44-46 typelinks
types=W[37]; etypes=W[38]; tl,tln=W[44],W[45]
print('types',hex(types),hex(etypes),'typelinks',hex(tl),tln, file=sys.stderr)
def varint(o):
    x=0;s=0
    while True:
        b=d[o];o+=1;x|=(b&0x7f)<<s;s+=7
        if b<0x80: return x,o
def name_at(va):
    o=off(va); fl=d[o]; n,o2=varint(o+1); s=d[o2:o2+n].decode('utf-8','replace'); tag=''
    if fl&2:
        tn,o3=varint(o2+n); tag=d[o3:o3+tn].decode('utf-8','replace')
    return s,tag
def tname(tva):
    tflag=d[off(tva)+20]; nameoff=i32(tva+40); s,_=name_at(types+nameoff)
    return s[1:] if tflag&2 else s
seen=set()
def kind(tva): return d[off(tva)+23]&31
def show(tva):
    n=tname(tva)
    if not n.startswith(want) or n in seen: return
    seen.add(n)
    if kind(tva)==25:
        fptr=u64(tva+56); fl=u64(tva+64)
        print('type',n,'struct {')
        for k in range(fl):
            fa=fptr+24*k; fn,tag=name_at(u64(fa)); ft=u64(fa+8)
            print('   ',fn,tname(ft),('`'+tag+'`') if tag else '')
        print('}')
for k in range(tln):
    tva=types+struct.unpack_from('<i',d,off(tl)+4*k)[0]
    try:
        show(tva)
        # also look at pointer elem
        if kind(tva)==22: show(u64(tva+48))
    except Exception as e: pass

def functype(tva):
    tflag=d[off(tva)+20]
    inc,outc=struct.unpack_from('<HH',d,off(tva)+48)
    p=tva+56+(16 if tflag&1 else 0)
    ins=[tname(u64(p+8*k)) for k in range(inc)]
    outs=[tname(u64(p+8*(inc+k))) for k in range(outc&0x7fff)]
    return '(%s) (%s)'%(', '.join(ins),', '.join(outs))
if len(sys.argv)>3:
    for k in range(tln):
        tva=types+struct.unpack_from('<i',d,off(tl)+4*k)[0]
        try:
            if tname(tva)==sys.argv[3] and d[off(tva)+20]&1:
                u=tva+56 if kind(tva)==22 else None
                pkg,mc,xc,moff=struct.unpack_from('<iHHI',d,off(u))
                for m in range(mc):
                    nm,mt,ifn,tfn=struct.unpack_from('<iiii',d,off(u+moff+16*m))
                    print(name_at(types+nm)[0], functype(types+mt) if mt!=-1 else '?')
        except Exception as e: print('err',e)
