// Folio 1.7.4: Make a booklet. Saves booklets of a test PDF with the options given as JSON.
// usage: node booklet.mjs DIST some.pdf OUTDIR '[{"name":"a","opts":{...}}, ...]'
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import pw from '/opt/node-tools/node_modules/playwright/index.js'; const { chromium } = pw;
const [DIST, PDF, OUT, RUNS] = process.argv.slice(2);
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
await page.addInitScript(() => { window.__folioSaveAs = async (n) => 'C:\\Users\\you\\Documents\\' + (window.__bkName || n); });
const P = 'C:\\Users\\you\\Documents\\doc.pdf';
try {
  await page.goto(`http://localhost:${server.address().port}/`);
  await page.waitForFunction(() => window.__folioHost && window.__folioApp);
  await page.evaluate(([b, p]) => { const s = atob(b); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); window.__folioHost.files.set(p, u); window.__folioHost.emitOpen([p]); }, [fs.readFileSync(PDF).toString('base64'), P]);
  await page.waitForFunction(() => window.__folioApp.active(), null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  const imp = await page.evaluate(() => window.__folioBookletTest.imposition(6).map((s) => [s.front, s.back]));
  check(JSON.stringify(imp) === JSON.stringify([[[null, 0], [1, null]], [[5, 2], [3, 4]]]), '6 pages: sheet 1 = blank|1, 2|blank; sheet 2 = 6|3, 4|5 ' + JSON.stringify(imp));
  const rtl = await page.evaluate(() => window.__folioBookletTest.imposition(4, { rtl: true }).map((s) => [s.front, s.back]));
  check(JSON.stringify(rtl) === JSON.stringify([[[0, 3], [2, 1]]]), 'right-to-left: 1|4, 3|2');
  const back = await page.evaluate(() => window.__folioBookletTest.imposition(6, { keepBack: true }).map((s) => [s.front, s.back]));
  check(JSON.stringify(back) === JSON.stringify([[[5, 0], [1, null]], [[null, 2], [3, 4]]]), 'keep back cover: last page stays last');
  const sec = await page.evaluate(() => window.__folioBookletTest.imposition(16, { perSection: 2 }).map((s) => [s.front, s.back]));
  check(JSON.stringify(sec[0]) === JSON.stringify([[7, 0], [1, 6]]) && JSON.stringify(sec[2]) === JSON.stringify([[15, 8], [9, 14]]), 'sections of 2 sheets: each section folded on its own');
  for (const r of JSON.parse(RUNS)) {
    await page.evaluate((n) => { window.__bkName = n + '.pdf'; localStorage.removeItem('folio.booklet'); }, r.name);
    await page.evaluate((o) => localStorage.setItem('folio.booklet', JSON.stringify(o)), r.opts);
    await page.evaluate(() => void window.__folioBooklet());
    await page.waitForSelector('[data-testid="bk-dialog"]');
    if (r.shot) await page.screenshot({ path: path.join(OUT, 'booklet-dialog.png') });
    console.log('summary:', await page.textContent('[data-testid="bk-summary"]'));
    await page.click('[data-testid="bk-save"]');
    await page.waitForTimeout(3000);
    const b = await page.evaluate((n) => Array.from(window.__folioHost.files.get('C:\\Users\\you\\Documents\\' + n + '.pdf') ?? []), r.name);
    check(b.length > 500, `${r.name}.pdf saved (${b.length} bytes)`);
    fs.writeFileSync(path.join(OUT, r.name + '.pdf'), Uint8Array.from(b));
  }
  check(errors.length === 0, 'no page errors ' + errors.join(' | '));
} catch (e) {
  await page.screenshot({ path: path.join(OUT, 'fail.png') });
  console.log('FAIL', e.message, errors.slice(0, 5));
  process.exitCode = 1;
}
await browser.close(); server.close();
