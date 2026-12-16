import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { amountBucket, features, predictText, type Weights } from "../src/ml/index";

const data = JSON.parse(readFileSync(resolve(__dirname, "../../../fixtures/ml-parity.json"), "utf8")) as {
  weights: Weights;
  cases: { name: string; codes: string[]; mode: string; direction: string; amount_bucket: number; expected: string; probability: number; features: string }[];
};

describe("device ML inference matches the server model (AC7.6)", () => {
  it.each(data.cases)("$name", (c) => {
    expect(features(c.name, c.codes, c.mode, c.direction, c.amount_bucket)).toBe(c.features);
    const p = predictText(data.weights, c.features);
    expect(p.category).toBe(c.expected);
    expect(p.probability).toBeCloseTo(c.probability, 9);
  });

  it("the amount enters only as its digit count", () => {
    expect(amountBucket(99)).toBe(1);
    expect(amountBucket(123_456_700)).toBe(7);
    expect(features("SHOP", ["NACH DR"], "nach", "debit", 7)).not.toMatch(/1234567/);
  });
});
