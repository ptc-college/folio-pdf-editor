// Folio 1.7.8: Save as a Word document. Saves the PDF as .docx and checks it: footnotes all linked,
// the Word file's parts are well-formed XML, and (optionally) at least MIN footnotes.
// usage: node word178.mjs DIST some.pdf OUTDIR NAME [MIN]

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
const [DIST, RTR, OUT] = process.argv.slice(2);
import pw from '/opt/node-tools/node_modules/playwright/index.js'; const { chromium } = pw;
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
const [,,,,, NAME] = process.argv;
await start();
await open(RTR, 'In.pdf');
await page.evaluate(() => { window.__folioSaveAs = async (n) => 'C:\\Users\\you\\Documents\\' + n; });
await page.click('[data-testid=app-menu]');
await page.click('[data-testid=menu-word]');
await page.waitForSelector('[data-testid=w2-dialog]');
await page.click('[data-testid=w2-save]');
for (let k = 0; k < 120; k++) { if (await page.evaluate(() => [...window.__folioHost.files.keys()].some((k) => k.endsWith('.docx')))) break; await page.waitForTimeout(1000); }
await page.waitForTimeout(1000);
const k = await page.evaluate(() => [...window.__folioHost.files.keys()].find((k) => k.endsWith('.docx')));
console.log('made', k, JSON.stringify(await page.evaluate(() => { const r = window.__folioLastWord; return r && { ...r, bytes: r.bytes.length }; })));
if (k) fs.writeFileSync(OUT + '/' + (NAME || 'out') + '.docx', await get(k));
const r = await page.evaluate(() => window.__folioLastWord && { ...window.__folioLastWord, bytes: 0 });
check(!!k, 'a .docx was saved');
check(r && r.notes === r.refs, `every footnote is linked from the text (${r?.notes} notes, ${r?.refs} links)`);
const MIN = Number(process.argv[6] || 0);
check(!MIN || r.notes >= MIN, `at least ${MIN} footnotes`);
const x = sh('python3', ['-c', 'import zipfile,sys\nfrom xml.dom import minidom\nz=zipfile.ZipFile(sys.argv[1])\n[minidom.parseString(z.read(n)) for n in z.namelist() if n.endswith((".xml",".rels"))]\nprint("xml ok")', OUT + '/' + (NAME || 'out') + '.docx']);
check(/xml ok/.test(x), 'the Word file is well-formed: ' + x.trim().slice(-120));
check(!errors.length, 'no page errors ' + JSON.stringify(errors.slice(0, 3)));
console.log(fails ? fails + ' FAILED' : 'all passed');
await browser.close(); server.close();
