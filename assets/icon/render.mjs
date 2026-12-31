import { chromium } from '/home/claude/folio/web/node_modules/playwright-core/index.mjs';
import fs from 'node:fs';
const b = await chromium.launch({ executablePath: '/opt/pw-browsers/chromium' });
const page = await b.newPage({ deviceScaleFactor: 1 });
const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
for (const kind of ['app', 'doc']) {
  for (const n of sizes) {
    const svg = fs.readFileSync(n <= 24 ? `${kind}-${n}.svg` : `${kind}-large.svg`, 'utf8');
    await page.setViewportSize({ width: n, height: n });
    await page.setContent(`<html><body style="margin:0;background:transparent">${svg.replace('<svg ', `<svg width="${n}" height="${n}" `)}</body></html>`);
    await page.screenshot({ path: `png/${kind}-${n}.png`, omitBackground: true, clip: { x: 0, y: 0, width: n, height: n } });
  }
}
await b.close();
