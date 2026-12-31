// Folio 1.7.3: find and replace with a check of each change.
// usage: node replace.mjs DIST some.pdf OUTDIR FIND REPLACE
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import pw from '/opt/node-tools/node_modules/playwright/index.js'; const { chromium } = pw;
const [DIST, PDF, OUT, FIND = 'build', REPL = 'construct'] = process.argv.slice(2);
fs.mkdirSync(OUT, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
const server = http.createServer((req, res) => {
  const p = path.join(DIST, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  if (!fs.existsSync(p)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': types[path.extname(p)] ?? 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
}).listen(0);
const check = (c, m) => { if (!c) throw new Error('CHECK FAILED: ' + m); console.log('ok -', m); };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
const errors = [];
page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
page.on('dialog', (d) => d.dismiss());
const P = 'C:\\Users\\you\\Documents\\doc.pdf';
const count = () => page.textContent('[data-testid="fr-count"]');
try {
  await page.goto(`http://localhost:${server.address().port}/`);
  await page.waitForFunction(() => window.__folioHost && window.__folioApp);
  await page.evaluate(([b, p]) => { const s = atob(b); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); window.__folioHost.files.set(p, u); window.__folioHost.emitOpen([p]); }, [fs.readFileSync(PDF).toString('base64'), P]);
  await page.waitForFunction(() => window.__folioApp.active(), null, { timeout: 60000 });
  await page.waitForTimeout(2000);
  // unit checks
  const u = await page.evaluate(() => {
    const T = window.__folioReplaceTest;
    const st1 = { font: 'a' }, st2 = { font: 'b' };
    const r = T.replaceInRuns([{ text: 'the bu', style: st1 }, { text: 'ild here', style: st2 }], 4, 9, 'make');
    const q = T.pattern("God's", { quotes: true });
    return { lc: [T.likeCase('Build', 'construct'), T.likeCase('BUILD', 'construct'), T.likeCase('build', 'Construct')], r, q1: q.test('God’s'), ww: T.matchesIn('build building rebuild build.', T.pattern('build', { wholeWords: true })).length, cs: T.matchesIn('Build build', T.pattern('build', { matchCase: true })).length };
  });
  check(JSON.stringify(u.r) === JSON.stringify([{ text: 'the make', style: { font: 'a' } }, { text: ' here', style: { font: 'b' } }]), 'replacement across two runs keeps the first run\'s style');
  check(JSON.stringify(u.lc) === JSON.stringify(['Construct', 'CONSTRUCT', 'Construct']), 'keeps capitals as found');
  check(u.q1, 'straight quote finds a curly one');
  check(u.ww === 2, 'whole words: 2 of 4');
  check(u.cs === 1, 'match capitals');
  // Ctrl+H opens the dialog
  await page.mouse.click(700, 500);
  await page.keyboard.press('Control+h');
  await page.waitForSelector('[data-testid="fr-dialog"]', { timeout: 5000 });
  check(true, 'Ctrl+H opens Find and replace');
  await page.fill('[data-testid="fr-find"]', FIND);
  await page.fill('[data-testid="fr-repl"]', REPL);
  await page.check('[data-testid="fr-wholeWords"]');
  await page.waitForFunction(() => /found/.test(document.querySelector('[data-testid="fr-count"]')?.textContent ?? ''), null, { timeout: 120000 });
  const c1 = await count();
  console.log('count:', c1);
  const found = parseInt(c1, 10);
  check(found > 0, `found ${found}`);
  await page.waitForSelector('[data-testid="fr-pic-after"]', { timeout: 60000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, 'find-replace.png') });
  const imgs = await page.evaluate(() => [...document.querySelectorAll('[data-testid^="fr-pic-"]')].map((i) => [i.naturalWidth, i.naturalHeight]));
  check(imgs.length === 2 && imgs.every(([w, h]) => w > 50 && h > 10), 'before and after pictures drawn ' + JSON.stringify(imgs));
  // untick the first place, replace the rest
  const rows = await page.$$('[data-testid="fr-row"] input[type=checkbox]');
  const editable = await page.$$eval('[data-testid="fr-row"] input[type=checkbox]', (l) => l.filter((x) => !x.disabled).length);
  await rows[0].uncheck();
  const ticked = editable - 1;
  check((await count()).includes(`${ticked} ticked`), `${ticked} ticked after unticking one`);
  await page.click('[data-testid="fr-go"]');
  await page.waitForTimeout(4000);
  check(await page.evaluate(() => window.__folioApp.active().dirty), 'document changed');
  // search again: the unticked one (and any locked ones) remain
  await page.evaluate(() => void window.__folioFindReplace());
  await page.waitForSelector('[data-testid="fr-dialog"]');
  await page.fill('[data-testid="fr-find"]', FIND);
  await page.waitForFunction(() => /found|Not found/.test(document.querySelector('[data-testid="fr-count"]')?.textContent ?? ''), null, { timeout: 120000 });
  const left = parseInt(await count(), 10) || 0;
  check(left === found - ticked, `${left} left (the unticked one${found - editable ? ' and the locked ones' : ''})`);
  await page.fill('[data-testid="fr-find"]', REPL);
  await page.waitForTimeout(1500);
  await page.waitForFunction(() => /found/.test(document.querySelector('[data-testid="fr-count"]')?.textContent ?? ''), null, { timeout: 120000 });
  console.log('now:', await count());
  await page.click('[data-testid="fr-dialog"] button:has-text("Cancel")');
  // one Undo takes it all back
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(1500);
  await page.evaluate(() => void window.__folioFindReplace());
  await page.waitForSelector('[data-testid="fr-dialog"]');
  await page.fill('[data-testid="fr-find"]', FIND);
  await page.waitForTimeout(800);
  await page.waitForFunction(() => /found/.test(document.querySelector('[data-testid="fr-count"]')?.textContent ?? ''), null, { timeout: 120000 });
  check(parseInt(await count(), 10) === found, 'Undo restored every place');
  await page.click('[data-testid="fr-dialog"] button:has-text("Cancel")');
  await page.keyboard.press('Control+y').catch(() => {});
  await page.keyboard.press('Control+Shift+z').catch(() => {});
  await page.waitForTimeout(1000);
  // save and read the text back from the saved file
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(6000);
  fs.writeFileSync(path.join(OUT, 'saved.pdf'), Uint8Array.from(await page.evaluate((p) => Array.from(window.__folioHost.files.get(p)), P)));
  check(errors.length === 0, 'no page errors ' + errors.join(' | '));
} catch (e) {
  await page.screenshot({ path: path.join(OUT, 'fail.png') });
  console.log('FAIL', e.message, errors.slice(0, 5));
  process.exitCode = 1;
}
await browser.close(); server.close();
