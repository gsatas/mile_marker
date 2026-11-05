/* Renders every Mile Marker icon into public/. Not part of the app; run it only to change the icons.
 *
 *   docker run --rm -v "$PWD":/w -w /w mcr.microsoft.com/playwright:v1.48.2-jammy \
 *     sh -c 'cd /tmp && npm i -s playwright@1.48.2 >/dev/null 2>&1 && NODE_PATH=/tmp/node_modules node /w/tools/icons.js'
 *
 * Run from the repo root. It needs network access for the Big Shoulders Display font (Google Fonts).
 * After changing the icons, bump the ?v= numbers in public/index.html and public/manifest.webmanifest.
 *
 * Two designs:
 *   bib        – the inset race bib with rounded corners: browser tab (favicon-32) and install icons (icon-192/512).
 *   full-bleed – navy to the edges; the phone's own mask makes the bib's corners. icon-180 is the iPhone
 *                home-screen icon, pins near the corners. maskable-192/512 is Android's, with everything
 *                inside the 40%-radius safe circle because some launchers crop to a circle.
 * Small changes are very visible at 60 px; the numbers here were tuned by eye on a phone.
 */
const { chromium } = require('playwright');
const path = require('path');
const OUT = path.join(__dirname, '..', 'public');
const NAVY = '#0B1230', WHITE = '#EEF1FF', ORCHID = '#C74BFF', LINE = '#2C3A75';

// The M is centred on its measured ink, not its advance box. ink = offsets per unit of font size.
const letter = (ink, fs, widen, x, y, extraX = 0) =>
  `<text transform="translate(256 0) scale(${widen} 1) translate(-256 0)" x="${x - ink.cx * fs + extraX / widen}" y="${y + ink.cy * fs}"
    text-anchor="middle" font-family="Big Shoulders Display" font-weight="800" font-size="${fs}" fill="${WHITE}">M</text>`;
const pin = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" fill="${WHITE}"/>`;

function bib(ink, { small, widen, nudge = 0, background = false }) {
  const pinR = small ? 26 : 17, inset = small ? 12 : 28, stroke = small ? 22 : 10;
  const x = inset, w = 512 - 2 * inset, y = small ? 40 : 84, h = 512 - 2 * y, r = small ? 56 : 40, band = small ? 104 : 92;
  const px = x + (small ? 52 : 46), py1 = y + band / 2, py2 = y + h - (small ? 52 : 46), fs = small ? 360 : 280;
  return `${background ? `<rect width="512" height="512" fill="${NAVY}"/>` : ''}
    <clipPath id="c"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}"/></clipPath>
    <g clip-path="url(#c)"><rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${NAVY}"/><rect x="${x}" y="${y}" width="${w}" height="${band}" fill="${ORCHID}"/></g>
    <rect x="${x + stroke / 2}" y="${y + stroke / 2}" width="${w - stroke}" height="${h - stroke}" rx="${r - stroke / 2}" fill="none" stroke="${LINE}" stroke-width="${stroke}"/>
    ${pin(px, py1, pinR)}${pin(512 - px, py1, pinR)}${pin(px, py2, pinR)}${pin(512 - px, py2, pinR)}
    ${letter(ink, fs, widen, 256, y + band + (h - band) / 2, nudge)}`;
}

const FULL = {
  ios:      { band: 128, pinX: 92,  pinTop: 64,  pinBot: 448, pinR: 22, fs: 255, up: 30 },
  maskable: { band: 158, pinX: 150, pinTop: 110, pinBot: 396, pinR: 19, fs: 185, up: 30 },
};
function fullBleed(ink, L) {
  return `<rect width="512" height="512" fill="${NAVY}"/><rect width="512" height="${L.band}" fill="${ORCHID}"/>
    ${pin(L.pinX, L.pinTop, L.pinR)}${pin(512 - L.pinX, L.pinTop, L.pinR)}${pin(L.pinX, L.pinBot, L.pinR)}${pin(512 - L.pinX, L.pinBot, L.pinR)}
    ${letter(ink, L.fs, 1.25, 256, L.band + (512 - L.band) / 2 - L.up)}`;
}

const ICONS = [
  ['favicon-32.png', 32, ink => bib(ink, { small: true, widen: 1.42 })],
  ['icon-192.png', 192, ink => bib(ink, { widen: 1.25 })],
  ['icon-512.png', 512, ink => bib(ink, { widen: 1.25 })],
  ['icon-180.png', 180, ink => fullBleed(ink, FULL.ios)],
  ['maskable-192.png', 192, ink => fullBleed(ink, FULL.maskable)],
  ['maskable-512.png', 512, ink => fullBleed(ink, FULL.maskable)],
];

const page = body => `<!doctype html><html><head><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Big+Shoulders+Display:wght@800&display=block">
<style>html,body{margin:0;background:transparent} svg{display:block}</style></head><body>${body}</body></html>`;

(async () => {
  const browser = await chromium.launch(); const p = await browser.newPage();
  await p.setContent(page('')); await p.evaluate(() => document.fonts.load('800 100px "Big Shoulders Display"'));
  const ink = await p.evaluate(() => {
    const c = document.createElement('canvas').getContext('2d');
    c.font = '800 1000px "Big Shoulders Display"'; c.textAlign = 'center'; const m = c.measureText('M');
    return { cx: (m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 2000, cy: (m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2000 };
  });
  for (const [file, size, draw] of ICONS) {
    await p.setViewportSize({ width: size, height: size });
    await p.setContent(page(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 512 512">${draw(ink)}</svg>`));
    await p.evaluate(() => document.fonts.ready);
    if (!(await p.evaluate(() => document.fonts.check('800 100px "Big Shoulders Display"')))) throw new Error('font did not load');
    await p.screenshot({ path: path.join(process.env.ICON_OUT || OUT, file), omitBackground: true });
    console.log('wrote', file);
  }
  await browser.close();
})();
