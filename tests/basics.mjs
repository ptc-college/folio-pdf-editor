// Folio 1.7.6: the everyday things J asked for since 1.0, checked again in one run
// (pinch zoom, sidebar remembered, bookmarks first, edits make no comments, passwords,
// fonts in Document properties, detect form fields, the grouped menu, Extract and Split
// of an RTR issue, and PDF settings changing picture resolution and compression).
// usage: node basics.mjs DIST RTR.pdf PREACHING.pdf IMG.pdf JUNK.pdf OUTDIR
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import pw from '/opt/node-tools/node_modules/playwright/index.js'; const { chromium } = pw;
const [DIST, RTR, PREACH, IMG, JUNK, OUT] = process.argv.slice(2);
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
await page.evaluate(() => localStorage.clear());
await start();

// ---- 1. pinch zoom: a touchpad pinch reaches the page as Ctrl + mouse wheel; a touch screen as two touches
await open(RTR, 'RTR 85-1.pdf');
const z0 = await zoom();
const vp = await page.locator('[data-testid=viewport]').boundingBox();
await page.mouse.move(vp.x + vp.width / 2, vp.y + vp.height / 2);
await page.keyboard.down('Control');
for (let i = 0; i < 6; i++) { await page.mouse.wheel(0, -40); await page.waitForTimeout(30); }
await page.keyboard.up('Control');
await page.waitForTimeout(400);
const z1 = await zoom();
check(z1 > z0 * 1.2, `touchpad pinch outwards zooms in (${Math.round(z0 * 100)}% -> ${Math.round(z1 * 100)}%)`);
await page.keyboard.down('Control');
for (let i = 0; i < 12; i++) { await page.mouse.wheel(0, 40); await page.waitForTimeout(30); }
await page.keyboard.up('Control');
await page.waitForTimeout(400);
const z2 = await zoom();
check(z2 < z1 * 0.8, `touchpad pinch inwards zooms out (-> ${Math.round(z2 * 100)}%)`);
check(await page.evaluate(() => Math.abs(window.visualViewport.scale - 1) < 1e-6 && document.documentElement.clientWidth > 1000), 'only the page zooms, not Folio\'s buttons and menus');
const cdp = await ctx.newCDPSession(page);
const cx = vp.x + vp.width / 2, cy = vp.y + vp.height / 2;
const touch = (type, d) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: cx - d, y: cy, id: 1 }, { x: cx + d, y: cy, id: 2 }] });
const z3 = await zoom();
await touch('touchStart', 40);
for (let d = 50; d <= 160; d += 10) { await touch('touchMove', d); await page.waitForTimeout(16); }
await touch('touchEnd');
await page.waitForTimeout(400);
const z4 = await zoom();
check(z4 > z3 * 1.5, `touch-screen pinch zooms in (${Math.round(z3 * 100)}% -> ${Math.round(z4 * 100)}%)`);

// ---- 2. bookmarks tab is first and chosen when a PDF has bookmarks
const tabs = await page.evaluate(() => [...document.querySelectorAll('.sidehead .tabsw button')].map((b) => b.textContent + (b.className.includes('on') ? '*' : '')));
check(tabs[0] === 'Bookmarks*', 'Bookmarks is the first tab, and open: ' + tabs.join(' '));

// ---- 3. the sidebar stays hidden (or shown) the next time Folio starts
await page.click('[data-testid=hide-sidebar]');
await page.waitForTimeout(500);
await start();
await open(RTR, 'RTR 85-1.pdf');
check(await page.locator('[data-testid=hide-sidebar]').count() === 0, 'sidebar still hidden after restarting');
await page.click('[data-testid=show-sidebar]');
await page.waitForTimeout(500);
await start();
await open(RTR, 'RTR 85-1.pdf');
check(await page.locator('[data-testid=hide-sidebar]').count() === 1, 'sidebar shown again after restarting');

// ---- 4. the menu: fold-outs, recent files, keyboard
await page.click('[data-testid=app-menu]');
await page.waitForTimeout(200);
const top = await page.evaluate(() => [...document.querySelectorAll('.menu:not(.submenu) > button')].map((b) => b.textContent.replace(/Ctrl.*/, '').trim()));
console.log('menu:', top.join(' | '));
check(top.length <= 18 && top.includes('Open recent') && top.includes('Pages') && top.includes('Printing checks'), `menu has ${top.length} rows, with fold-outs`);
await page.hover('[data-testid=menu-recent]');
await page.waitForTimeout(200);
const rec = await page.evaluate(() => [...document.querySelectorAll('.submenu button')].map((b) => b.textContent));
check(rec.some((r) => r.startsWith('RTR 85-1.pdf')), 'Open recent fold-out lists the file: ' + rec.join(' / ').slice(0, 120));
await page.screenshot({ path: OUT + '/menu-recent.png' });
await page.keyboard.press('Escape');
await page.click('[data-testid=app-menu]');
await page.waitForTimeout(200);
await page.focus('[data-testid=menu-pages]');
await page.keyboard.press('ArrowRight');
await page.waitForTimeout(200);
check(await page.evaluate(() => document.activeElement?.textContent) === 'Extract pages…', 'right arrow opens the Pages fold-out at Extract pages');
await page.keyboard.press('ArrowDown');
check(await page.evaluate(() => document.activeElement?.textContent) === 'Split into separate PDFs…', 'down arrow moves within the fold-out');
await page.keyboard.press('ArrowLeft');
await page.waitForTimeout(100);
check(await page.evaluate(() => document.activeElement?.textContent?.startsWith('Pages') && !document.querySelector('.submenu')), 'left arrow goes back');
await page.keyboard.press('Escape');

// ---- 5. Split an RTR issue: one file per article, and optionally one per book review
await page.click('[data-testid=app-menu]');
await page.hover('[data-testid=menu-pages]');
await page.click('[data-testid=menu-split]');
await page.waitForSelector('[data-testid=split-go]');
check(await page.isChecked('#sp-b'), 'Split starts at "At each top-level bookmark" for a PDF with bookmarks');
const foot = async () => page.textContent('.hint');
const insideRows = await page.evaluate(() => [...document.querySelectorAll('[data-testid=split-inside] label')].map((l) => l.textContent));
console.log('inside:', insideRows);
await page.locator('[data-testid=split-inside] label', { hasText: 'Book Reviews (5 parts)' }).locator('input').check();
await page.waitForTimeout(300);
await page.screenshot({ path: OUT + '/split.png' });
await page.click('[data-testid=split-go]');
await page.waitForTimeout(500);
await page.waitForFunction(() => !document.querySelector('.busy, .progress'), null, { timeout: 120000 }).catch(() => {});
await page.waitForTimeout(8000);
const parts = (await keys()).filter((k) => /RTR 85-1 - /.test(k)).sort();
console.log(parts.map((k) => k.split('\\').pop()));
check(parts.length === 9, `9 files: 3 articles, 5 book reviews, the index (got ${parts.length})`);
const pagesOf = async (k) => { const f = OUT + '/part.pdf'; fs.writeFileSync(f, await get(k)); return Number(/Pages:\s+(\d+)/.exec(sh('pdfinfo', [f]))?.[1]); };
const counts = {};
for (const k of parts) counts[k.split('\\').pop().replace('RTR 85-1 - ', '')] = await pagesOf(k);
console.log(counts);
check(counts['Do We Build Ruins to Bury Kings An Analysis of Job 3 14.pdf'] === 29 && counts['Same-Sex Desire as Desire for God.pdf'] === 19 && counts['Theological Ambiguity and Its Impact on Women Serving in Churches.pdf'] === 31, 'articles have 29, 19 and 31 pages');
const rv = Object.entries(counts).filter(([k]) => /REFORMERS|ISRAEL|UNION WITH|TRADITION|CHRISTOLOGY/.test(k));
check(rv.length === 5 && rv.reduce((a, [, v]) => a + v, 0) === 12, `five book reviews, ${rv.map(([, v]) => v).join('+')} = 12 pages`);
check(!parts.some((k) => /[?:*"<>|]/.test(k.split('\\').pop())), 'no characters Windows refuses in the file names');

// ---- 6. Extract pages from the menu, each page as its own file
await page.click('[data-testid=app-menu]');
await page.hover('[data-testid=menu-pages]');
await page.click('[data-testid=menu-extract]');
await page.waitForSelector('#ex-r');
await page.fill('#ex-r', '80-82');
await page.check('#ex-sep');
await page.evaluate(() => { window.__folioSaveAs = async (n) => 'C:\\Users\\you\\Documents\\' + n; });
const before = new Set(await keys());
await page.click('button.primary:has-text("Extract")');
await page.waitForTimeout(6000);
const ex = (await keys()).filter((k) => !before.has(k));
console.log('extract:', ex.map((k) => k.split('\\').pop()));
check(ex.length === 3, 'Extract pages 80-82 as separate files makes 3 files');
await page.screenshot({ path: OUT + '/after-extract.png' });

// ---- 7. Document properties lists the fonts
await page.keyboard.press('Control+d');
await page.waitForSelector('[data-testid=props-tab-fonts]');
await page.click('[data-testid=props-tab-fonts]');
await page.waitForTimeout(1500);
const fonts = await page.textContent('[data-testid=props-fonts]');
check(/Arno/i.test(fonts), 'Document properties lists the fonts (Arno Pro found)');
await page.keyboard.press('Escape');

// ---- 8. editing text adds no comments to the file
await start();
await open(RTR, 'RTR 85-1.pdf');
await page.evaluate(() => void window.__folioFindReplace());
await page.waitForSelector('[data-testid="fr-dialog"]');
await page.fill('[data-testid="fr-find"]', 'Abdelmalek');
await page.fill('[data-testid="fr-repl"]', 'Abdel-Malek');
await page.waitForFunction(() => /found/.test(document.querySelector('[data-testid="fr-count"]')?.textContent ?? ''), null, { timeout: 120000 });
await page.click('[data-testid="fr-go"]');
await page.waitForTimeout(4000);
await page.keyboard.press('Control+s');
await page.waitForTimeout(8000);
fs.writeFileSync(OUT + '/edited.pdf', await get(D + 'RTR 85-1.pdf'));
const annots = sh('python3', ['-c', 'import pypdf,sys;r=pypdf.PdfReader(sys.argv[1]);print(sum(len(p["/Annots"].get_object()) if "/Annots" in p else 0 for p in r.pages))', OUT + '/edited.pdf']).trim();
const orig = sh('python3', ['-c', 'import pypdf,sys;r=pypdf.PdfReader(sys.argv[1]);print(sum(len(p["/Annots"].get_object()) if "/Annots" in p else 0 for p in r.pages))', RTR]).trim();
check(annots === orig, `editing text added no comments (${orig} links/notes before, ${annots} after)`);
check(/Abdel-Malek/.test(sh('pdftotext', ['-f', '1', '-l', '1', OUT + '/edited.pdf', '-'])), 'the edited text is in the saved file');

// ---- 9. password protection: 256-bit AES
await page.evaluate(() => { const d = window.__folioApp.active(); void window.__folioX?.Gt?.(d); });
await page.click('[data-testid=app-menu]');
await page.click('.menu button:has-text("Password protection")');
await page.waitForSelector('[data-testid=security-dialog]');
await page.check('[data-testid=sec-use-open]');
await page.fill('[data-testid=sec-open-1]', 'Folio-test-1');
await page.fill('[data-testid=sec-open-2]', 'Folio-test-1');
await page.click('[data-testid=security-ok]');
await page.waitForTimeout(500);
await page.keyboard.press('Control+s');
await page.waitForTimeout(8000);
fs.writeFileSync(OUT + '/locked.pdf', await get(D + 'RTR 85-1.pdf'));
const enc = sh('pdfinfo', ['-upw', 'Folio-test-1', OUT + '/locked.pdf']);
check(/algorithm:AES-256/.test(enc) && /Pages:\s+92/.test(enc), 'saved with a password, 256-bit AES, opens with it: ' + (/Encrypted:.*/.exec(enc)?.[0] ?? ''));
const noPw = sh('pdfinfo', [OUT + '/locked.pdf']);
check(/Incorrect password|Command Line Error|Error/i.test(noPw), 'cannot be opened without the password');

// ---- 10. Detect fields on the Preaching Pathways form
await start();
await open(PREACH, 'Preaching.pdf');
await page.click('.modes .mode:has-text("Forms")');
await page.click('[data-testid=detect-fields]');
await page.waitForTimeout(6000);
const nf = await page.evaluate(() => Object.values(window.__folioApp.active().state.fields ?? {}).filter((f) => !f.deleted).length);
check(nf >= 14, `Detect fields made ${nf} fields on the Preaching Pathways form (14 in 1.3.0)`);

// ---- 11. PDF settings: the dialog's choices really change the saved pictures
await start();
await open(IMG, 'img.pdf');
await page.evaluate(() => { window.__folioSaveAs = async (n) => 'C:\\Users\\you\\Documents\\' + n; void window.__folioX.so(window.__folioApp.active()); });
await page.waitForSelector('[data-testid=ps-preset]');
await page.selectOption('[data-testid=ps-preset]', 'smallest');
await page.click('[data-testid=ps-save]');
await page.waitForTimeout(12000);
const small = (await keys()).find((k) => /\(small\)/.test(k));
check(!!small, 'Smallest file size copy saved: ' + small);
if (small) {
  fs.writeFileSync(OUT + '/small.pdf', await get(small));
  const L = sh('pdfimages', ['-list', OUT + '/small.pdf']);
  console.log(L);
  check(/600\s+450\s+rgb.*jpeg/.test(L) && /400\s+400\s+gray.*jpeg/.test(L), 'Smallest: pictures reduced to 100 ppi and stored as JPEG (colour and grey)');
  check(fs.statSync(OUT + '/small.pdf').size < fs.statSync(IMG).size / 50, `file ${Math.round(fs.statSync(IMG).size / 1024)} KB -> ${Math.round(fs.statSync(OUT + '/small.pdf').size / 1024)} KB`);
}

check(errors.filter((e) => !/favicon|ResizeObserver/.test(e)).length === 0, 'no page errors ' + errors.slice(0, 3).join(' | '));
await browser.close(); server.close();
console.log(fails ? `${fails} FAILED` : 'all ok');
process.exit(fails ? 1 : 0);
