'use strict';

// Renders assets/icon.svg (and the hand-tuned assets/icon-small.svg for 16 to 24 px)
// into assets/icon.png and a multi-size assets/icon.ico. Uses Microsoft Edge, which
// ships with Windows. Pass an output folder to write a preview elsewhere instead.
const { chromium } = require('playwright-core');
const fs = require('node:fs');
const path = require('node:path');

const assets = path.resolve(__dirname, '..', 'assets');
const output = path.resolve(process.argv[2] || assets);
const SMALL_SIZES = [16, 20, 24];
const SIZES = [...SMALL_SIZES, 32, 40, 48, 64, 96, 128, 256];

function buildIco(images) {
  const header = Buffer.alloc(6 + images.length * 16);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, index) => {
    const entry = 6 + index * 16;
    header.writeUInt8(size >= 256 ? 0 : size, entry);
    header.writeUInt8(size >= 256 ? 0 : size, entry + 1);
    header.writeUInt8(0, entry + 2);
    header.writeUInt8(0, entry + 3);
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(png.length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map(({ png }) => png)]);
}

(async () => {
  const browser = await chromium.launch({ channel: 'msedge' });
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  const svgs = {
    large: fs.readFileSync(path.join(assets, 'icon.svg'), 'utf8'),
    small: fs.readFileSync(path.join(assets, 'icon-small.svg'), 'utf8')
  };
  const images = [];
  for (const size of SIZES) {
    const svg = SMALL_SIZES.includes(size) ? svgs.small : svgs.large;
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent"><img width="${size}" height="${size}" style="display:block" src="data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}"></body></html>`);
    await page.locator('img').evaluate((img) => img.decode());
    images.push({ size, png: await page.screenshot({ omitBackground: true }) });
  }
  await browser.close();
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(path.join(output, 'icon.png'), images.at(-1).png);
  fs.writeFileSync(path.join(output, 'icon.ico'), buildIco(images));
  for (const { size, png } of images) if (output !== assets) fs.writeFileSync(path.join(output, `icon-${size}.png`), png);
  console.log(`Wrote icon.png and icon.ico (${SIZES.join(', ')} px) to ${output}`);
})().catch((error) => { console.error(error); process.exitCode = 1; });
