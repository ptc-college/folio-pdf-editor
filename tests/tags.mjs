// Folio 1.7.7: a Word-made (hybrid) PDF keeps its tag tree after an edit and a save.
// usage: node tags.mjs DIST word-made.pdf OUTDIR FIND REPLACE
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import pw from '/opt/node-tools/node_modules/playwright/index.js'; const { chromium } = pw;
const [DIST, JUNK, OUT, WORD1, WORD2] = process.argv.slice(2);
fs.mkdirSync(OUT, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
const server = http.createServer((req, res) => {
  const p = path.join(DIST, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  if (!fs.existsSync(p)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': types[path.extname(p)] ?? 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
}).listen(0);
let fails = 0;
const check = (c, m) => { if (!c) { fails++; console.log('FAIL', m); } else console.log('ok -', m); };
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1400, height: 950 }, hasTouch: true });
const page = await ctx.newPage();
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
page.on('dialog', (d) => d.dismiss());
const URL = `http://localhost:${server.address().port}/`;
const D = 'C:\\Users\\you\\Documents\\';
const start = async () => { await page.goto(URL); await page.waitForFunction(() => window.__folioHost && window.__folioApp); };
const put = (file, p) => page.evaluate(([b, p]) => { const s = atob(b); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); window.__folioHost.files.set(p, u); }, [fs.readFileSync(file).toString('base64'), p]);
const open = async (file, name) => { await put(file, D + name); await page.evaluate((p) => window.__folioHost.emitOpen([p]), D + name); await page.waitForFunction((n) => window.__folioApp.active()?.name === n, name, { timeout: 60000 }); await page.waitForTimeout(1500); };
const get = async (p) => Buffer.from(await page.evaluate((p) => { const u = window.__folioHost.files.get(p); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); }, p), 'base64');
const keys = () => page.evaluate(() => [...window.__folioHost.files.keys()]);
const zoom = () => page.evaluate(() => window.__folioApp.active().v.zoom);
const sh = (cmd, args) => { try { return execFileSync(cmd, args, { encoding: 'utf8' }); } catch (e) { return String(e.stdout ?? '') + String(e.stderr ?? ''); } };
const closeAll = async () => { await page.evaluate(async () => { for (const s of [...window.__folioApp.sessions.get()]) { s.dirty = false; } }); await start(); };

await start();
const cat = (f) => sh('python3', ['-c', `import pypdf,sys
r=pypdf.PdfReader(sys.argv[1]);c=r.trailer['/Root']
st=c.get('/StructTreeRoot')
n=0
def walk(o,d=0):
  global n
  o=o.get_object()
  if isinstance(o,list):
    for x in o: walk(x,d)
  elif hasattr(o,'get') and '/S' in o:
    n+=1; walk(o.get('/K',[]),d+1)
if st: walk(st.get_object().get('/K',[]))
pm=sum(1 for p in r.pages if '/StructParents' in p)
print('tree' if st else 'none', n, 'elems', pm,'pages', c.get('/MarkInfo'), c.get('/Lang'))`, f]).trim();
console.log('original:', cat(JUNK));
await start();
await open(JUNK, 'J.pdf');
await page.evaluate(() => void window.__folioFindReplace());
await page.waitForSelector('[data-testid="fr-dialog"]');
await page.fill('[data-testid="fr-find"]', WORD1);
await page.fill('[data-testid="fr-repl"]', WORD2);
await page.waitForFunction(() => /found/.test(document.querySelector('[data-testid="fr-count"]')?.textContent ?? ''), null, { timeout: 120000 });
await page.click('[data-testid="fr-go"]');
await page.waitForTimeout(4000);
await page.keyboard.press('Escape');
await page.keyboard.press('Control+s');
await page.waitForTimeout(8000);
fs.writeFileSync(OUT + '/saved.pdf', await get(D + 'J.pdf'));
console.log('after edit+save:', cat(OUT + '/saved.pdf'));
console.log(errors.slice(0,5));
await browser.close(); server.close();
