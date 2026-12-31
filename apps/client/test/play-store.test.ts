import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ABOUT_PATH, DELETE_ACCOUNT_PATH, GUIDE_PATH, PLAY_STORE_URL, PLAY_TEST_URL, PRIVACY_PATH, PUBLIC_PAGES, SUPPORT_PATH, TERMS_PATH } from "../lib/links";
import { SMS_DISCLOSURE } from "../lib/sms-disclosure";

const read = (path: string): string => readFileSync(join(__dirname, "..", path), "utf8");

describe("Google Play release settings", () => {
  const { expo } = JSON.parse(read("app.json")) as {
    expo: { android: { package: string; versionCode: number; permissions: string[]; blockedPermissions: string[] } };
  };

  it("ships a newer build than the site APK, without the permissions it does not use", () => {
    expect(expo.android.versionCode).toBeGreaterThan(1);
    for (const p of ["SYSTEM_ALERT_WINDOW", "READ_EXTERNAL_STORAGE", "WRITE_EXTERNAL_STORAGE"]) {
      expect(expo.android.blockedPermissions).toContain(`android.permission.${p}`);
    }
  });

  it("opens the dialler for a balance check without asking to make calls or send messages (CR-086)", () => {
    expect(expo.android.permissions.join(" ")).not.toMatch(/CALL|SEND_SMS|PHONE/);
  });

  it("has the public pages that the app and the store listing link to", () => {
    const paths = [ABOUT_PATH, PRIVACY_PATH, TERMS_PATH, SUPPORT_PATH, DELETE_ACCOUNT_PATH];
    for (const path of paths) {
      const page = read(`public${path}`);
      expect(page).toContain("Arthashastra");
      expect(page.slice(page.indexOf("<main"))).not.toMatch(/['’]/);
      expect(page).toContain("tel:+918420249020");
      expect(page).toContain("mailto:rajibmahata143@outlook.com");
      for (const other of paths) expect(page).toContain(`href="${other}"`);
      expect(page).toContain("Your data is encrypted");
    }
  });

  it("links the guide and Google Play from the help page, for the package that is released", () => {
    expect(readFileSync(join(__dirname, "..", `public${GUIDE_PATH}`)).subarray(0, 5).toString()).toBe("%PDF-");
    for (const link of [GUIDE_PATH, PLAY_TEST_URL, PLAY_STORE_URL]) expect(read(`public${SUPPORT_PATH}`)).toContain(`href="${link}"`);
    for (const url of [PLAY_TEST_URL, PLAY_STORE_URL]) expect(url.endsWith(expo.android.package)).toBe(true);
  });

  it("lists every public page in the footer", () => {
    expect(PUBLIC_PAGES.map(([, path]) => path)).toEqual([ABOUT_PATH, PRIVACY_PATH, TERMS_PATH, SUPPORT_PATH, DELETE_ACCOUNT_PATH]);
  });

  it("says what is read and sent before asking for messages, in house style", () => {
    const text = [SMS_DISCLOSURE.title, SMS_DISCLOSURE.why, ...SMS_DISCLOSURE.points.flatMap((p) => [p.title, p.text])].join(" ");
    expect(text).toContain("SMS");
    // Every fact Google Play asks for: what, whose, from when, in the background, what is sent, how it is kept.
    for (const fact of ["payee name", "bank senders", "last 90 days", "even when the app is closed", "not sent to our server", "One time codes", "encrypted form"]) expect(text).toContain(fact);
    expect(text).not.toMatch(/['’]/);
  });
});
