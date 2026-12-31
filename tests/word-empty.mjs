// Folio 1.7.1: Create PDF from Word works when Word reports no comments, notes or headings,
// whether the lists come back empty ([]) or missing (null, as 1.7.0's Windows part sent them).
// usage: node word-empty.mjs DIST some.pdf some.docx OUTDIR [null|empty]
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import pw from '/opt/node-tools/node_modules/playwright/index.js'; const { chromium } = pw;

const [DIST, PDF, DOCX, OUT, MODE = 'null'] = process.argv.slice(2);
fs.mkdirSync(OUT, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm' };
const server = http.createServer((req, res) => {
  const p = path.join(DIST, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  if (!fs.existsSync(p)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': types[path.extname(p)] ?? 'application/octet-stream' });
  fs.createReadStream(p).pipe(res);
}).listen(0);
const port = server.address().port;
const check = (c, m) => {
  if (!c) throw new Error('CHECK FAILED: ' + m);
  console.log('ok -', m);
};
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1400, height: 1000 } });
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
const dialogs = [];
page.on('dialog', (d) => { dialogs.push(d.type() + ': ' + d.message().slice(0, 160).replace(/\n+/g, ' / ')); d.dismiss(); });
await page.goto(`http://localhost:${port}/`);
await page.waitForFunction(() => window.__folioHost && window.__folioApp);
const put = async (file, p) => {
  const b64 = fs.readFileSync(file).toString('base64');
  await page.evaluate(([b, p]) => {
    const s = atob(b);
    const u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    window.__folioHost.files.set(p, u);
  }, [b64, p]);
};
const fonts = [];
const FF = (process.env.FONTS ?? '').split(',').filter(Boolean);
for (const f of FF) {
  const [file, family, style] = f.split('|');
  const p = 'C:\\Windows\\Fonts\\' + path.basename(file);
  await put(file, p);
  fonts.push({ family, bold: /b/.test(style), italic: /i/.test(style), path: p, face: 0 });
}
if (process.env.ADOBE) {
  // Adobe Fonts as Creative Cloud keeps them: numbered files and a list, outside Windows' fonts
  const dir = 'C:\\Users\\you\\AppData\\Roaming\\Adobe\\CoreSync\\plugins\\livetype';
  let xml = '<?xml version="1.0"?><typekitSyncState><state>ok</state><fonts>';
  process.env.ADOBE.split(',').forEach((f, i) => {
    const [file, family, variation] = f.split('|');
    xml += `<font><url>https://x/${i}</url><id>${17000 + i}</id><properties><fullName>${family} ${variation}</fullName><familyName>${family}</familyName><variationName>${variation}</variationName><installState>OS</installState></properties></font>`;
  });
  xml += '</fonts></typekitSyncState>';
  fs.writeFileSync(OUT + '/entitlements.xml', xml);
  await put(OUT + '/entitlements.xml', dir + '\\c\\entitlements.xml');
  let i = 0;
  for (const f of process.env.ADOBE.split(',')) await put(f.split('|')[0], dir + '\\r\\' + (17000 + i++));
}
await page.evaluate(([fonts, b64, MODE]) => {
  window.__folioFonts = fonts;
  window.__folioWord = { convert: async () => ({ pdf: 'C:\\Temp\\folio-1.pdf', pdfB64: b64, version: '16.0', headings: L, notes: L, comments: L, wordBookmarks: L, warnings: L }) };
  var L = MODE === 'null' ? null : [];
}, [fonts, fs.readFileSync(PDF).toString('base64'), MODE]);
const docx = 'C:\\Users\\you\\Documents\\Junkpdftext.docx';
await put(DOCX, docx);
const t0 = Date.now();
await page.evaluate((p) => window.__folioHost.emitOpen([p]), docx);
await page.waitForSelector('[data-testid="word-dialog"]');
await page.selectOption('[data-testid="ps-preset"]', 'high');
if (process.env.SHOT) {
  await page.click('text=Advanced settings');
  await page.waitForSelector('.ffl-open');
  await page.$eval('.ffl-open', (b) => b.scrollIntoView());
  await page.screenshot({ path: OUT + '/adv.png' });
  const btn = await page.$('.ffl-open');
  console.log('font list button:', !!btn);
  if (btn) {
    await btn.click();
    await page.waitForSelector('.ffl tbody tr td:not(.muted)');
    await page.fill('.ffl input[type=search]', 'arno');
    await page.screenshot({ path: OUT + '/fontlist.png' });
    await page.click('.ffl .close');
  } else await page.screenshot({ path: OUT + '/dialog.png' });
}

await page.click('[data-testid="word-go"]');
await page.waitForSelector('[role="dialog"][aria-label^="Created"]', { timeout: 300000 });
const report = await page.textContent('[role="dialog"][aria-label^="Created"]');
console.log('report:', report.slice(0, 600));
const out = await page.evaluate(() => Array.from(window.__folioHost.files.get('C:\\Users\\you\\Documents\\Junkpdftext.pdf')));
fs.writeFileSync(OUT + '/Junkpdftext.pdf', Uint8Array.from(out));
check(out.length > 100 && String.fromCharCode(...out.slice(0, 4)) === "%PDF", `the PDF was made (${MODE} lists)`);
check(!/not iterable|null/i.test(report), 'no error in the report');
if (process.env.EXPECT) check(new RegExp(process.env.EXPECT).test(report), 'the report says: ' + process.env.EXPECT);
console.log('dialogs:', dialogs);
check(errors.length === 0, 'no console errors ' + JSON.stringify(errors));
await browser.close();
server.close();
