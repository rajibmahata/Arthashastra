import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { bankHeader, isOtp, isScam } from "../src/agents/sms-filter";

const cases = JSON.parse(
  readFileSync(resolve(__dirname, "../../../fixtures/sms-filter-cases.json"), "utf8"),
) as {
  senders: { sender: string; header: string | null }[];
  bodies: { body: string; otp: boolean }[];
};

const scamCases = JSON.parse(
  readFileSync(resolve(__dirname, "../../../fixtures/sms-scam-cases.json"), "utf8"),
) as { body: string; scam: boolean }[];

describe("scam and phishing messages (same cases as the server)", () => {
  it.each(scamCases)("$body", ({ body, scam }) => {
    expect(isScam(body)).toBe(scam);
  });
  it("real bank alerts in the OTP cases are never scams", () => {
    const real = cases.bodies.filter((c) => !c.otp && c.body.toLowerCase().includes("debited"));
    expect(real.length).toBeGreaterThan(0);
    expect(real.filter((c) => isScam(c.body))).toEqual([]);
  });
});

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
