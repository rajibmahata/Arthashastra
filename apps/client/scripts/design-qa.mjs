// Design QA (docs/11 section 8): render the exported web build at 390 x 844 in light and dark,
// save screenshots, run axe-core. Usage: expo export --platform web --output-dir dist-web, then
// node scripts/design-qa.mjs
import { createServer } from "node:http";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { chromium } from "playwright-core";

const root = join(fileURLToPath(new URL(".", import.meta.url)), "..");
const dist = join(root, "dist-web");
const out = join(root, "design-qa");
const axeSource = await readFile(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".ttf": "font/ttf", ".png": "image/png", ".json": "application/json" };

const server = createServer(async (req, res) => {
  const path = normalize(decodeURIComponent((req.url ?? "/").split("?")[0])).replace(/^([/\\])+/, "");
  try {
    const file = path || "index.html";
    const body = await readFile(join(dist, file));
    res.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" }).end(body);
  } catch {
    res.writeHead(200, { "content-type": "text/html" }).end(await readFile(join(dist, "index.html")));
  }
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/`;

await mkdir(out, { recursive: true });
const browser = await chromium.launch({ channel: "chrome" });
const external = new Set();
let failed = false;
const report = {};
for (const scheme of ["light", "dark"]) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, colorScheme: scheme });
  page.on("request", (r) => { if (!r.url().startsWith(base) && !r.url().startsWith("data:")) external.add(r.url()); });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(base + "gallery", { waitUntil: "networkidle" });
  await page.waitForSelector("text=Component gallery", { timeout: 20000 });
  // The page scrolls inside a container, so capture one screenshot per screenful.
  const steps = await page.evaluate(() => {
    const el = [...document.querySelectorAll("div")].find((d) => d.scrollHeight > d.clientHeight + 50 && getComputedStyle(d).overflowY !== "visible");
    if (!el) return 1;
    el.setAttribute("data-qa-scroll", "1");
    return Math.ceil(el.scrollHeight / el.clientHeight);
  });
  for (let i = 0; i < steps; i++) {
    await page.evaluate((n) => { const el = document.querySelector("[data-qa-scroll]"); if (el) el.scrollTop = n * el.clientHeight; }, i);
    await page.screenshot({ path: join(out, `gallery-${scheme}-${i + 1}.png`) });
  }
  await page.evaluate(() => { const el = document.querySelector("[data-qa-scroll]"); if (el) el.scrollTop = 0; });
  await page.evaluate(axeSource);
  const result = await page.evaluate(async () => {
    // eslint-disable-next-line no-undef
    const r = await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] });
    return r.violations.map((v) => ({ id: v.id, impact: v.impact, nodes: v.nodes.length, help: v.help, sample: v.nodes[0]?.html.slice(0, 160) }));
  });
  report[scheme] = { errors, violations: result };
  const bad = result.filter((v) => v.impact === "serious" || v.impact === "critical");
  if (bad.length || errors.length) failed = true;
  await page.close();
}
await browser.close();
server.close();
await writeFile(join(out, "report.json"), JSON.stringify({ report, external: [...external] }, null, 1));
console.log(JSON.stringify({ report, external: [...external] }, null, 1));
process.exit(failed || external.size ? 1 : 0);
