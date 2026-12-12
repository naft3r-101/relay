'use strict';

// Renders assets/icon-mac.svg into assets/icon.icns, the macOS app icon. Run on a Mac:
// it uses Google Chrome to draw the SVG and the system's iconutil to pack the sizes.
const { chromium } = require('playwright-core');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const assets = path.resolve(__dirname, '..', 'assets');
const SIZES = [16, 32, 128, 256, 512];

(async () => {
  const svg = fs.readFileSync(path.join(assets, 'icon-mac.svg'));
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'duo-icon-'));
  const iconset = path.join(work, 'icon.iconset');
  fs.mkdirSync(iconset);
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage({ deviceScaleFactor: 1 });
    for (const size of SIZES) {
      for (const scale of [1, 2]) {
        const pixels = size * scale;
        await page.setViewportSize({ width: pixels, height: pixels });
        await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent"><img width="${pixels}" height="${pixels}" style="display:block" src="data:image/svg+xml;base64,${svg.toString('base64')}"></body></html>`);
        await page.locator('img').evaluate((img) => img.decode());
        const name = `icon_${size}x${size}${scale === 2 ? '@2x' : ''}.png`;
        fs.writeFileSync(path.join(iconset, name), await page.screenshot({ omitBackground: true }));
      }
    }
  } finally {
    await browser.close();
  }
  execFileSync('iconutil', ['-c', 'icns', iconset, '-o', path.join(assets, 'icon.icns')]);
  fs.rmSync(work, { recursive: true, force: true });
  console.log(`Wrote assets/icon.icns (${SIZES.join(', ')} px, at 1x and 2x)`);
})().catch((error) => { console.error(error); process.exitCode = 1; });
