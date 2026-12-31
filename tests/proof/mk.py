from reportlab.pdfgen import canvas
from reportlab.pdfbase.pdfmetrics import stringWidth
from pypdf import PdfReader, PdfWriter
from pypdf.generic import *
F='Times-Roman'; S=12
c=canvas.Canvas('base.pdf',pagesize=(432,648))
lines=[["The quick brown fox jumps over teh lazy dog.","Second line of the proof with a mistake here."],
       ["Page two begins with this sentence.","Another line that needs an extra word inserted."]]
pos={}
for p,ls in enumerate(lines):
    y=560
    for l in ls:
        c.setFont(F,S); c.drawString(50,y,l)
        x=50
        for w in l.split(' '):
            pos[(p,w)]=(x,y,x+stringWidth(w,F,S),y+S*0.9)
            x+=stringWidth(w+' ',F,S)
        y-=30
    c.showPage()
c.save()
r=PdfReader('base.pdf'); w=PdfWriter(); w.append(r)
def s(t): return TextStringObject(t)
def quad(b): x0,y0,x1,y1=b; y0-=2; return ArrayObject([FloatObject(v) for v in (x0,y1,x1,y1,x0,y0,x1,y0)])
def rect(b): return ArrayObject([FloatObject(v) for v in b])
def add(p,d):
    d=DictionaryObject({NameObject(k):v for k,v in d.items()})
    d[NameObject('/Type')]=NameObject('/Annot')
    ref=w._add_object(d)
    pg=w.pages[p]
    if '/Annots' not in pg: pg[NameObject('/Annots')]=ArrayObject()
    pg['/Annots'].append(ref); return ref
D=lambda t:s(t)
# page 0
b=pos[(0,'brown')]
add(0,{'/Subtype':NameObject('/Highlight'),'/Rect':rect(b),'/QuadPoints':quad(b),'/Contents':s('Is this the right colour?'),'/T':s('Alice Editor'),'/M':s("D:20261229101500+11'00'")})
b=pos[(0,'teh')]
so=add(0,{'/Subtype':NameObject('/StrikeOut'),'/Rect':rect(b),'/QuadPoints':quad(b),'/T':s('Alice Editor'),'/M':s("D:20261229101600+11'00'")})
add(0,{'/Subtype':NameObject('/Caret'),'/Rect':rect((b[2]-3,b[1]-4,b[2]+3,b[1]+4)),'/Contents':s('the'),'/T':s('Alice Editor'),'/IRT':so,'/RT':NameObject('/Group'),'/M':s("D:20261229101600+11'00'")})
# delete (strikeout alone) on line 2: "mistake"
b=pos[(0,'mistake')]
add(0,{'/Subtype':NameObject('/StrikeOut'),'/Rect':rect(b),'/QuadPoints':quad(b),'/T':s('Bob Author'),'/M':s("D:20261229111600+11'00'")})
# note with reply and status, Greek & Hebrew
n=add(0,{'/Subtype':NameObject('/Text'),'/Rect':rect((400,560,420,580)),'/Contents':s('Check λόγος and בְּרֵאשִׁית here'),'/T':s('Bob Author'),'/M':s("D:20261229120000+11'00'")})
add(0,{'/Subtype':NameObject('/Text'),'/Rect':rect((400,560,420,580)),'/Contents':s('Done, thanks'),'/T':s('Alice Editor'),'/IRT':n,'/M':s("D:20261229130000+11'00'")})
add(0,{'/Subtype':NameObject('/Text'),'/Rect':rect((400,560,420,580)),'/Contents':s('Accepted set by Alice Editor'),'/T':s('Alice Editor'),'/IRT':n,'/State':s('Accepted'),'/StateModel':s('Review'),'/M':s("D:20261229130100+11'00'")})
add(0,{'/Subtype':NameObject('/Popup'),'/Rect':rect((400,400,500,500)),'/Parent':n})
add(0,{'/Subtype':NameObject('/Link'),'/Rect':rect((50,50,100,60))})
# page 1: insert caret alone between "extra" and "word"
b=pos[(1,'extra')]
add(1,{'/Subtype':NameObject('/Caret'),'/Rect':rect((b[2]+0.5,b[1]-4,b[2]+6.5,b[1]+4)),'/Contents':s('new'),'/T':s('Alice Editor'),'/M':s("D:20261229140000+11'00'")})
add(1,{'/Subtype':NameObject('/FreeText'),'/Rect':rect((50,300,250,330)),'/Contents':s('Move this paragraph up'),'/T':s('Bob Author'),'/M':s("D:20261229150000+11'00'")})
add(1,{'/Subtype':NameObject('/Square'),'/Rect':rect((50,200,150,250)),'/T':s('Bob Author')})
add(1,{'/Subtype':NameObject('/Stamp'),'/Rect':rect((300,100,400,150)),'/Name':NameObject('/FolioSignature'),'/T':s('J')})
add(1,{'/Subtype':NameObject('/Stamp'),'/Rect':rect((300,200,400,250)),'/Name':NameObject('/SBApproved'),'/T':s('Alice Editor')})
# page labels: pages numbered from 233
w._root_object[NameObject('/PageLabels')]=DictionaryObject({NameObject('/Nums'):ArrayObject([NumberObject(0),DictionaryObject({NameObject('/S'):NameObject('/D'),NameObject('/St'):NumberObject(233)})])})
w.write('proof.pdf')
print('ok')
