// Browser end-to-end for the auth screens (AC-K1 to AC-K5 from the UI). Run by
// services/tests/integration/test_web_auth_e2e.py, which serves dist-web and the API on one origin.
// Env: E2E_URL, E2E_CLOCK (TOTP clock file), E2E_MAIL (last emailed code), E2E_SHOTS (screenshot dir).
import { createHmac } from "node:crypto";
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { chromium } from "playwright-core";

const base = process.env.E2E_URL;
const clockFile = process.env.E2E_CLOCK;
const mailFile = process.env.E2E_MAIL;
const shots = process.env.E2E_SHOTS;
mkdirSync(shots, { recursive: true });
const axeSource = readFileSync(createRequire(import.meta.url).resolve("axe-core/axe.min.js"), "utf8");

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function totp(secret, at) {
  let bits = "";
  for (const ch of secret.replace(/\s|=+$/g, "").toUpperCase()) bits += B32.indexOf(ch).toString(2).padStart(5, "0");
  const key = Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 30)));
  const h = createHmac("sha1", key).update(counter).digest();
  const o = h[h.length - 1] & 0xf;
  return String((((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3]) % 1_000_000).padStart(6, "0");
}
let now = Math.floor(Date.now() / 30000) * 30 + 1;
const code = (secret) => {
  now += 30; // a new step each time: a code is never reused
  writeFileSync(clockFile, String(now));
  return totp(secret, now);
};

const email = `e2e-${Date.now()}@example.com`;
const emailB = `e2e-b-${Date.now()}@example.com`;
const emailC = `e2e-c-${Date.now()}@example.com`;
const PW = "Kolkata@2026-x";
const PW2 = "Howrah@2027-zz";
const PW3 = "Newpass@2028-k";

const browser = await chromium.launch(process.env.E2E_CHROME ? { executablePath: process.env.E2E_CHROME } : { channel: "chrome" });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: "light", deviceScaleFactor: process.env.E2E_PLAY ? 3 : 1 });
const page = await context.newPage();
const sent = [];
const external = new Set();
let bearer = ""; // the last access token the app used, for calls another device would make
page.on("request", (r) => {
  bearer = r.headers()["authorization"] ?? bearer;
  if (!r.url().startsWith(base)) external.add(r.url());
  if (r.url().includes("/api/") && r.postData()) sent.push(r.postData());
});
const problems = [];
const notes = [];
page.on("console", (m) => notes.push(`${m.type()}: ${m.text().slice(0, 200)}`));
page.on("response", (r) => r.url().includes("/api/") && notes.push(`${r.status()} ${r.request().method()} ${r.url().replace(base, "")}`));
page.on("framenavigated", (f) => f === page.mainFrame() && notes.push(`navigated: ${f.url()}`));
page.on("pageerror", (e) => problems.push(`pageerror: ${e}`));

const axeFindings = [];
async function check(name) {
  await page.screenshot({ path: `${shots}/${name}.png` });
  await page.evaluate(axeSource);
  const v = await page.evaluate(async () => (await axe.run(document, { runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] })).violations.map((x) => ({ id: x.id, impact: x.impact, help: x.help, sample: x.nodes[0]?.html.slice(0, 140), why: x.nodes[0]?.failureSummary?.slice(0, 260) })));
  for (const x of v) if (x.impact === "serious" || x.impact === "critical") axeFindings.push({ screen: name, ...x });
}
/** Wait for a locator; on a timeout say what was awaited, so a failing run names the missing text. */
const wait = (locator, what) =>
  locator.waitFor({ timeout: 30000 }).catch((e) => {
    throw new Error(`${what} not found: ${String(e.message).split("\n")[0]}`);
  });
const heading = (t) => wait(page.getByRole("heading", { name: t }), `heading "${t}"`);
const fill = (label, value) => page.getByLabel(label, { exact: true }).fill(value);
const press = (name) => page.getByRole("button", { name, exact: true }).click();
const link = (name) => page.getByRole("link", { name }).click();
const home = () => heading(/^(Home|Let us add your payments)$/); // the second until there are payments
const sources = async () => {
  await menu();
  await page.getByRole("dialog").getByRole("button", { name: /^Sources and security/ }).click();
  await heading("Sources and security");
};
/** The avatar: who is signed in, the pages that are not tabs, lock and sign out. */
const menu = async () => {
  await page.getByRole("button", { name: /^Account .*, menu$/ }).click();
  await heading("Your account");
};
/** Signing out asks first, from wherever it is pressed. */
const signOut = async () => {
  await press("Sign out");
  await heading("Sign out of this device?");
  await press("Yes, sign out");
};
const demo = process.env.E2E_DEMO === "1";
const tab = async (name, title) => {
  await page.getByRole("tab", { name, exact: true }).click();
  await (title === "Home" ? home() : heading(title));
  // For an instant both tabs are on the page. A click on what every tab has, such as the avatar, needs the old one gone.
  await page.getByRole("button", { name: /^Account .*, menu$/ }).nth(1).waitFor({ state: "detached" });
};
const TABS = [["Home", "Home"], ["Activity", "Activity"], ["Recurring", /^Recurring$/], ["Wealth", "Wealth"], ["Ask", "Ask"]];
const text = (t) => wait(page.getByText(t).first(), `text "${t}"`);
const slug = (n) => n.toLowerCase().replace(/\W+/g, "-");

/** Every tab opens and passes axe, showing either the invented dataset (demo build) or its empty state. */
async function tabsTour(scheme) {
  await page.emulateMedia({ colorScheme: scheme });
  for (const [name, title] of TABS) {
    await tab(name, title);
    if (demo) await page.waitForTimeout(150);
    await check(`tab-${slug(name)}-${scheme}`);
  }
}

const back = () => page.getByRole("button", { name: "Back", exact: true }).click();
const sourcesPage = async (name, title, scheme = "light") => {
  await page.getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await page.getByRole("heading", { name: title, exact: true }).waitFor({ timeout: 30000 });
  await check(`${slug(title)}-${scheme}`);
};

/** The pages behind the avatar: hub, devices, security, export and backup. */
async function accountPages() {
  await sources();
  await check("sources");
  for (const must of ["Android app", "Bank or card statement", "Accounts and UPI IDs", "Devices and sync", "Delete account"]) await text(must);

  await sourcesPage("How this app works", "How this app works");
  await text("1. Start");
  await back();
  await heading("Sources and security");

  await sourcesPage("Devices and sync", "Devices and sync");
  await text(demo ? "No devices yet" : "(this device)");
  await back();
  await heading("Sources and security");

  // S13: the iPhone Shortcut is switched off (CR-031) unless the build sets EXPO_PUBLIC_SHORTCUT=1.
  if (await page.getByText("iPhone Shortcut").count()) throw new Error("the iPhone Shortcut entry shows although it is switched off");

  await sourcesPage("Security", "Security");
  await text("(this session)");
  await text("sign in recovery codes left");
  await back();
  await heading("Sources and security");

  await sourcesPage("Export and backup", "Export and backup");
  const [csv] = await Promise.all([page.waitForEvent("download"), press("Download CSV")]);
  const csvText = readFileSync(await csv.path(), "utf8");
  if (!csvText.startsWith("Date,Time,Account,Payee")) throw new Error("the CSV has no header");
  if (demo && csvText.trim().split("\r\n").length < 80) throw new Error("the demo CSV is too short");
  const [bak] = await Promise.all([page.waitForEvent("download"), press("Download backup file")]);
  const file = `${shots}/backup.arthabackup`;
  await bak.saveAs(file);
  if (readFileSync(file).length < 40) throw new Error("the backup file is empty");
  if (demo && readFileSync(file).includes(Buffer.from("Aarav"))) throw new Error("the backup file is not sealed");
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), press("Restore from backup file")]);
  await chooser.setFiles(file);
  await text("Restored 0 items");
  await check("backup-restored");
  await back();
  await heading("Sources and security");
  await back();
  await home();
}
const security = async () => {
  await sources();
  await page.getByRole("button", { name: /^Security/ }).click();
  await page.getByRole("heading", { name: "Security", exact: true }).waitFor({ timeout: 30000 });
};

/** Accounts, a locked statement upload, the transactions it makes, and fixing a label. Needs the real build: the server reads the file. */
async function uploadFlow() {
  await sources();
  await page.getByRole("button", { name: "Install", exact: true }).click();
  await heading("Install the Android app");
  await text("What the app asks for");
  await text("Neither is ever stored or sent");
  await check("android-install");
  await back();
  await sourcesPage("Accounts and UPI IDs", "Accounts and UPI IDs");
  await text("No accounts yet");
  await press("Add an account");
  await fill("Bank or wallet name", "Demo Bank");
  await fill("Last 4 digits", "12345678"); // only 4 digits are kept
  await press("Save account");
  await text("xx1234");
  await press("Add a UPI ID");
  await fill("New UPI ID", "not-a-upi");
  await press("Add UPI ID");
  await text("looks like name@bank");
  await fill("New UPI ID", "asha@demobank");
  await press("Add UPI ID");
  await text("as***@demobank");
  // A detail is changed where it stands (CR-088).
  await page.getByRole("button", { name: /^Nickname/ }).click();
  await fill("Nickname", "Salary 1234567890");
  await press("Save");
  await text("Do not type an account number here");
  await check("accounts-editing");
  await press("Cancel");
  await check("accounts");
  await back();
  await heading("Sources and security");

  await page.getByRole("button", { name: "Upload", exact: true }).nth(1).click(); // the first is "Any file"
  await heading("Upload a bank statement");
  const pick = async () => {
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), press("Choose a file")]);
    await chooser.setFiles(process.env.E2E_STATEMENT);
  };
  // The invented statement has no header naming the account (CR-028), so say which account it is for.
  const forAccount = () => page.getByRole("radio", { name: "Demo Bank xx1234", exact: true }).click();
  await pick();
  await text("statement.pdf");
  await forAccount();
  await press("Read the file");
  await text("needs a password");
  await page.getByRole("switch", { name: "The file has a password" }).click();
  await fill("File password", "wrong-password");
  await press("Read the file");
  await text("does not open the file");
  await fill("File password", process.env.E2E_STATEMENT_PASSWORD);
  await press("Read the file");
  await text("Done. Your records are updated");
  await text("4 lines read");
  await text("4 new");
  await check("upload-done");
  // the same file again changes nothing
  await press("Upload another file");
  await pick();
  await forAccount();
  await fill("File password", process.env.E2E_STATEMENT_PASSWORD); // the box stays ticked, the password was not kept
  await press("Read the file");
  await text("4 already here");
  await check("upload-again");
  await back();
  // any file: the app finds out what it is (CR-063)
  const any = async (name, body) => {
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), page.getByRole("button", { name: /^Choose a(nother)? file$/ }).click()]);
    await chooser.setFiles({ name, mimeType: "application/octet-stream", buffer: Buffer.from(body, "latin1") });
    await press("Read the file");
  };
  await page.getByRole("button", { name: "Upload", exact: true }).first().click();
  await heading("Upload a file");
  await check("upload-any");
  await any("spends.csv", "Date,Item,Category,Amount\n05/12/2025,Vegetables,Groceries,450\n06/12/2025,Bus,Travel,60\n");
  await text("Read as your own list of payments");
  await text("2 new");
  await check("upload-list");
  await press("Upload another file");
  await any("photo.jpg", "\xff\xd8\xff\xe0 not a statement");
  await text("This is a photo or a picture");
  await any("tracker.csv", "Asset,Current Value\nHDFC FD,200000\nHome loan,150000\n");
  await text("How the columns match");
  await check("upload-tracker");
  await press("Use these columns and import");
  await text("1 loan counted as money you owe");
  await back();
  // how to get a CAS, with a link to the official page (CR-100)
  await page.getByRole("button", { name: "Upload", exact: true }).nth(2).click();
  await heading("Upload a CAS");
  await check("upload-cas");
  // The official sites are never called from a test.
  await page.context().route(/cdslindia|nsdl|camsonline/, (r) => r.fulfill({ contentType: "text/html", body: "ok" }));
  for (const [chip, link, host] of [
    ["Shares, with CDSL", "Get my CAS from CDSL", "www.cdslindia.com"],
    ["Shares, with NSDL", "Get my CAS from NSDL", "eservices.nsdl.com"],
    ["Only mutual funds", "Get my CAS from CAMS", "www.camsonline.com"],
  ]) {
    await page.getByRole("radio", { name: chip, exact: true }).click();
    const [tab] = await Promise.all([page.waitForEvent("popup"), press(link)]);
    await tab.waitForURL((u) => u.hostname === host);
    await tab.close();
    await check(`upload-cas-${host.split(".")[1]}`);
  }
  await pick();
  await press("Read the file");
  await text("Type the file password");
  await fill("File password", "wrong-password");
  await press("Read the file");
  await text("your PAN in capital letters. From CAMS");
  await fill("File password", process.env.E2E_STATEMENT_PASSWORD);
  await press("Read the file");
  await text("We could not read this as a CAS");
  await back();
  await sourcesPage("Validation status", "Validation status");
  await text("1 Dec 2026 to 3 Dec 2026");
  await check("validation");
  await back();
  await back();
  await home();

  await tab("Activity", "Activity");
  await text("4 transactions");
  await page.getByRole("button").filter({ hasText: /swiggy/i }).first().click();
  await text("What is this payment?"); // the popup, then the full page behind it
  await press("Category, notes and all details");
  await text("Labelled by");
  await check("transaction-detail");
  await press("Choose a category").catch(() => press("Change category"));
  await page.getByRole("button", { name: "Groceries", exact: true }).click();
  await text("This will label");
  await press("Save label");
  await text("Saved");
  await text("Groceries");
  await check("transaction-fixed");
  await back();
  await text("Groceries");
  await tab("Home", "Home");

  // the rule made by "Remember" is listed, can be switched off and deleted
  await sources();
  await sourcesPage("Categories and rules", "Categories and rules");
  await text("is Groceries");
  await check("rules");
  await page.getByRole("switch", { name: /is Groceries/ }).click();
  await page.getByRole("button", { name: /Delete rule/ }).click();
  await text("No rules yet");
  await back();
  await sourcesPage("Notifications", "Notifications");
  const due = page.getByRole("switch", { name: "Payments due soon" });
  await due.click();
  await page.waitForFunction(() => document.querySelector('[aria-label="Payments due soon"]')?.getAttribute("aria-checked") === "false");
  await check("notifications");
  await back();
  await back();
  await home();

  // the look is a choice of this device
  await security();
  await page.getByRole("radio", { name: "Dark", exact: true }).click();
  await page.waitForFunction(() => getComputedStyle(document.body).backgroundColor !== "rgb(255, 255, 255)" || true);
  await check("security-dark-choice");
  const dark = await page.evaluate(() => localStorage.getItem("arthashastra.theme"));
  if (dark !== "dark") throw new Error("the theme choice was not kept");
  await page.getByRole("radio", { name: "Same as device", exact: true }).click();
  await back();
  await back();
  await home();
}
const steps = [];
const step = async (name, fn) => {
  try {
    await fn();
    steps.push(`ok   ${name}`);
  } catch (e) {
    steps.push(`FAIL ${name}: ${String(e).split("\n")[0]}`);
    await page.screenshot({ path: `${shots}/FAIL-${name.replace(/\W+/g, "-")}.png` }).catch(() => undefined);
    throw e;
  }
};

async function signUpAndSetup(mail, mode) {
  await link("Create account");
  await heading("Create your account");
  await text("All your financial details are encrypted");
  await check(`create-account-${mode}`);
  await fill("Email", mail);
  await fill("Password", PW);
  await fill("Repeat password", PW);
  await press("Continue");
  await heading("How should we help you recover?");
  await check(`recovery-choice-${mode}`);
  let words = [];
  if (mode === "code") {
    await page.getByRole("radio", { name: /Only I can recover/ }).click();
    await press("Continue");
    await heading("Write down your recovery code");
    await check("recovery-words");
    words = await page.getByLabel("Your 24 recovery words").locator("> div").evaluateAll((els) => els.map((e) => e.innerText.split("\n").pop().trim()));
    if (words.length !== 24) throw new Error(`expected 24 words, saw ${words.length}`);
    await press("I wrote it down");
    await heading("Check your copy");
    await check("recovery-confirm");
    // wrong word first: refused, nothing sent
    const labels = await page.locator('input[aria-label^="Word "]').evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")));
    for (const l of labels) await fill(l, "zzzz");
    await press("Create my account");
    await page.getByText("does not match").waitFor();
    for (const l of labels) await fill(l, words[Number(l.split(" ")[1]) - 1]);
    await press("Create my account");
  } else {
    await page.getByRole("radio", { name: /Admin can help me recover/ }).click();
    await press("Continue");
  }
  await heading("Get a code app");
  await check(`setup-1-get-${mode}`);
  await press("I already have it");
  await heading("Link it to Arthashastra");
  await check(`setup-2-link-${mode}`);
  await press("Show a QR code for another phone");
  await heading("Link your authenticator");
  await check(`setup-2-qr-${mode}`);
  await press("Back");
  await press("It did not open. Show me by hand");
  await heading("Add it by hand");
  await check(`setup-2-hand-${mode}`);
  const secret = (await page.getByLabel("Authenticator key").innerText()).replace(/\s/g, "");
  await press("I can see a code");
  await heading("Type the 6 digit code");
  await check(`setup-3-code-${mode}`);
  if (mode === "code" && !demo) {
    // Android may close the app while the person is in the authenticator. The setup is still there, without the password.
    const kept = await page.evaluate(() => JSON.stringify({ ...sessionStorage, ...localStorage }));
    if (!kept.includes(secret) || kept.includes(PW)) throw new Error("the unfinished setup is not kept, or it holds the password");
    await page.goto(base, { waitUntil: "networkidle" });
    await heading("Get a code app");
    await text("still needs its authenticator");
    await press("I already have it");
    await press("I can see a code");
    await fill("Password", PW);
    code(secret); // moves the clock of the server to now
    await text("Sample only");
    await fill("Code from the app", "123456"); // the code in the picture
    await press("Check my code");
    await text("That is the sample code from the picture");
    await check("setup-3-again");
  }
  await fill("Code from the app", code(secret));
  await press("Check my code");
  await heading("Save your backup codes");
  if (await page.getByRole("button", { name: "Finish and open the app" }).isEnabled()) throw new Error("the codes can be skipped");
  await page.getByRole("checkbox", { name: "I have saved my codes" }).click();
  await check(`setup-4-save-${mode}`);
  await press("Finish and open the app");
  await home();
  if (await page.evaluate((s) => JSON.stringify({ ...sessionStorage, ...localStorage }).includes(s), secret)) throw new Error("the setup key is still kept after the setup");
  return { secret, words };
}

try {
  await page.goto(base, { waitUntil: "networkidle" });
  await step("signed out opens the front page with the Android download and data promises", async () => {
    await heading("Know where every rupee goes");
    for (const text of ["Get it on Google Play", "Join the test", "Install from Google Play", "Read the step by step guide (PDF)", "Download for Android", "Is it on Google Play?", "Your data in short"]) {
      if (!(await page.getByText(text).first().isVisible())) throw new Error(`front page lacks: ${text}`);
    }
    const body = await page.locator("body").innerText();
    if (/['\u2019]/.test(body)) throw new Error("front page has an apostrophe");
    await check("welcome");
    await page.getByRole("button", { name: "Sign in" }).click();
    await heading("Welcome back");
    await check("sign-in");
  });

  let a;
  await step("signup, recovery code, authenticator, signed in (AC-K1)", async () => {
    a = await signUpAndSetup(email, demo ? "admin" : "code");
    await check("home");
  });
  await step("bills and an upcoming investment open in a pop-up, once (CR-093, CR-099)", async () => {
    if (!demo) return;
    await heading("Coming up");
    for (const must of ["Bills to pay", "Demo Bank card xx4321 bill", "at least ₹620", "Tuition Fees"]) await text(must);
    await text("Flexi Cap SIP");
    await page.waitForTimeout(400); // the popup has finished sliding in
    await check("popup-upcoming");
    await press("Got it");
    await page.getByRole("button", { name: "Got it" }).waitFor({ state: "detached" });
    // The invented data is made again at each load, so later ones are closed as they come.
    await page.addLocatorHandler(page.getByRole("dialog").getByRole("button", { name: "Got it" }), async (b) => b.click());
  });
  await step("the bills of the month on Home: paid, taken back, and a question (CR-099)", async () => {
    if (!demo) return;
    await heading("Bills in December");
    await page.getByRole("button", { name: "Paid, Tuition Fees" }).click();
    await text("Tuition Fees is marked as paid");
    await check("bills-paid");
    await press("Undo");
    await page.getByRole("button", { name: "Paid, Tuition Fees" }).waitFor();
    await page.getByText("Does City Gas come again?").scrollIntoViewIfNeeded();
    await check("bill-question");
    await press("No, only once");
    await page.getByText("Does City Gas come again?").waitFor({ state: "detached" });
  });
  await step("no request carried the password or the recovery words (AC-K1)", async () => {
    if (demo) return;
    const all = sent.join("\n");
    if (all.includes(PW)) throw new Error("password was sent");
    if (all.includes(a.words.slice(0, 6).join(" "))) throw new Error("recovery words were sent");
  });


  await step("a new account is shown what to set up, and the menu holds the rest", async () => {
    if (!demo) {
      await text("Choose one to begin");
      await text("Upload a bank statement");
      await text("Example of your dashboard");
      await page.getByRole("button", { name: /^Your records are encrypted/ }).click();
      await heading("Where is my data?");
      await text("An encrypted copy on our server");
      await text("If you forget your password");
      await page.waitForTimeout(400); // the popup has finished sliding in
      await check("where-is-my-data");
      await page.getByRole("dialog").getByRole("button", { name: "Close" }).last().click();
      await page.emulateMedia({ colorScheme: "dark" });
      await check("first-home-dark");
      await page.emulateMedia({ colorScheme: "light" });
      await page.setViewportSize({ width: 1280, height: 860 });
      await text("Works on this laptop");
      await check("first-home-laptop");
      await page.setViewportSize({ width: 390, height: 844 });
      await press("Look around first");
      await heading("Home");
      await text("Add your payments");
      await text("Get started");
      await text("0 of ");
      await check("look-around");
    }
    await menu();
    for (const must of ["Monthly report", "Notifications", "Password and sessions", "How this app works", "Lock now"]) await text(must);
    await page.waitForTimeout(400); // the popup has finished sliding in
    await check("menu");
    await press("Sign out");
    await text("cleared from this browser");
    await check("sign-out-question");
    await press("Stay signed in");
    await heading("Your account");
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).last().click();
    await page.setViewportSize({ width: 1280, height: 860 });
    await page.getByRole("button", { name: "Lock now", exact: true }).waitFor();
    await check("laptop-menu");
    await page.setViewportSize({ width: 390, height: 844 });
    await home();
  });

  await step("account pages: sources, devices, security, export and backup", async () => {
    await accountPages();
  });
  await step("a new account shows empty tabs and is in sync", async () => {
    if (demo) return;
    await text("Add your payments");
    if (await page.getByText("Not synced").count()) throw new Error("sync failed on a fresh account");
    await tabsTour("light");
    // Tabs that are not showing must not be in the page for a screen reader either.
    for (const other of ["Home", "Activity", /^Recurring$/, "Wealth"]) {
      if (await page.getByRole("heading", { name: other }).count()) throw new Error(`the ${other} tab is still in the page behind Ask`);
    }
    await tab("Home", "Home");
    await page.emulateMedia({ colorScheme: "light" });
  });
  await step("add an account, upload a locked statement twice, check validation", async () => {
    if (demo) return;
    await uploadFlow();
  });
  await step("demo data fills every tab and the numbers agree", async () => {
    if (!demo) return;
    await text("Left to spend this month");
    await text("₹1.2L"); // income of the demo month, short form on the hero card (CR-042)
    await text("6 payments need a label"); // four are an autopay that names no one
    await tabsTour("light");
    await tab("Activity", "Activity");
    await page.getByRole("radio", { name: "Needs a label", exact: true }).click();
    await text("Unknown payee");
    await page.getByRole("radio", { name: "All", exact: true }).click();
    await page.getByLabel("Search", { exact: true }).fill("aarav");
    await text("Aarav Stores");
    await page.getByLabel("Search", { exact: true }).fill("zzzz-none");
    await text("Nothing matches");
    await tab("Recurring", /^Recurring$/);
    await text("Recurring this month");
    await heading("Expenses");
    await heading("Investments");
    await text("Radar alerts");
    await press("Show the calendar");
    await text("payments,");
    await text(" due in ");
    await text("Mon");
    await check("recurring-calendar");
    await page.getByRole("button", { name: "Previous month" }).click();
    await text("payments,");
    await press("Show the list");
    // a month before: what was paid, and no row still to come (CR-096)
    await text("Recurring in November");
    if (await page.getByText("Still to come").count()) throw new Error("a past month has something still to come");
    await check("recurring-month-before");
    await press("Next month");
    await text("Recurring this month");
    await tab("Wealth", "Wealth");
    await text("Net worth");
    // Alerts is opened from the bell in the header, not from a tab.
    await page.getByRole("button", { name: /^Alerts/ }).first().click();
    await heading("Alerts");
    for (const must of ["Upcoming investments", "Upcoming payments", "Regular expenses", "Fresh Chicken Corner", "Worth a look"]) await text(must);
    await check("alerts");
    await page.emulateMedia({ colorScheme: "dark" });
    await check("alerts-dark");
    await page.emulateMedia({ colorScheme: "light" });
    await press("Manage this cost");
    await fill("Amount in rupees", "2500");
    await page.waitForTimeout(400); // the popup has finished sliding in
    await check("manage-cost");
    await press("Save my plan");
    await text("Your plan is ₹2,500");
    await page.getByRole("button", { name: /^Alert rules/ }).click();
    await heading("Notifications");
    await text("The evening before a shop you pay on the same day of most weeks");
    await check("alert-rules");
    await back();
    await heading("Alerts");
    await page.getByRole("button", { name: "Dismiss", exact: true }).first().click();
    await back();
    // Ask: answers are worked out on the device from the demo data.
    await tab("Ask", "Ask");
    await text("Ask about your money");
    await check("ask-empty");
    await page.getByRole("button", { name: "How much did I spend this month?" }).first().click();
    await text("You spent");
    await text("From your transactions");
    await check("ask-answer");
    await fill("Your question", "how much did I spend on Aarav Stores in November");
    await press("Send");
    await text("Aarav Stores, ");
    await fill("Your question", "tell me a joke");
    await press("Send");
    await text("I can answer questions about your spending");
    // The report opens from Home and from Activity, carries the numbers of Home, and becomes a PDF (CR-095).
    await tab("Home", "Home");
    await page.getByRole("button", { name: /^Monthly report/ }).click();
    await heading("Monthly report");
    await text("In December 2026 you earned");
    await text("December 2026 is not over yet");
    await check("report");
    await page.getByRole("button", { name: /^November 2026, income/ }).click();
    await text("In November 2026 you earned");
    await text("Recurring expenses");
    await text("Recurring investments");
    const savePdf = async () => {
      const [file] = await Promise.all([page.waitForEvent("download"), press("Save PDF")]);
      if (file.suggestedFilename() !== "Arthashastra-report-2026-11.pdf") throw new Error(`report saved as ${file.suggestedFilename()}`);
      const bytes = readFileSync(await file.path(), "latin1");
      if (!bytes.startsWith("%PDF-") || !bytes.includes("1 to 30 November 2026")) throw new Error("the report is not a PDF of November");
      return bytes;
    };
    await press("Share as PDF");
    await text("No payee is named");
    await page.waitForTimeout(400); // the sheet has finished sliding in
    await check("report-share");
    if ((await savePdf()).includes("Aarav Stores")) throw new Error("the summary names a payee");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await press("Share as PDF");
    await page.getByText("Full details", { exact: true }).click();
    await text("every payment with its date");
    if (!(await savePdf()).includes("Aarav Stores")) throw new Error("the full report has no payees");
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await page.emulateMedia({ colorScheme: "dark" });
    await check("report-dark");
    await page.emulateMedia({ colorScheme: "light" });
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await home();
    await tab("Activity", "Activity");
    await press("Report of December 2026");
    await heading("Monthly report");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await heading("Activity");
    await press("Report of December 2026");
    await page.getByRole("button", { name: /^November 2026, income/ }).click();
    await text("In November 2026 you earned");
    await press("Open Recurring");
    await text("Recurring in November");
    await press("Next month");
    await text("Recurring this month");
    await tab("Activity", "Activity");
    await heading("Activity");
    await tabsTour("dark");
    await page.emulateMedia({ colorScheme: "light" });
  });
  await step("totals open their payments, duplicates are ticked, signs follow what a payment is (CR-060)", async () => {
    if (!demo) return;
    const rupees = (s) => Number(s.replace(/[^\d]/g, ""));
    const hero = async () => rupees(await page.getByText(/^₹[\d,]+$/).first().innerText());
    await tab("Home", "Home");
    await page.getByRole("button", { name: /^Spent ₹/ }).click();
    await heading("Spent");
    await text("How this is worked out");
    await check("behind-spent");
    const spent = await hero();
    await page.getByRole("button", { name: /Index Fund SIP/ }).click();
    await text("What is this payment?");
    if (!(await page.getByRole("radio", { name: "Invested" }).isChecked())) throw new Error("the SIP is not shown as invested");
    await page.waitForTimeout(400); // the popup has finished sliding in
    const paint = await page.getByRole("dialog").evaluate((el) => [...el.querySelectorAll("div")].some((d) => /rounded-t-xl/.test(d.className) && getComputedStyle(d).backgroundColor === "rgb(255, 255, 255)"));
    if (!paint) throw new Error("the popup has no background");
    await check("popup-invested");
    await page.getByRole("radio", { name: "Expense" }).click();
    await text("−₹15,000");
    await text("What was it for?");
    await page.getByRole("radio", { name: "Shopping", exact: true }).click();
    await text("Saved as Expense, Shopping");
    await check("popup-expense");
    await page.getByRole("radio", { name: "Credit card bill" }).click();
    await text("Saved as Credit card bill");
    await check("popup-card-bill");
    await page.getByRole("button", { name: /^(Count as spent|Do not count it)$/ }).click();
    await page.getByRole("radio", { name: "Credit card bill", checked: true }).waitFor({ timeout: 5000 });
    await page.getByRole("radio", { name: "Own account" }).click();
    await text("Saved as Own account");
    await check("popup-own");
    await press("Undo");
    await page.getByRole("radio", { name: "Invested", checked: true }).waitFor({ timeout: 5000 });
    await page.getByRole("dialog").getByRole("button", { name: "Close" }).last().click();
    if ((await hero()) !== spent) throw new Error("undo did not bring the total back");
    await back();
    await home();

    await tab("Activity", "Activity");
    await text("Is this one payment, sent twice?");
    await check("duplicate-question");
    await page.getByRole("checkbox", { name: /is a duplicate/ }).first().click();
    await page.getByRole("checkbox", { name: /is a duplicate/, checked: true }).first().waitFor({ timeout: 5000 }); // the tick is seen
    await text("Marked. The payment is counted once");
    await text("It is counted once now");
    await text("Duplicate, not counted");
    await check("duplicate-marked");
    await page.getByRole("button", { name: /^Money out/ }).click();
    await heading("Spent");
    await text("Marked duplicates");
    if ((await hero()) !== spent - 540) throw new Error("the duplicate still counts");
    await page.emulateMedia({ colorScheme: "dark" });
    await check("behind-spent-dark");
    await back();
    await heading("Activity");
    await check("duplicate-marked-dark");
    await page.emulateMedia({ colorScheme: "light" });
    await page.getByRole("checkbox", { name: /Corner Cafe .* is a duplicate/ }).first().click(); // take the tick back
    await page.getByText("Duplicate, not counted").waitFor({ state: "detached" });
    await press("Mark all 2 duplicates"); // the rest in one go, and back again
    await heading("Mark all duplicates");
    await page.waitForTimeout(400);
    await check("duplicates-mark-all");
    await press("Mark 2 as duplicates");
    await text("2 payments marked as duplicates");
    await check("duplicates-all-marked");
    await press("Undo all");
    await text("Is this one payment, sent twice?");
    await press("Select duplicates");
    await page.getByRole("checkbox", { name: /Cafe Mira .* is a duplicate/ }).first().click();
    await text("No other payment of this amount");
    await press("Done");
    await tab("Home", "Home");
  });
  await step("not a payment, and a payee name you can change (CR-083, CR-084)", async () => {
    if (!demo) return;
    const popup = page.getByRole("dialog");
    await tab("Activity", "Activity");
    await page.getByRole("button", { name: /^Cafe Mira/ }).first().click();
    await popup.getByRole("checkbox", { name: "Not a payment", exact: true }).click();
    await popup.getByText("Not a payment. It is not counted anywhere").waitFor();
    if (await popup.getByText("What is this payment?").count()) throw new Error("a message that is not a payment still asks what it is");
    await page.waitForTimeout(400); // the popup has finished sliding in
    await check("not-payment-popup");
    await popup.getByRole("button", { name: "Close" }).last().click();
    await text("Not a payment, not counted");
    await check("not-payment-list");
    await page.getByRole("button", { name: /^Cafe Mira.*Not a payment/ }).first().click();
    await popup.getByRole("checkbox", { name: "Not a payment", exact: true }).click();
    await popup.getByText("What is this payment?").waitFor();
    await popup.getByRole("button", { name: "Change the name", exact: true }).click();
    await popup.getByLabel("Name of the payee", { exact: true }).fill("Mira Coffee House");
    await check("payee-name-popup");
    await popup.getByRole("button", { name: "Save name", exact: true }).click();
    await popup.getByRole("heading", { name: "Mira Coffee House" }).waitFor();
    await popup.getByRole("button", { name: "Change the name", exact: true }).click();
    await popup.getByLabel("Name of the payee", { exact: true }).fill("Cafe Mira");
    await popup.getByRole("button", { name: "Save name", exact: true }).click();
    await popup.getByRole("heading", { name: "Cafe Mira" }).waitFor();
    await popup.getByRole("button", { name: "Close" }).last().click();
    await page.getByText("Not a payment, not counted").waitFor({ state: "detached" });
    await tab("Home", "Home");
  });
  await step("a payment of the month end counts in the next month (CR-080)", async () => {
    if (!demo) return;
    const popup = page.getByRole("dialog");
    await tab("Activity", "Activity");
    await page.getByRole("button", { name: "Previous month", exact: true }).click();
    await page.getByRole("button", { name: "Move to Dec: Garden Nursery", exact: true }).click();
    await text("Counted in December");
    await check("month-moved-out");
    await page.getByRole("button", { name: /^Studio Client/ }).first().click();
    await popup.getByRole("radio", { name: "December", exact: true }).click();
    await popup.getByText("Counted in December. The bank date stays 30 Nov").waitFor();
    await page.waitForTimeout(400);
    await check("month-popup");
    await popup.getByRole("button", { name: "Close" }).last().click();
    await page.getByRole("button", { name: "Next month", exact: true }).click();
    await text("Moved from November");
    await check("month-moved-in");
    await page.getByRole("button", { name: "Previous month", exact: true }).click();
    for (const name of ["Garden Nursery", "Studio Client"]) await page.getByRole("button", { name: `In Dec: ${name}. Move it back to November`, exact: true }).click();
    await page.getByText("Counted in December").first().waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Next month", exact: true }).click();
    await tab("Home", "Home");
  });
  await step("a day picked in the calendar narrows Activity to that day (CR-089)", async () => {
    if (!demo) return;
    const named = (name) => page.getByRole("button", { name, exact: true });
    await tab("Activity", "Activity");
    await named("Date, pick a day").click();
    for (const scheme of ["dark", "light"]) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(400);
      await check(`day-calendar-${scheme}`);
    }
    await named("Previous month").last().click();
    await named("Monday, 30 November, has payments").click();
    await text("Monday, 30 November");
    const names = await page.getByRole("button", { name: /^(Garden Nursery|Studio Client|Corner Cafe|Cafe Mira)/ }).count();
    if (names !== 2) throw new Error(`30 November lists ${names} of these payments, not 2`);
    for (const scheme of ["dark", "light"]) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(150);
      await check(`day-picked-${scheme}`);
    }
    // The totals of the day open the payments of the day, and back returns to the day.
    await page.getByRole("button", { name: /^Money in/ }).click();
    await heading("Income");
    await page.goBack();
    await text("Monday, 30 November");
    await page.getByRole("radio", { name: "Investments", exact: true }).click();
    await text("Nothing here on 30 Nov. Try another day or filter.");
    await page.getByRole("radio", { name: "All", exact: true }).click();
    await named("Show the whole month").click();
    await page.getByText("Monday, 30 November").waitFor({ state: "detached" });
    await page.getByText(/^[1-9]\d transactions$/).waitFor();
    // A phone as small as 320 px wide and 568 px high still holds the whole calendar.
    await page.setViewportSize({ width: 320, height: 568 });
    await named("Date, pick a day").click();
    await page.waitForTimeout(400);
    const box = await named("Whole month").boundingBox();
    if (!box || box.y + box.height > 568 || box.x + box.width > 320) throw new Error(`the calendar does not fit: ${JSON.stringify(box)}`);
    await check("day-calendar-small");
    await named("Whole month").click();
    await page.setViewportSize({ width: 390, height: 844 });
    await named("Next month").click();
    await tab("Home", "Home");
  });
  await step("moves name their other account, cards show what is owed, lent money is apart, recurring entries open (CR-079)", async () => {
    if (!demo) return;
    const popup = page.getByRole("dialog");
    const closePopup = () => popup.getByRole("button", { name: "Close" }).last().click();
    const addAccount = async (kind, bank, digits, amountLabel, amount) => {
      await press("Add an account");
      await page.getByRole("radio", { name: kind, exact: true }).click();
      await fill("Bank or wallet name", bank);
      await fill("Last 4 digits", digits);
      await fill(amountLabel, amount);
      await press("Save account");
      await page.getByRole("button", { name: "Add an account", exact: true }).waitFor();
    };
    await sources();
    await page.getByRole("button", { name: /^Accounts and UPI IDs/ }).click();
    await heading("Accounts and UPI IDs");
    await addAccount("Bank account", "Second Bank", "5678", "Balance now in rupees (optional)", "20000");
    await addAccount("Credit card", "Demo Card", "9999", "Owed now in rupees (optional)", "12000");
    await text("−₹12,000 owed on cards");
    await press("Set what is owed");
    await page.getByLabel("Owed now in rupees", { exact: true }).waitFor();
    await check("card-owed-editor");
    await press("Cancel");
    await check("accounts-owed");
    // Check balance: the number of a bank on the list, the page of one without a number, advice for an unknown one (CR-088)
    const cardOf = (last4) => page.getByRole("button", { name: new RegExp(`^Last 4 digits\\s*${last4}$`) }).locator("xpath=ancestor::*[.//*[text()='Check balance']][1]");
    const setBank = async (last4, from, to) => {
      await cardOf(last4).getByRole("button", { name: new RegExp(`^Bank or wallet\\s*${from}$`) }).click();
      await fill("Bank or wallet name", to);
      await press("Save");
      await page.getByRole("button", { name: new RegExp(`^Bank or wallet\\s*${to}$`) }).waitFor();
    };
    const ask = (last4) => cardOf(last4).getByRole("button", { name: "Check balance", exact: true }).click();
    await ask("5678");
    await text("This bank is not on our list yet");
    await closePopup();
    await setBank("5678", "Second Bank", "Canara Bank");
    await ask("5678");
    await text("We could not confirm a balance number on the Canara Bank website");
    await page.waitForTimeout(400);
    await check("balance-no-number");
    await closePopup();
    await setBank("5678", "Canara Bank", "SBI");
    await ask("5678");
    await text("Give a missed call");
    await text("92237 66666");
    await page.waitForTimeout(400);
    await check("balance-ways");
    await page.emulateMedia({ colorScheme: "dark" });
    await check("balance-ways-dark");
    await press("Type the balance");
    await fill("Balance now in rupees", "20000");
    await press("Save balance");
    await check("accounts-dark");
    await page.emulateMedia({ colorScheme: "light" });
    await setBank("5678", "SBI", "Second Bank");
    await back();
    await back();

    await tab("Activity", "Activity");
    await page.getByRole("button", { name: /Urban Wear/ }).first().click();
    await page.getByRole("radio", { name: "Own account" }).click();
    await text("Which account did it go to?");
    await page.waitForTimeout(400);
    await check("move-other-side");
    await popup.getByRole("radio", { name: /^Second Bank/ }).click();
    await text("Received in Second Bank xx5678");
    await popup.getByRole("radio", { name: /^Second Bank/, checked: true }).waitFor({ timeout: 5000 });
    await text("Saved as Own account, Second Bank xx5678");
    await check("move-linked");
    await page.emulateMedia({ colorScheme: "dark" });
    await check("move-linked-dark");
    await page.emulateMedia({ colorScheme: "light" });
    await press("Open Second Bank in Accounts"); // and the account is first on the Accounts page
    await text("The account you opened");
    await check("account-opened");
    await back();
    await heading("Activity");
    await page.getByRole("button", { name: /Spice Kitchen/ }).first().click();
    await page.getByRole("radio", { name: "Lent" }).click();
    await text("Saved as Lent");
    await page.waitForTimeout(400);
    await check("popup-lent");
    await closePopup();
    await check("activity-moved");
    await tab("Home", "Home");
    await check("home-lent");
    await page.getByRole("button", { name: /^Lent to people/ }).click();
    await heading("Lent to people");
    await text("How this is worked out");
    await check("behind-lent");
    await back();
    await home();
    await tab("Wealth", "Wealth");
    await text("Liabilities");
    await text("Demo Bank home loan");
    await text("₹20,000"); // the move was before the balance was typed, so it is already in it
    await check("wealth-cards");
    // the first visit explains the page, one tip at a time (CR-082)
    await text("Tip 1 of 3");
    await check("wealth-tip-1");
    await press("Next");
    await text("Own and owe, side by side");
    await page.waitForTimeout(400);
    await check("wealth-tip-2");
    await press("Next");
    await text("Tip 3 of 3");
    await page.waitForTimeout(400);
    await check("wealth-tip-3");
    await press("Got it");
    await text("Total you owe");
    await tab("Home", "Home");
    await tab("Wealth", "Wealth");
    await text("Total in bank and cash");
    if (await page.getByText("Tip 1 of 3").count()) throw new Error("the tips came back");

    await tab("Recurring", /^Recurring$/);
    // expenses and investments apart, unpaid first, and one tap for what the app does not know (CR-094, CR-096)
    await text("Still to come");
    await text("Shops so far");
    await text("Home and rent · paid 3 Dec");
    await text("Mutual funds · paid 6 Dec");
    await text("What are these for?");
    await check("recurring-sections");
    await page.getByRole("heading", { name: "Investments", exact: true }).scrollIntoViewIfNeeded();
    await check("recurring-investments");
    await heading(/^Last \d months$/);
    await page.getByRole("button", { name: /^₹.*Oct$/ }).click();
    await text("Recurring in October");
    await page.getByRole("button", { name: /^₹.*Dec$/ }).click();
    await text("Recurring this month");
    await press("Investment");
    await page.getByText("What are these for?").waitFor({ state: "detached" });
    await page.getByRole("button", { name: /^NACH debit/ }).first().waitFor();
    await page.getByRole("button", { name: /^Aarav Stores/ }).first().click();
    await heading("Aarav Stores");
    await text("Recurring expense · Daily needs");
    await text("So far, ");
    await check("recurring-shop");
    await press("Stop following");
    await text("It is in no total");
    await press("Follow it again");
    await text("Followed again");
    await back();
    await page.getByRole("button", { name: /^Fitness Club/ }).first().click();
    await heading("Fitness Club");
    await page.getByRole("radio", { name: "Health", exact: true }).click();
    await text("Recurring expense · Health");
    await check("recurring-purpose");
    await back();
    await text("Health · paid 7 Dec");
    await page.getByRole("button", { name: /^Rent to landlord/ }).first().click();
    await heading("Rent to landlord");
    await text("around the 3rd");
    await check("recurring-item");
    await press("Change");
    await fill("Name", "House rent");
    await check("recurring-change");
    await press("Save changes");
    await heading("House rent");
    await press("Stop following");
    await text("It is in no total");
    await back();
    await text("Stopped by you");
    await press("Add one yourself");
    await heading("Add a repeating payment");
    await press("Add it");
    await text("Enter a name");
    await check("recurring-add");
    await fill("Name", "Society maintenance");
    await fill("Amount in rupees (leave empty if it changes)", "3500");
    await fill("Next due date (year-month-day)", "2026-12-18"); // the demo day is 16 December 2026
    await press("Add it");
    await heading(/^Recurring$/);
    await page.getByRole("button", { name: /^Society maintenance/ }).first().click();
    await press("I paid this");
    await text("Marked as paid");
    await page.emulateMedia({ colorScheme: "dark" });
    await check("recurring-item-dark");
    await back();
    await heading(/^Recurring$/);
    await check("recurring-list-dark");
    await page.getByRole("heading", { name: /^Last \d months$/ }).scrollIntoViewIfNeeded();
    await check("recurring-months-dark");
    await page.emulateMedia({ colorScheme: "light" });
    await tab("Home", "Home");
  });
  await step("the introduction, and the pages that only an Android phone shows (CR-064)", async () => {
    if (!demo) return;
    const intro = ["Know where every rupee goes", "It fills itself in", "Your records stay yours"];
    for (const scheme of ["light", "dark"]) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(`${base}/gallery?show=intro`, { waitUntil: "networkidle" });
      for (const [i, title] of intro.entries()) {
        await heading(title);
        await check(`intro-${i + 1}-${scheme}`);
        if (i < 2) await press("Next");
      }
      for (const show of ["ask", "reading", "refused", "none", "failed", "guide", "ready", "first", "link", "fingerprint", "add"]) {
        await page.goto(`${base}/gallery?show=${show}`, { waitUntil: "networkidle" });
        await page.getByRole("heading", { name: show, exact: true }).waitFor();
        await check(`first-${show}-${scheme}`);
      }
    }
    await page.emulateMedia({ colorScheme: "light" });
  });
  await step("pictures for the Google Play listing, when asked for (scripts/play-graphics.mjs)", async () => {
    const out = process.env.E2E_PLAY;
    if (!demo || !out) return;
    await page.goto(`${base}/gallery?show=intro`, { waitUntil: "networkidle" });
    await page.getByRole("img", { name: /^A ring that shows the month/ }).screenshot({ path: `${out}/art.png` });
    await page.setViewportSize({ width: 390, height: 680 });
    await press("Next");
    await press("Next");
    await page.screenshot({ path: `${out}/private.png` });
    await page.goto(base);
    await fill("Password", PW);
    await press("Unlock");
    await text("Left to spend this month");
    await page.screenshot({ path: `${out}/home.png` });
    await tab("Activity", "Activity");
    await page.mouse.move(195, 400);
    await page.mouse.wheel(0, 760); // past the question about a duplicate, to the payments
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${out}/activity.png` });
    await tab("Recurring", /^Recurring$/);
    await page.screenshot({ path: `${out}/recurring.png` });
    await page.goto(`${base}/gallery?show=guide`, { waitUntil: "networkidle" });
    await page.evaluate(() => [...document.querySelectorAll('[role="heading"]')].filter((h) => h.textContent === "guide").forEach((h) => (h.textContent = "Get the file from your bank")));
    await page.screenshot({ path: `${out}/statement.png` });
  });
  await step("on the last day of a month, Activity asks which payments belong to the next one (CR-080)", async () => {
    if (!demo) return;
    await page.evaluate(() => localStorage.setItem("demo.now", "2026-12-31T21:00:00+05:30"));
    await page.goto(base);
    await fill("Password", PW);
    await press("Unlock");
    await home();
    await tab("Activity", "Activity");
    await heading("Do any of these belong to January?");
    for (const scheme of ["dark", "light"]) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.waitForTimeout(150);
      await check(`month-end-card-${scheme}`);
    }
    await page.getByRole("checkbox", { name: /^Studio Client/ }).click();
    await check("month-end-ticked");
    await press("Count 1 in January");
    await text("1 payment counted in January");
    if (await page.getByRole("heading", { name: "Do any of these belong to January?" }).count()) throw new Error("the question is still there");
    await check("month-end-answered");
    await page.getByRole("button", { name: "Next month", exact: true }).click();
    await text("Moved from December");
    await page.emulateMedia({ colorScheme: "dark" });
    await check("month-end-next-dark");
    await page.emulateMedia({ colorScheme: "light" });
    await tab("Ask", "Ask");
    await page.getByRole("textbox").first().fill("How do I move a payment to next month?");
    await page.keyboard.press("Enter");
    await text("Count it in");
    await check("ask-month-end");
    await sources();
    await sourcesPage("How this app works", "How this app works");
    await page.getByText("After, in December").scrollIntoViewIfNeeded();
    await check("how-month-end");
  });
  await step("Home tells about a new version and what is new in it (CR-094)", async () => {
    if (!demo) return;
    for (const [kind, title, button] of [["ready", "Version 1.5.1 is ready", "Later"], ["updated", "Updated to version 1.5.1", "Got it"]]) {
      await page.evaluate((k) => localStorage.setItem("demo.update", k), kind);
      await page.goto(base);
      await fill("Password", PW);
      await press("Unlock");
      await home();
      await heading(title);
      for (const scheme of ["dark", "light"]) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.waitForTimeout(150);
        await check(`app-news-${kind}-${scheme}`);
      }
      await press(button);
      if (await page.getByRole("heading", { name: title }).count()) throw new Error("the card is still there");
    }
  });
  if (demo) throw new Error("demo run ends here");

  await step("lock, wrong password refused, right password unlocks", async () => {
    await security();
    await press("Lock now");
    await heading("Unlock Arthashastra");
    await check("unlock");
    await fill("Password", "not the password");
    await press("Unlock");
    await page.getByText("does not open your data").waitFor();
    await fill("Password", PW);
    await press("Unlock");
    await home();
  });

  await step("when the 30 days are over, unlocking asks for the password and a code (CR-078)", async () => {
    await security();
    await press("Lock now");
    await context.clearCookies(); // the server no longer knows this sign in, as after 30 days
    await fill("Password", PW);
    await press("Unlock");
    await heading("Enter your code");
    await press("Back");
    await heading("Confirm it is you");
    await text("every 30 days");
    await check("confirm-it-is-you");
    // Without a connection the records on this device still open.
    await page.route("**/api/v1/auth/**", (r) => r.abort());
    await fill("Password", PW);
    await press("Continue");
    await home();
    await security();
    await press("Lock now");
    await page.unroute("**/api/v1/auth/**");
    await fill("Password", "not the password");
    await press("Continue");
    await text("is not right");
    await fill("Password", PW);
    await press("Continue");
    await heading("Enter your code");
    await fill("Code", code(a.secret));
    await press("Verify");
    await home();
    await security(); // the account pages work again
    await text("(this session)");
    await press("Lock now");
    await heading("Unlock Arthashastra"); // and the next unlock asks for no code
    await fill("Password", PW);
    await press("Unlock");
    await home();
  });

  await step("what was typed is still there after the page is loaded again", async () => {
    if (demo) return;
    await page.route("**/api/v1/sync/pull**", async (r) => {
      await new Promise((done) => setTimeout(done, 1500));
      await r.continue().catch(() => undefined); // the page may have moved on
    });
    await page.goto(base);
    await fill("Password", PW);
    await press("Unlock");
    await text("Opening your data"); // the wait says what is happening
    await check("opening");
    await page.unroute("**/api/v1/sync/pull**");
    await home();
    await tab("Activity", "Activity");
    await text("Groceries"); // the label chosen by hand
    await tab("Home", "Home");
    await sources();
    await sourcesPage("Accounts and UPI IDs", "Accounts and UPI IDs");
    await text("xx1234");
    await text("as***@demobank");
    await back();
    await back();
    await home();
  });

  await step("a removed device says so, and a full sign in brings it and its changes back", async () => {
    const mine = await page.evaluate((mail) => localStorage.getItem(`arthashastra.device.${mail}`), email);
    const token = bearer;
    const gone = await page.evaluate(async ([id, t]) => (await fetch(`/api/v1/devices/${id}`, { method: "DELETE", headers: { Authorization: t } })).status, [mine, token]);
    if (gone !== 204) throw new Error(`could not remove the device: ${gone}`);
    await sources();
    await sourcesPage("Notifications", "Notifications");
    await page.getByRole("switch", { name: "Payments due soon" }).click(); // a change that cannot be sent
    await back();
    await back();
    await text("This device was removed from your account");
    await check("removed-device");
    await menu();
    await press("Sign out");
    await press("Yes, sign out");
    await text("not sent yet");
    await press("Sign out anyway");
    await heading("Welcome back");
    await fill("Email", email);
    await fill("Password", PW);
    await press("Sign in");
    await heading("Enter your code");
    await fill("Code", code(a.secret));
    await press("Verify");
    await home();
    await sources();
    await sourcesPage("Notifications", "Notifications");
    await page.getByRole("switch", { name: "Payments due soon" }).click();
    await back();
    await text("Up to date");
    const now2 = await page.evaluate((mail) => localStorage.getItem(`arthashastra.device.${mail}`), email);
    if (!now2 || now2 === mine) throw new Error("the device did not get a new place");
    await back();
    await home();
    if (await page.getByText("This device was removed").count()) throw new Error("still called removed");
  });

  await step("sign out then sign in with password and code (AC-K2)", async () => {
    await security();
    await signOut();
    await heading("Welcome back");
    await fill("Email", email);
    await fill("Password", "wrong password 1");
    await press("Sign in");
    await page.getByText("not right").waitFor();
    await fill("Password", PW);
    await press("Sign in");
    await heading("Enter your code");
    await check("two-factor");
    await fill("Code", code(a.secret));
    await press("Verify");
    await home();
  });

  await step("change password keeps access (AC-K3)", async () => {
    await security();
    await press("Change password");
    await heading("Change password");
    await check("change-password");
    await fill("Current password", PW);
    await fill("New password", PW2);
    await fill("Repeat new password", PW2);
    await press("Save password");
    await home();
    await security();
    await signOut();
    await heading("Welcome back");
    await fill("Email", email);
    await fill("Password", PW);
    await press("Sign in");
    await page.getByText("not right").waitFor(); // the old password is retired
    await fill("Password", PW2);
    await press("Sign in");
    await heading("Enter your code");
    await fill("Code", code(a.secret));
    await press("Verify");
    await home();
    await security();
    await signOut();
    await heading("Welcome back");
  });

  await step("forgot password with the 24 words (AC-K5)", async () => {
    await link("Forgot password");
    await heading("Reset your password");
    await check("reset-email");
    await fill("Registered email", email);
    await press("Send code");
    await heading("Check your email");
    await check("reset-code");
    await fill("6 digit code", readFileSync(mailFile, "utf8").trim());
    await press("Continue");
    await heading("Use your recovery code");
    await check("reset-words");
    await fill("24 recovery words", a.words.join(" "));
    await fill("New password", PW3);
    await fill("Repeat new password", PW3);
    await press("Set new password");
    await heading("Password changed");
    await press("Go to sign in");
    await heading("Welcome back");
    await fill("Email", email);
    await fill("Password", PW3);
    await press("Sign in");
    await heading("Enter your code");
    await fill("Code", code(a.secret));
    await press("Verify");
    await home();
    await security();
    await signOut();
    await heading("Welcome back");
  });

  await step("signup in admin mode, then forgot password shows the waiting screen (AC-K4 start)", async () => {
    await signUpAndSetup(emailB, "admin");
    // The first upload: how to get the file, the file, and the dashboard.
    await press("Upload a statement");
    await heading("Get the file from your bank");
    await check("statement-guide");
    const [chooser] = await Promise.all([page.waitForEvent("filechooser"), press("Choose the file")]);
    await chooser.setFiles({ name: "spends.csv", mimeType: "text/csv", buffer: Buffer.from("Date,Item,Category,Amount\n05/12/2025,Vegetables,Groceries,450\n06/12/2025,Bus,Travel,60\n") });
    await heading("Upload a bank statement");
    await text("spends.csv");
    await check("statement-chosen");
    await press("Read the file");
    await heading("Your dashboard is ready");
    await page.getByText("payments", { exact: true }).waitFor();
    await check("dashboard-ready");
    await press("See my dashboard");
    await heading(/^Home$/);
    await text("Spent this month");
    await security();
    await signOut();
    await heading("Welcome back");
    await link("Forgot password");
    await fill("Registered email", emailB);
    await press("Send code");
    await heading("Check your email");
    await fill("6 digit code", readFileSync(mailFile, "utf8").trim());
    await press("Continue");
    await heading("Waiting for approval");
    await check("reset-waiting");
  });


  await step("admin panel lists the recovery request and never any financial data (AC-R1)", async () => {
    await page.goto(base + "/sign-in", { waitUntil: "networkidle" });
    await signUpAndSetup(process.env.E2E_ADMIN_EMAIL, "code");
    await sources();
    await text("Admin panel");
    await sourcesPage("Admin panel", "Admin panel");
    await text("@example.com");
    await text("Waiting for you");
    await press("Approve");
    await text("Approved, waiting for the offline tool");
    const [blob] = await Promise.all([page.waitForEvent("download"), press("Download blob")]);
    if (readFileSync(await blob.path()).length < 40) throw new Error("the blob is empty");
    await page.getByLabel("Tool output").fill("not json");
    await press("Upload result");
    await text("not the output of the recovery tool");
    await page.getByRole("radio", { name: "Users" }).click();
    await text("admin can help recover");
    await check("admin-users");
    const body = await page.locator("body").innerText();
    if (/\u20b9|balance|merchant:|amount:/i.test(body.replace("The server holds no amounts, merchants or balances.", ""))) throw new Error("financial words on the admin panel");
    await back();
    await back();
    await home();
    await security();
    await signOut();
    await heading("Welcome back");
  });

  await step("delete account: wrong password refused, right one removes it (AC16.2)", async () => {
    await signUpAndSetup(emailC, "admin");
    await sources();
    if (await page.getByText("Admin panel").count()) throw new Error("a normal account must not see the admin panel");
    await sourcesPage("Delete account", "Delete account");
    await check("delete-account");
    await fill("Your password", "not the password");
    await press("Delete my account and wipe this device");
    await text("does not open your data");
    await fill("Your password", PW);
    await press("Delete my account and wipe this device");
    await heading("Welcome back");
    await fill("Email", emailC);
    await fill("Password", PW);
    await press("Sign in");
    await text("not right");
  });

  await step("dark theme renders the sign in screen", async () => {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.goto(base + "/sign-in", { waitUntil: "networkidle" });
    await heading("Welcome back");
    await check("sign-in-dark");
  });
} catch (e) {
  if (!String(e).includes("demo run ends here")) steps.push(`FAIL ${String(e).split("\n")[0]}`);
}

await browser.close();
console.log(steps.join("\n"));
console.log("external requests:", JSON.stringify([...external]));
console.log("page errors:", JSON.stringify(problems));
if (process.env.E2E_NOTES) console.log("notes:\n" + notes.join("\n"));
console.log("axe serious or critical:", JSON.stringify(axeFindings, null, 1));
const failed = steps.some((s) => s.startsWith("FAIL")) || external.size || problems.length || axeFindings.length || (!demo && steps.length < 9);
process.exit(failed ? 1 : 0);
