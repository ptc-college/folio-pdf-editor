// End-to-end certificate signing in the browser build, with the real Go
// host signing code behind window.__folioSigning (served by TestSignServer).
// usage: node sign.mjs DIST PDF OUTDIR ADDR
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import pw from '/opt/node-tools/node_modules/playwright/index.js'; const { chromium } = pw;
const [DIST, PDF, OUT, ADDR] = process.argv.slice(2);
fs.mkdirSync(OUT, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
const server = http.createServer((req, res) => {
  const p = path.join(DIST, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  if (!fs.existsSync(p)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': types[path.extname(p)] ?? 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
}).listen(0);
const check = (c, m) => { if (!c) throw new Error('CHECK FAILED: ' + m); console.log('ok -', m); };
const go = async (ep, body) => { const r = await fetch(`http://${ADDR}/${ep}`, { method: 'POST', body: JSON.stringify(body ?? {}) }); const t = await r.text(); if (!r.ok) throw new Error(t.trim()); return JSON.parse(t); };
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push('pageerror ' + e.message));
page.on('dialog', (d) => d.dismiss());
await page.exposeFunction('__goHost', async (ep, body) => JSON.stringify(await go(ep, body)));
await page.addInitScript(() => {
  const call = async (ep, b) => JSON.parse(await window.__goHost(ep, b));
  window.__folioSigning = {
    list: () => call('list'),
    create: (name, email, org) => call('create', { Name: name, Email: email, Org: org }),
    sign: (id, digest, timestamp) => call('sign', { ID: id, Digest: digest, Timestamp: !!timestamp }),
    check: (file, byteRange, contents) => call('check', { File: file, ByteRange: byteRange, Contents: contents }),
  };
  window.__folioSaveAs = async (n) => 'C:\\Users\\you\\Documents\\' + n;
});
try {
  await page.goto(`http://localhost:${server.address().port}/`);
  await page.waitForFunction(() => window.__folioHost && window.__folioApp);
  const P = 'C:\\Users\\you\\Documents\\links.pdf';
  await page.evaluate(([b, p]) => { const s = atob(b); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); window.__folioHost.files.set(p, u); window.__folioHost.emitOpen([p]); }, [fs.readFileSync(PDF).toString('base64'), P]);
  await page.waitForFunction(() => document.querySelector('.tab.active')?.textContent.includes('links'), null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.click('.modes .mode:has-text("Sign")');
  await page.click('[data-testid=sign-certificate]');
  await page.waitForTimeout(500);
  const canv = page.locator('canvas');
  let bb = null;
  for (let i = 0; i < (await canv.count()); i++) { const b = await canv.nth(i).boundingBox(); if (b && b.width > 300 && b.y < 500 && b.y + b.height > 500) { bb = b; break; } }
  check(bb, 'found a page on screen');
  await page.mouse.move(bb.x + 100, bb.y + 300); await page.mouse.down(); await page.mouse.move(bb.x + 300, bb.y + 360, { steps: 6 }); await page.mouse.up();
  await page.waitForSelector('[data-testid=digital-sign-dialog]', { timeout: 10000 });
  check(true, 'certificate dialog opened');
  await page.click('[data-testid=ds-new]');
  await page.waitForSelector('[data-testid=create-id-dialog]');
  await page.fill('#ci-n', 'Test Signer');
  await page.click('[data-testid=create-id-go]');
  await page.waitForFunction(() => document.querySelector('[data-testid=ds-id]')?.value?.startsWith('id'), null, { timeout: 20000 });
  check(true, 'Digital ID made by the Go host and selected');
  const ts = await page.locator('[data-testid=digital-sign-dialog] input[type=checkbox]').count();
  for (let i = 0; i < ts; i++) { const c = page.locator('[data-testid=digital-sign-dialog] input[type=checkbox]').nth(i); const lab = await c.evaluate((e) => e.closest('label')?.textContent ?? ''); if (/timestamp/i.test(lab)) { if (!(await c.isChecked()) !== !process.env.WANT_TS) await c.click(); } }
  await page.fill('[data-testid=ds-reason]', 'I approve this document');
  await page.click('[data-testid=digital-sign-go]');
  await page.waitForSelector('[data-testid=signature-status]', { timeout: 60000 });
  const saved = await page.evaluate(() => [...window.__folioHost.files.keys()]);
  console.log('files', saved);
  const out = saved.find((k) => k !== P) ?? P;
  const b64 = await page.evaluate((k) => { const u = window.__folioHost.files.get(k); let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return btoa(s); }, out);
  fs.writeFileSync(path.join(OUT, 'signed.pdf'), Buffer.from(b64, 'base64'));
  check(b64.length > 1000, 'signed PDF saved');
  await page.waitForSelector('[data-testid=signature-status]', { timeout: 60000 });
  await page.waitForFunction(() => !/checking/.test(document.querySelector('[data-testid=signature-status]')?.textContent ?? 'checking'), null, { timeout: 60000 });
  const st = await page.textContent('[data-testid=signature-status]');
  console.log('status:', st);
  check(/Signed/.test(st) && !/problem/i.test(st), 'Folio checks the saved signature with the Go host: ' + st);
  await page.click('[data-testid=signature-status]');
  await page.waitForSelector('[data-testid=sigrow]');
  const row = await page.textContent('[data-testid=sigrow]');
  console.log('row:', row);
  check(/Test Signer/.test(row), 'signature list names the signer');
  await page.screenshot({ path: path.join(OUT, 'sigrow.png') });
} catch (e) {
  await page.screenshot({ path: path.join(OUT, 'fail.png') });
  console.log('FAIL', e.message, errors.slice(0, 5));
  process.exitCode = 1;
}
await browser.close(); server.close();
