# Folio 1.7.x web changes over 1.6.9 (the Windows host is now rebuilt from source):
# - 1.7.1: Create PDF from Word copes with empty lists (no comments, notes or headings).
# - Save warns when the file on disk was changed since Folio opened it (fix/diskcheck.js).
# usage: patch170.py index-1.6.9.js diskcheck.js out.js
import sys
src, addon, out = sys.argv[1], sys.argv[2], sys.argv[3]
s = open(src, encoding='utf-8').read()
def rep(a, b):
    global s
    assert s.count(a) == 1, (s.count(a), a[:90])
    s = s.replace(a, b)
# remember each file's stamp when it's read and after Folio writes it
rep('async readFile(e){try{let t=await fetch(`/__folio/file?path=${encodeURIComponent(e)}`',
    'async readFile(e){await window.__folioStampRead?.(e,this);try{let t=await fetch(`/__folio/file?path=${encodeURIComponent(e)}`')
rep('await this.app.WriteCommit(n)}catch(e){throw await this.app.WriteAbort(n)',
    'await this.app.WriteCommit(n),await window.__folioStampRead?.(e,this)}catch(e){throw await this.app.WriteAbort(n)')
# the browser build's host (tests) does the same
rep('async readFile(e){let t=this.files.get(e);', 'async readFile(e){await window.__folioStampRead?.(e,this);let t=this.files.get(e);')
# Save over the opened file: ask first if it changed on disk meanwhile
rep('try{let t=await pt(`Saving ${W(r)}`,()=>e.writeTo(r,{flattenSignatures:jt.get().flattenSignatures}));',
    'if(r===e.path&&!t.as&&await window.__folioDiskChanged?.(r)){let d=await ct({title:`${W(r)} was changed by another program`,message:(0,I.createElement)(`p`,null,`Since Folio opened it, the file on disk has been changed (perhaps by another program, by OneDrive, or in another Folio window). Saving now replaces those changes with the version you see in Folio.`),ok:`Replace it`,extra:`Save a copy instead`});if(!d)return!1;if(d===`extra`)return jo(e,{as:!0})}'
    'try{let t=await pt(`Saving ${W(r)}`,()=>e.writeTo(r,{flattenSignatures:jt.get().flattenSignatures}));')
rep('async writeFile(e,t){if(this.files.set(e,t.slice()),', 'async writeFile(e,t){if(this.files.set(e,t.slice()),await window.__folioStampRead?.(e,this),')
rep('xa=`1.6.9`', 'xa=`1.7.1`')
# 1.7.1: Word results with an empty list (e.g. no comments) must not break
# Create PDF from Word ("t.comments is not iterable"). The host now always
# sends [] too; these guards are a second line of defence.
rep('for(let e of t.comments){', 'for(let e of t.comments??[]){')
rep('if(n.wordBookmarks&&t.wordBookmarks.length)', 'if(n.wordBookmarks&&t.wordBookmarks?.length)')
rep('if(n.notes){let e=0;for(let n of t.notes)', 'if(n.notes){let e=0;for(let n of t.notes??[])')
rep('for(let e of t.headings.map(', 'for(let e of (t.headings??[]).map(')
rep('u=[...s.warnings];if(n.comments&&s.comments.length)', 'u=[...s.warnings??[]];if(n.comments&&s.comments?.length)')
s = s + '\n' + open(addon, encoding='utf-8').read()
open(out, 'w', encoding='utf-8').write(s)
print('ok', len(s))
