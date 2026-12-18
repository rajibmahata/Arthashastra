import { describe, expect, it } from "vitest";
import { axisINR, barPath, niceTicks } from "../lib/chart";

describe("niceTicks", () => {
  it("starts at zero and ends at or above the peak on a round step", () => {
    expect(niceTicks(1_840_000)).toEqual([0, 1_000_000, 2_000_000]); // ₹18,400 -> ₹0, ₹10k, ₹20k
    expect(niceTicks(640_000)).toEqual([0, 250_000, 500_000, 750_000]);
    expect(niceTicks(2_000_000)).toEqual([0, 1_000_000, 2_000_000]);
  });
  it("never gives more than the asked number of steps", () => {
    for (const peak of [1, 99, 4_321, 77_777, 1_234_567, 98_765_432]) {
      const t = niceTicks(peak);
      expect(t.length - 1).toBeLessThanOrEqual(3);
      expect(t[t.length - 1]).toBeGreaterThanOrEqual(peak);
      expect(t.every(Number.isInteger)).toBe(true);
    }
  });
  it("handles a month with nothing spent", () => {
    expect(niceTicks(0)).toEqual([0, 1_000]);
  });
  it("refuses float money", () => {
    expect(() => niceTicks(10.5)).toThrow(RangeError);
  });
});

describe("axisINR", () => {
  it("keeps axis labels short", () => {
    expect(axisINR(0)).toBe("₹0");
    expect(axisINR(50_000)).toBe("₹500");
    expect(axisINR(200_000)).toBe("₹2k");
    expect(axisINR(250_000)).toBe("₹2.5k");
    expect(axisINR(15_000_000)).toBe("₹1.5L");
    expect(axisINR(2_000_000_000)).toBe("₹2Cr");
  });
});

describe("barPath", () => {
  it("rounds the top and keeps the foot square on the baseline", () => {
    expect(barPath(0, 100, 8, 50, 4)).toBe("M0 100 V54 Q0 50 4 50 H4 Q8 50 8 54 V100 Z");
  });
  it("shrinks the corner for a short bar", () => {
    expect(barPath(0, 10, 8, 2, 4)).toBe("M0 10 V10 Q0 8 2 8 H6 Q8 8 8 10 V10 Z");
  });
});
