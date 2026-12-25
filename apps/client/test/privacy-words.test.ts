import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { privacyFacts, privacyLine, SECURITY_TITLE, securityTicks } from "../lib/privacy-words";

const said = (phone: boolean, recovery: "admin" | "code"): string =>
  [
    SECURITY_TITLE,
    ...securityTicks("signup"),
    ...securityTicks("messages"),
    ...privacyFacts(phone, recovery).flatMap((f) => [f.title, f.text]),
    ...(["synced", "syncing", "offline"] as const).flatMap((s) => Object.values(privacyLine(s, phone))),
  ].join(" ");

describe("where the records are", () => {
  it("says it on a phone, in a browser and while syncing", () => {
    expect(privacyLine("synced", true).title).toContain("stay on your phone");
    expect(privacyLine("synced", true).text).toContain("All financial details are encrypted");
    expect(privacyLine("synced", false).title).not.toContain("phone");
    for (const phone of [true, false]) expect(privacyLine("syncing", phone).text).toContain("encrypted copy");
  });
  it("names the copy on the server and what the server reads for a moment", () => {
    for (const phone of [true, false]) {
      const all = said(phone, "admin");
      for (const fact of ["encrypted copy on our server", "payee name and amount", "gets the file"]) expect(all).toContain(fact);
      expect(all).not.toMatch(/['’]/);
    }
  });
  it("does not say that only the person can open the records when the admin can restore access", () => {
    expect(said(true, "admin")).not.toMatch(/only you\b/i);
    expect(said(true, "admin")).toContain("admin can restore your access");
    expect(said(true, "code")).toContain("Only your 24 recovery words");
    const pictures = readFileSync(join(__dirname, "../scripts/play-graphics.mjs"), "utf8") + readFileSync(join(__dirname, "../components/IntroArt.tsx"), "utf8");
    expect(pictures).not.toMatch(/only you\b/i); // everyone sees these, whatever they choose
  });
});
