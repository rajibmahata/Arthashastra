// Makes the Google Play pictures in docs/play-store/graphics from the demo build (invented data).
// 1. Build the demo (make e2e does) and run the demo browser test with E2E_PLAY=<folder>: it saves the raw screens there.
// 2. node scripts/play-graphics.mjs <folder>
// Rules of Google Play (checked 24 December 2026): banner 1024 x 500 without transparency; phone screens 1080 x 1920 from
// the real app, with the caption on at most a fifth of the picture and no call to action.
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { chromium } from "playwright-core";

const raw = process.argv[2];
if (!raw) throw new Error("say which folder holds the raw screens");
const root = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const out = join(root, "docs/play-store/graphics");
const tokens = JSON.parse(readFileSync(join(root, "apps/client/design/tokens.json"), "utf8"));
const teal = "#0F5257";
if (!JSON.stringify(tokens).toLowerCase().includes(teal.toLowerCase())) throw new Error("the teal of the app has changed");
const url = (path) => `data:${path.endsWith("ttf") ? "font/ttf" : "image/png"};base64,${readFileSync(path).toString("base64")}`;
const manrope = join(dirname(createRequire(import.meta.url).resolve("@expo-google-fonts/manrope/package.json")), "700Bold");
const font = url(join(manrope, readdirSync(manrope).find((f) => f.endsWith(".ttf"))));
const page = (body) => `<!doctype html><style>@font-face{font-family:M;src:url(${font})}*{box-sizing:border-box;margin:0}body{background:${teal};color:#fff;font-family:M;overflow:hidden}</style>${body}`;

const browser = await chromium.launch(process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : { channel: "chrome" });
async function draw(name, width, height, body) {
  const p = await browser.newPage({ viewport: { width, height } });
  await p.setContent(page(body), { waitUntil: "load" });
  await p.evaluate(() => document.fonts.ready);
  await p.screenshot({ path: join(out, `${name}.png`) }); // no omitBackground: the picture has no transparency
  await p.close();
}
await draw(
  "feature-1024x500",
  1024,
  500,
  `<div style="position:absolute;left:64px;top:0;width:445px;height:500px;display:flex;flex-direction:column;justify-content:center;gap:20px">
     <div style="font-size:30px">Arthashastra</div>
     <div style="font-size:50px;line-height:1.1;letter-spacing:-1px">Know where every rupee goes</div>
     <div style="font-size:24px;color:#E0F2F3">A private money tracker for India</div>
   </div><img src="${url(join(raw, "art.png"))}" style="position:absolute;right:40px;top:30px;width:467px">`,
);
const SCREENS = [
  ["phone-1-home", "home", "Know where every rupee goes"],
  ["phone-2-activity", "activity", "It fills itself in from bank messages"],
  ["phone-3-statement", "statement", "Or upload a bank statement"],
  ["phone-4-recurring", "recurring", "See bills before they are due"],
  ["phone-5-private", "private", "Your records are locked with your password"],
];
for (const [name, file, caption] of SCREENS)
  await draw(
    name,
    1080,
    1920,
    `<div style="height:270px;display:flex;align-items:center;justify-content:center;text-align:center;padding:0 90px;font-size:66px;line-height:1.15">${caption}</div>
     <img src="${url(join(raw, `${file}.png`))}" style="display:block;width:940px;margin:0 auto;border-radius:44px 44px 0 0;border:3px solid #96D0D6;border-bottom:0">`,
  );
await browser.close();
