import { describe, expect, it } from "vitest";
import { setupSteps, type SetupFacts } from "../lib/setup";

const facts: SetupFacts = { phone: true, hasPayments: false, hasAccounts: false, alertsOn: false, alertsPossible: true, fingerprintOn: false, fingerprintPossible: true };

describe("get started", () => {
  it("starts a phone with bank messages and a browser with a statement", () => {
    expect(setupSteps(facts).map((s) => s.path)).toEqual(["/bank-messages", "/accounts", "/notifications", "/security"]);
    expect(setupSteps({ ...facts, phone: false })[0]!.path).toBe("/upload?kind=any&guide=1");
  });
  it("leaves out what this device cannot do, and ticks what is there", () => {
    const steps = setupSteps({ ...facts, alertsPossible: false, fingerprintPossible: false, hasPayments: true });
    expect(steps.map((s) => [s.id, s.done])).toEqual([["money", true], ["accounts", false]]);
  });
  it("uses the house style", () => {
    const text = [...setupSteps(facts).flatMap((s) => [s.title, s.text])].join(" ");
    expect(text).not.toMatch(/['’]/);
  });
});
