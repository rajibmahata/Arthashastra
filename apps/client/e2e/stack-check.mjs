// Checks the running compose stack (make web, then make dev with WEB_ROOT=./web-dist) in a real browser:
// the Content-Security-Policy must not block anything the app needs, from sign up through the first sync.
// Usage: node e2e/stack-check.mjs [https://localhost:8443]
// Signs up a throwaway account on that server, so run it against a dev or staging stack only.
import { createHmac } from "node:crypto";
import { chromium } from "playwright-core";

const base = process.argv[2] ?? "https://localhost:8443";
const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function totp(secret) {
  let bits = "";
  for (const ch of secret.replace(/\s|=+$/g, "").toUpperCase()) bits += B32.indexOf(ch).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  return String((((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1_000_000).padStart(6, "0");
}

const browser = await chromium.launch(process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : { channel: "chrome" });
const context = await browser.newContext({ ignoreHTTPSErrors: true, viewport: { width: 390, height: 844 } });
const page = await context.newPage();
const problems = [];
page.on("console", (m) => {
  if (/content security policy|refused to|violat/i.test(m.text())) problems.push(`console: ${m.text()}`);
  else if (m.type() === "error") problems.push(`console error: ${m.text()}`);
});
page.on("pageerror", (e) => problems.push(`page error: ${e.message}`));
page.on("requestfailed", (r) => problems.push(`request failed: ${r.url()} ${r.failure()?.errorText}`));
await page.addInitScript(() => {
  document.addEventListener("securitypolicyviolation", (e) => console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`));
});

const heading = (t) => page.getByRole("heading", { name: t }).waitFor({ timeout: 45000 });
const fill = (label, value) => page.getByLabel(label, { exact: true }).fill(value);
const press = (name) => page.getByRole("button", { name, exact: true }).click();

let exit = 0;
try {
  const res = await page.goto(base, { waitUntil: "networkidle" });
  const csp = res?.headers()["content-security-policy"];
  if (!csp) throw new Error("the page came without a Content-Security-Policy header");
  await page.getByRole("button", { name: "Sign in" }).first().click();
  await heading("Welcome back");
  await page.getByRole("link", { name: "Create account" }).click();
  await heading("Create your account");
  const email = `stack-${Date.now()}@example.com`;
  await fill("Email", email);
  await fill("Password", "Kolkata@2026-x");
  await fill("Repeat password", "Kolkata@2026-x");
  await press("Continue");
  await heading("How should we help you recover?");
  await page.getByRole("radio", { name: /Admin can help me recover/ }).click();
  await press("Continue"); // Argon2id and the key wrapping run here (WebAssembly)
  await heading("Get a code app");
  await press("I already have it");
  await press("It did not open. Show me by hand");
  const secret = (await page.getByLabel("Authenticator key").innerText()).trim();
  await press("I can see a code");
  await fill("Code from the app", totp(secret));
  await press("Check my code");
  await page.getByRole("checkbox", { name: "I have saved my codes" }).click();
  await press("Finish and open the app");
  await heading("Let us add your payments"); // the device database (sql.js, WebAssembly) opened and the first sync ran
  await page.waitForTimeout(1500);
  console.log("signed up and reached Home with the policy in place");
} catch (e) {
  console.error(String(e));
  exit = 1;
}
if (problems.length) {
  console.error(`${problems.length} problem(s):\n- ${[...new Set(problems)].join("\n- ")}`);
  exit = 1;
}
await browser.close();
process.exit(exit);
