import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { migrate } from "@arthashastra/core/src/db/migrate";
import { openSqlJs } from "@arthashastra/core/src/db/sqljs";
import { firstLook } from "../lib/first-look";
import { INTRO } from "../lib/intro-text";
import { placeFor, type Where } from "../lib/place";
import { inFours, KEEP_MS, parseUnfinished } from "../lib/setup-waiting";

const phone: Where = { status: "signed-out", mustChange: false, first: "(tabs)", second: undefined, wasIn: false, web: false, gallery: false, setupWaiting: false, introSeen: false };

describe("where the app opens", () => {
  it("introduces itself once on the phone, and never to someone who was signed in", () => {
    expect(placeFor(phone)).toBe("/intro");
    expect(placeFor({ ...phone, introSeen: true })).toBe("/sign-in");
    expect(placeFor({ ...phone, wasIn: true })).toBe("/sign-in");
    expect(placeFor({ ...phone, first: "(auth)", second: "create-account" })).toBeNull();
  });
  it("keeps the front page on the web", () => {
    expect(placeFor({ ...phone, web: true })).toBe("/welcome");
    expect(placeFor({ ...phone, web: true, first: "sources" })).toBe("/sign-in");
  });
  it("comes back to an unfinished setup, but not after signing out", () => {
    expect(placeFor({ ...phone, setupWaiting: true })).toBe("/setup-2fa");
    expect(placeFor({ ...phone, web: true, setupWaiting: true })).toBe("/setup-2fa");
    expect(placeFor({ ...phone, setupWaiting: true, wasIn: true })).toBe("/sign-in");
  });
  it("still locks, asks for a new password and opens the tabs", () => {
    expect(placeFor({ ...phone, status: "locked" })).toBe("/unlock");
    expect(placeFor({ ...phone, status: "locked", first: "(auth)", second: "unlock" })).toBeNull();
    expect(placeFor({ ...phone, status: "locked", first: "(auth)", second: "two-factor" })).toBeNull();
    expect(placeFor({ ...phone, status: "locked", first: "(auth)", second: "sign-in" })).toBe("/unlock");
    expect(placeFor({ ...phone, status: "signed-in", mustChange: true })).toBe("/change-password");
    expect(placeFor({ ...phone, status: "signed-in", first: "(auth)", second: "setup-2fa" })).toBe("/(tabs)");
    expect(placeFor({ ...phone, status: "signed-in" })).toBeNull();
  });
});

describe("unfinished setup", () => {
  const setup = { user_id: "u", totp_secret: "ABCD", otpauth_uri: "otpauth://x", recovery_codes: ["a"], role: "user" };
  const raw = JSON.stringify({ email: "a@example.com", setup, savedAt: 1000 });
  it("comes back until it is too old", () => {
    expect(parseUnfinished(raw, 1000 + KEEP_MS)?.setup.totp_secret).toBe("ABCD");
    expect(parseUnfinished(raw, 1001 + KEEP_MS)).toBeNull();
  });
  it("ignores what is missing or damaged", () => {
    for (const bad of [null, "", "{", "{}", JSON.stringify({ email: "a", savedAt: 1 })]) expect(parseUnfinished(bad, 1000)).toBeNull();
  });
  it("shows the key in groups of four", () => {
    expect(inFours("JBSWY3DPEHPK3PXP")).toBe("JBSW Y3DP EHPK 3PXP");
    expect(inFours("JBSWY3")).toBe("JBSW Y3");
  });
});

describe("introduction and store listing", () => {
  const listing = readFileSync(join(__dirname, "../../../docs/play-store/listing.md"), "utf8");
  it("says the same in the app and on Google Play", () => {
    for (const p of INTRO) {
      expect(listing).toContain(p.title);
      expect(`${p.title} ${p.text}`).not.toMatch(/['’]/);
    }
  });
  it("fits the limits of Google Play", () => {
    const part = (name: string): string => new RegExp(`\\*\\*${name}\\*\\* \\((\\d+)\\): (.*)`).exec(listing)?.[2] ?? "";
    expect(part("App name").length).toBeGreaterThan(5);
    expect(part("App name").length).toBeLessThanOrEqual(30);
    expect(part("Short description").length).toBeGreaterThan(5);
    expect(part("Short description").length).toBeLessThanOrEqual(80);
    const full = listing.split("**Full description**")[1]!.split("**Category**")[0]!.trim();
    expect(full.length).toBeLessThanOrEqual(4000);
    expect(full).toContain("bank senders");
    expect(full).not.toMatch(/['’]/);
  });
});

describe("what the first source brought", () => {
  it("counts payments, accounts and months, and knows when there is nothing", async () => {
    const db = await openSqlJs();
    migrate(db);
    expect(firstLook(db)).toEqual({ payments: 0, accounts: 0, months: 0, nothing: true });
    const cols = "id, hlc, deleted";
    db.run(`INSERT INTO transactions (${cols}, occurred_at, amount_paise, direction, status, source, source_hash) VALUES ('a','1',0,'2026-11-02T10:00:00+05:30',100,'debit','posted','manual','x'), ('b','2',0,'2026-12-02T10:00:00+05:30',100,'debit','posted','manual','x'), ('c','3',1,'2026-10-02T10:00:00+05:30',100,'debit','posted','manual','x')`);
    expect(firstLook(db)).toEqual({ payments: 2, accounts: 0, months: 2, nothing: false });
  });
  it("counts holdings as a source too", async () => {
    const db = await openSqlJs();
    migrate(db);
    db.run("INSERT INTO holdings (id, hlc, deleted, instrument_id) VALUES ('h','1',0,'i')");
    expect(firstLook(db).nothing).toBe(false);
  });
});
