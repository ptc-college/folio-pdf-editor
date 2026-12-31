// Folio 1.7.5: text set in an OpenType (.otf, PostScript outline) font is stored the standard
// way. Adds a line of text in the given .otf font to a PDF, saves, and writes the result.
// usage: node otf.mjs DIST plain.pdf font.otf "Family" OUTDIR
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import pw from '/opt/node-tools/node_modules/playwright/index.js'; const { chromium } = pw;
const [DIST, PDF, FONT, FAMILY, OUT] = process.argv.slice(2);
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
page.on('console', (m) => m.type() === 'warning' && /OpenType/.test(m.text()) && errors.push(m.text()));
page.on('dialog', (d) => d.dismiss());
const P = 'C:\\Users\\you\\Documents\\doc.pdf';
const FP = 'C:\\Users\\you\\AppData\\Local\\Microsoft\\Windows\\Fonts\\' + path.basename(FONT);
const put = (file, p) => page.evaluate(([b, p]) => { const s = atob(b); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); window.__folioHost.files.set(p, u); }, [fs.readFileSync(file).toString('base64'), p]);
try {
  await page.goto(`http://localhost:${server.address().port}/`);
  await page.waitForFunction(() => window.__folioHost && window.__folioApp);
  await put(FONT, FP);
  await page.evaluate(([fp, fam]) => { window.__folioFonts = [{ family: fam, bold: false, italic: false, path: fp, face: 0 }]; }, [FP, FAMILY]);
  await put(PDF, P);
  await page.evaluate((p) => window.__folioHost.emitOpen([p]), P);
  await page.waitForFunction(() => window.__folioApp.active(), null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  const r = await page.evaluate(async (fam) => {
    const x = window.__folioX, d = window.__folioApp.active();
    await x.sr();
    const fams = x.dr();
    const ent = x.ur(fam, false, false);
    if (!ent) return { fams };
    const st = { font: x.lr(ent), family: ent.family, bold: false, italic: false, generic: 'sans', size: 24, color: [0, 0, 0] };
    st.chain = x.hr(st);
    const p = d.state.pages[0];
    const edit = { id: 'otftest', kind: 'replace', remove: [], runs: [{ text: 'Futura in Folio: Äöü ffi “quotes” – 1234', style: st }], frame: { x: 72, y: 100, angle: 0, width: null, lineHeight: 30, align: 'left' } };
    await x._r(edit);
    const eng = await x.J();
    const lay = await eng.layoutEdit(p.src, p.index, edit);
    edit.quad = lay.quad;
    d.store.commit({ ...d.state, pages: d.state.pages.map((q, i) => (i ? q : { ...q, textEdits: [...(q.textEdits ?? []), edit] })) }, 'test');
    return { fams, missing: lay.missing, substituted: lay.substituted };
  }, FAMILY);
  console.log(JSON.stringify(r));
  check(r.fams.includes(FAMILY), `${FAMILY} is in the font list`);
  check(!r.missing?.length && !(r.substituted ?? []).length, 'every letter drawn with the .otf font');
  await page.keyboard.press('Control+s');
  await page.waitForTimeout(5000);
  fs.writeFileSync(path.join(OUT, 'saved.pdf'), Uint8Array.from(await page.evaluate((p) => Array.from(window.__folioHost.files.get(p)), P)));
  // the printer check is happy with the saved file's fonts
  const rows = await page.evaluate(async (p) => {
    const T = window.__folioPreflightTest; const f = await T.analyse(window.__folioHost.files.get(p));
    return T.judge(f, 'print', 'U.S. Web Coated (SWOP) v2').map((r) => `${r.level}: ${r.title}`);
  }, P);
  console.log(rows.join('\n'));
  check(!rows.some((r) => /^fail/.test(r) && /futura|opentype|truetype/i.test(r)), 'printer check: no font problems');
  // a PDF/X-1a copy keeps the font the standard way
  await page.evaluate(() => { window.__folioSaveAs = async (n) => 'C:\\Users\\you\\Documents\\' + n; void window.__folioX.so(window.__folioApp.active()); });
  await page.waitForSelector('[data-testid=ps-preset]');
  const opts = await page.$$eval('[data-testid=ps-preset] option', (o) => o.map((x) => [x.value, x.textContent]));
  await page.selectOption('[data-testid=ps-preset]', opts.find((o) => /X-1a/i.test(o[1]))[0]);
  await page.click('[data-testid=ps-save]');
  for (let k = 0; k < 40; k++) {
    if (await page.evaluate(() => [...window.__folioHost.files.keys()].some((k) => /X-1a/.test(k)))) break;
    await page.waitForTimeout(2000);
  }
  await page.waitForTimeout(1500);
  const made = await page.evaluate(() => [...window.__folioHost.files.keys()].find((k) => /X-1a/.test(k)));
  check(!!made, 'PDF/X-1a copy made: ' + made);
  fs.writeFileSync(path.join(OUT, 'x1a.pdf'), Uint8Array.from(await page.evaluate((p) => Array.from(window.__folioHost.files.get(p)), made)));
  const rows2 = await page.evaluate(async (p) => {
    const T = window.__folioPreflightTest; const f = await T.analyse(window.__folioHost.files.get(p));
    return T.judge(f, 'x1a', 'U.S. Web Coated (SWOP) v2').map((r) => `${r.level}: ${r.title}`);
  }, made);
  console.log(rows2.join('\n'));
  check(!rows2.some((r) => /^fail/.test(r) && /futura|opentype|truetype/i.test(r)), 'PDF/X-1a copy: no font problems');
  check(errors.length === 0, 'no page errors ' + errors.join(' | '));
} catch (e) {
  await page.screenshot({ path: path.join(OUT, 'fail.png') });
  console.log('FAIL', e.message, errors.slice(0, 5));
  process.exitCode = 1;
}
await browser.close(); server.close();
