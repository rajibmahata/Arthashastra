// Draws the app icon as SVG and renders the PNG files with headless Chrome (the same Chrome the browser tests use).
// Run: node scripts/make-icons.mjs   Output: assets/*.png
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";

const TEAL = "#003A3E", TEAL_LIGHT = "#0E6A70", MINT = "#96D0D6", WHITE = "#FFFFFF";

// A rupee sign drawn with strokes (no font needed), centred on 512,512 in a 1024 box.
const rupee = (color) => `
  <g transform="translate(0 -42)" fill="none" stroke="${color}" stroke-width="58" stroke-linecap="round" stroke-linejoin="round">
    <path d="M372 372 H652"/>
    <path d="M372 470 H652"/>
    <path d="M372 372 H488 C598 372 598 566 488 566 H372"/>
    <path d="M388 566 L626 744"/>
  </g>`;
const ring = (color, r = 300) => `<circle cx="512" cy="512" r="${r}" fill="none" stroke="${color}" stroke-width="22" opacity="0.9"/>`;
const dots = (color) => [0, 90, 180, 270].map((a) => `<circle cx="${512 + 300 * Math.cos((a * Math.PI) / 180)}" cy="${512 + 300 * Math.sin((a * Math.PI) / 180)}" r="16" fill="${color}"/>`).join("");

const wrap = (inner, bg = "") => `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">${bg}${inner}</svg>`;
const gradient = `<defs><radialGradient id="g" cx="50%" cy="38%" r="80%"><stop offset="0" stop-color="${TEAL_LIGHT}"/><stop offset="1" stop-color="${TEAL}"/></radialGradient></defs><rect width="1024" height="1024" fill="url(#g)"/>`;

const files = {
  // full square with the background (iOS style, web, store listing)
  "icon.png": wrap(ring(MINT) + dots(MINT) + rupee(WHITE), gradient),
  // Android adaptive icon: the foreground sits inside the centre safe zone; the system supplies the shape
  "adaptive-foreground.png": wrap(`<g transform="translate(512 512) scale(0.86) translate(-512 -512)">${ring(MINT) + dots(MINT) + rupee(WHITE)}</g>`),
  // Android 13 themed icon: one colour, the system tints it
  "adaptive-monochrome.png": wrap(`<g transform="translate(512 512) scale(0.86) translate(-512 -512)">${ring("#000") + rupee("#000")}</g>`),
  "splash-icon.png": wrap(ring(TEAL) + dots(TEAL) + rupee(TEAL)),
  "favicon.png": wrap(ring(MINT) + rupee(WHITE), gradient),
};

mkdirSync("assets", { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
for (const [name, svg] of Object.entries(files)) {
  writeFileSync(`assets/${name.replace(".png", ".svg")}`, svg);
  await page.setContent(`<html><body style="margin:0;background:transparent">${svg}</body></html>`);
  await page.screenshot({ path: `assets/${name}`, omitBackground: true, clip: { x: 0, y: 0, width: 1024, height: 1024 } });
}
await browser.close();
console.log("icons written:", Object.keys(files).join(", "));
