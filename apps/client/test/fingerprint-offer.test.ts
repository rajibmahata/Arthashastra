import { describe, expect, it } from "vitest";
import { NO_MEMORY, offerDue, opened, readMemory, refused, type OfferMemory } from "../lib/fingerprint-offer";

const f = { possible: true, on: false, hasPayments: false };
const open = (m: OfferMemory, times: number): OfferMemory => Array.from({ length: times }).reduce<OfferMemory>((x) => opened(x), m);

describe("offering the fingerprint", () => {
  it("comes with the first payments, or after three opens", () => {
    expect(offerDue(open(NO_MEMORY, 1), f)).toBe(false);
    expect(offerDue(open(NO_MEMORY, 1), { ...f, hasPayments: true })).toBe(true);
    expect(offerDue(open(NO_MEMORY, 3), f)).toBe(true);
  });
  it("never comes when it is on, or when the phone has none", () => {
    const m = open(NO_MEMORY, 9);
    expect(offerDue(m, { ...f, on: true })).toBe(false);
    expect(offerDue(m, { ...f, possible: false })).toBe(false);
  });
  it("waits five opens after a no, and stops after three", () => {
    let m = refused(open(NO_MEMORY, 1));
    expect(offerDue(open(m, 4), { ...f, hasPayments: true })).toBe(false);
    expect(offerDue(open(m, 5), f)).toBe(true);
    m = refused(refused(m));
    expect(offerDue(open(m, 99), { ...f, hasPayments: true })).toBe(false);
  });
  it("starts again from damaged notes", () => {
    for (const raw of [null, "", "{", "null", "[]"]) expect(readMemory(raw)).toEqual(NO_MEMORY);
    expect(readMemory(JSON.stringify(refused(open(NO_MEMORY, 2))))).toEqual({ opens: 2, refused: 1, refusedAt: 2 });
  });
});
