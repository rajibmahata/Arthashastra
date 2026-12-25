import { describe, expect, it } from "vitest";
import { privacyFacts, privacyLine } from "../lib/privacy-words";

describe("where the records are", () => {
  it("says it on a phone, in a browser and while syncing", () => {
    expect(privacyLine("synced", true).title).toContain("stay on your phone");
    expect(privacyLine("synced", false).title).not.toContain("phone");
    for (const phone of [true, false]) expect(privacyLine("syncing", phone).text).toContain("locked copy");
  });
  it("does not claim that nothing is stored on the server, and is in house style", () => {
    for (const phone of [true, false]) {
      const all = [...privacyFacts(phone).flatMap((f) => [f.title, f.text]), ...(["synced", "syncing", "offline"] as const).flatMap((s) => Object.values(privacyLine(s, phone)))].join(" ");
      for (const fact of ["locked copy on our server", "payee name and amount", "gets the file"]) expect(all).toContain(fact);
      expect(all).not.toMatch(/['’]|not stored anywhere/);
    }
  });
});
