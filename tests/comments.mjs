// Folio 1.7.2: Export comments to Word (.docx) and plain text.
// usage: node comments.mjs DIST proof.pdf OUTDIR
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
await page.addInitScript(() => { window.__folioSaveAs = async (n) => 'C:\\Users\\you\\Documents\\' + n; });
const P = 'C:\\Users\\you\\Documents\\proof.pdf';
const get = (p) => page.evaluate((p) => Array.from(window.__folioHost.files.get(p) ?? []), p);
try {
  await page.goto(`http://localhost:${server.address().port}/`);
  await page.waitForFunction(() => window.__folioHost && window.__folioApp);
  await page.evaluate(([b, p]) => { const s = atob(b); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); window.__folioHost.files.set(p, u); window.__folioHost.emitOpen([p]); }, [fs.readFileSync(PDF).toString('base64'), P]);
  await page.waitForFunction(() => document.querySelector('.tab.active')?.textContent.includes('proof'), null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  // the Comments panel has an Export button
  await page.click('.modes .mode:has-text("Comment")').catch(() => {});
  await page.waitForTimeout(800);
  const btn = await page.$('[data-testid="comments-export"]');
  check(!!btn, 'Export… button in the Comments panel');
  await btn.click();
  await page.waitForSelector('[data-testid="ec-dialog"]');
  await page.waitForTimeout(500);
  const count = await page.textContent('[data-testid="ec-count"]');
  console.log('count:', count);
  check(/^8 comments on 2 pages/.test(count), 'counts 8 comments (signature stamp, popup, link, reply and status not counted)');
  await page.screenshot({ path: path.join(OUT, 'export-dialog.png') });
  await page.uncheck('[data-testid="ec-shapes"]');
  await page.waitForTimeout(500);
  check(/^6 comments/.test(await page.textContent('[data-testid="ec-count"]')), 'without shapes and stamps: 6');
  await page.check('[data-testid="ec-shapes"]');
  await page.selectOption('[data-testid="ec-author"]', 'Bob Author');
  await page.waitForTimeout(500);
  check(/^4 comments/.test(await page.textContent('[data-testid="ec-count"]')), 'only Bob Author: 4');
  await page.selectOption('[data-testid="ec-author"]', '');
  await page.waitForTimeout(300);
  await page.click('[data-testid="ec-save"]');
  await page.waitForTimeout(2500);
  const docx = await get('C:\\Users\\you\\Documents\\proof (comments).docx');
  check(docx.length > 1000, `Word file saved (${docx.length} bytes)`);
  fs.writeFileSync(path.join(OUT, 'proof (comments).docx'), Uint8Array.from(docx));
  // the text version, from the main menu's function
  await page.evaluate(() => void window.__folioExportComments());
  await page.waitForSelector('[data-testid="ec-dialog"]');
  await page.selectOption('[data-testid="ec-format"]', 'txt');
  await page.click('[data-testid="ec-save"]');
  await page.waitForTimeout(2000);
  const txt = await get('C:\\Users\\you\\Documents\\proof (comments).txt');
  const t = new TextDecoder().decode(Uint8Array.from(txt));
  fs.writeFileSync(path.join(OUT, 'proof (comments).txt'), t);
  console.log(t);
  check(t.includes('Page 233 (PDF page 1)'), 'printed page numbers used');
  check(t.includes('Replace “teh” with “the”'), 'replace read from strike-out + caret');
  check(t.includes('Delete “mistake”'), 'delete');
  check(/Insert “new” at: .*extra ‸ word/.test(t), 'insert with the words around the caret');
  check(t.includes('Highlight “brown”: Is this the right colour?'), 'highlight with marked text');
  check(t.includes('λόγος') && t.includes('בְּרֵאשִׁית'), 'Greek and Hebrew kept');
  check(t.includes('Status: Accepted (Alice Editor)') && t.includes('Reply from Alice Editor'), 'reply and status');
  check(t.includes('Stamp (Approved)') && !t.includes('FolioSignature'), 'stamp named, signature left out');
  // with an unsaved change (a page deleted), the list follows the document as it is now
  await page.evaluate(() => { const d = window.__folioApp.active(); d.store.commit({ ...d.state, pages: d.state.pages.slice(1) }, 'test'); });
  check(await page.evaluate(() => window.__folioApp.active().dirty), 'unsaved change made');
  await page.evaluate(() => void window.__folioExportComments());
  await page.waitForSelector('[data-testid="ec-dialog"]');
  await page.waitForTimeout(500);
  check(/^4 comments on 1 page/.test(await page.textContent('[data-testid="ec-count"]')), 'unsaved document: only the remaining page\'s 4 comments');
  await page.click('[data-testid="ec-dialog"] button:has-text("Cancel")');
  check(errors.length === 0, 'no page errors ' + errors.join(' | '));
} catch (e) {
  await page.screenshot({ path: path.join(OUT, 'fail.png') });
  console.log('FAIL', e.message, errors.slice(0, 5));
  process.exitCode = 1;
}
await browser.close(); server.close();
