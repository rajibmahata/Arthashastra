import { describe, expect, it } from "vitest";
import { setupSteps, type SetupFacts } from "../lib/setup";
import { SMS_REFUSED } from "../lib/sms-disclosure";

const facts: SetupFacts = { phone: true, hasPayments: false, hasAccounts: false, alertsOn: false, alertsPossible: true, fingerprintOn: false, fingerprintPossible: true };

describe("get started", () => {
  it("starts a phone with bank messages and a browser with a statement", () => {
    expect(setupSteps(facts).map((s) => s.path)).toEqual(["/sources", "/accounts", "/notifications", "/security"]);
    expect(setupSteps({ ...facts, phone: false })[0]!.path).toBe("/upload?kind=statement");
  });
  it("leaves out what this device cannot do, and ticks what is there", () => {
    const steps = setupSteps({ ...facts, alertsPossible: false, fingerprintPossible: false, hasPayments: true });
    expect(steps.map((s) => [s.id, s.done])).toEqual([["money", true], ["accounts", false]]);
  });
  it("uses the house style, also after a refusal", () => {
    const text = [...setupSteps(facts).flatMap((s) => [s.title, s.text]), ...Object.values(SMS_REFUSED)].join(" ");
    expect(text).not.toMatch(/['’]/);
    expect(SMS_REFUSED.blocked).toContain("phone settings");
  });
});
