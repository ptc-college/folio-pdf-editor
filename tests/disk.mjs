// Folio 1.7.0: Save warns when the file changed on disk since it was opened.
// usage: node disk.mjs DIST PDF OUTDIR
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import pw from '/opt/node-tools/node_modules/playwright/index.js'; const { chromium } = pw;
const [DIST, PDF, OUT] = process.argv.slice(2);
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
await page.addInitScript(() => {
  // stamp = length + simple checksum of the mock file
  window.__folioStamp = async (p) => { const u = window.__folioHost.files.get(p); if (!u) return ''; let h = 0; for (let i = 0; i < u.length; i += 7) h = (h * 31 + u[i]) | 0; return u.length + ':' + h; };
  window.__folioSaveAs = async (n) => 'C:\\Users\\you\\Documents\\copy-' + n;
});
const P = 'C:\\Users\\you\\Documents\\links.pdf';
const saveAndSee = async () => {
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(2500);
  return page.evaluate(() => document.body.innerText.includes('was changed by another program'));
};
const rotate = () => page.evaluate(() => { const d = window.__folioApp.active(); return d; });
try {
  await page.goto(`http://localhost:${server.address().port}/`);
  await page.waitForFunction(() => window.__folioHost && window.__folioApp);
  await page.evaluate(([b, p]) => { const s = atob(b); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); window.__folioHost.files.set(p, u); window.__folioHost.emitOpen([p]); }, [fs.readFileSync(PDF).toString('base64'), P]);
  await page.waitForFunction(() => document.querySelector('.tab.active')?.textContent.includes('links'), null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  // an edit: rotate the first page from the Pages mode
  const edit = async () => { await page.click('.modes .mode:has-text("Pages")'); await page.waitForTimeout(500); await page.keyboard.press('Control+a').catch(() => {}); const b = page.locator('button[data-tip*="Rotate"], button:has-text("Rotate")').first(); await b.click(); await page.waitForTimeout(800); };
  await edit();
  check(await page.evaluate(() => window.__folioApp.active().dirty), 'document has an unsaved change');
  check(!(await saveAndSee()), 'plain save: no warning');
  check(!(await page.evaluate(() => window.__folioApp.active().dirty)), 'saved');
  await edit();
  check(!(await saveAndSee()), 'second save after Folio\'s own save: still no warning');
  // another program changes the file
  await page.evaluate((p) => { const u = window.__folioHost.files.get(p); const v = new Uint8Array(u.length + 10); v.set(u); window.__folioHost.files.set(p, v); }, P);
  const before = await page.evaluate((p) => window.__folioHost.files.get(p).length, P);
  await edit();
  check(await saveAndSee(), 'warning shown after an outside change');
  await page.screenshot({ path: path.join(OUT, 'disk-warning.png') });
  await page.click('.modal button:has-text("Cancel"), [role=dialog] button:has-text("Cancel")');
  await page.waitForTimeout(500);
  check(await page.evaluate((p) => window.__folioHost.files.get(p).length, P) === before, 'Cancel left the changed file alone');
  check(await saveAndSee(), 'asks again');
  await page.click('button:has-text("Save a copy instead")');
  await page.waitForTimeout(2500);
  check(await page.evaluate(() => [...window.__folioHost.files.keys()].some((k) => k.includes('copy-'))), 'Save a copy instead saved a copy');
  check(await page.evaluate((p) => window.__folioHost.files.get(p).length, P) === before, 'original untouched');
  check(errors.length === 0, 'no page errors ' + errors.join(' | '));
} catch (e) {
  await page.screenshot({ path: path.join(OUT, 'fail.png') });
  console.log('FAIL', e.message, errors.slice(0, 5));
  process.exitCode = 1;
}
await browser.close(); server.close();
