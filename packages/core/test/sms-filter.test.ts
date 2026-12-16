import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { bankHeader, isOtp } from "../src/agents/sms-filter";

const cases = JSON.parse(
  readFileSync(resolve(__dirname, "../../../fixtures/sms-filter-cases.json"), "utf8"),
) as {
  senders: { sender: string; header: string | null }[];
  bodies: { body: string; otp: boolean }[];
};

describe("phone SMS filter matches the server filter", () => {
  it("has the cases", () => {
    expect(cases.senders.length).toBeGreaterThan(20);
    expect(cases.bodies.length).toBeGreaterThan(50);
  });
  it.each(cases.senders)("sender $sender", ({ sender, header }) => {
    expect(bankHeader(sender)).toBe(header);
  });
  it.each(cases.bodies.map((c, i) => ({ ...c, i })))("body #$i otp=$otp", ({ body, otp }) => {
    expect(isOtp(body)).toBe(otp);
  });
});
