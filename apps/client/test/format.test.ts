import { describe, expect, it } from "vitest";
import { dueWords, formatDay, formatINR, formatMonth, groupIndian, maskLast4, percent } from "../lib/format";

describe("formatINR", () => {
  it("groups the Indian way", () => {
    expect(groupIndian(0)).toBe("0");
    expect(groupIndian(999)).toBe("999");
    expect(groupIndian(1000)).toBe("1,000");
    expect(groupIndian(120000)).toBe("1,20,000");
    expect(groupIndian(12345678)).toBe("1,23,45,678");
  });
  it("shows rupees, and paise only when there are some", () => {
    expect(formatINR(12000000)).toBe("₹1,20,000");
    expect(formatINR(1840000)).toBe("₹18,400");
    expect(formatINR(120050)).toBe("₹1,200.50");
    expect(formatINR(5)).toBe("₹0.05");
    expect(formatINR(0)).toBe("₹0");
    expect(formatINR(120000, { paise: true })).toBe("₹1,200.00");
  });
  it("uses a true minus sign for negatives, never a hyphen", () => {
    const s = formatINR(-120000);
    expect(s).toBe("−₹1,200");
    expect(s).not.toContain("-");
    expect(formatINR(-2410000000, { compact: true })).toBe("−₹2.4Cr");
  });
  it("signed puts a plus on income only", () => {
    expect(formatINR(500000, { signed: true })).toBe("+₹5,000");
    expect(formatINR(-500000, { signed: true })).toBe("−₹5,000");
    expect(formatINR(0, { signed: true })).toBe("₹0");
  });
  it("compact: lakh and crore, plain digits below a lakh", () => {
    expect(formatINR(241000000, { compact: true })).toBe("₹24.1L");
    expect(formatINR(570000000, { compact: true })).toBe("₹57L");
    expect(formatINR(1840000, { compact: true })).toBe("₹18,400");
    expect(formatINR(10000000, { compact: true })).toBe("₹1L");
    expect(formatINR(120000000, { compact: true })).toBe("₹12L");
    expect(formatINR(12500000000, { compact: true })).toBe("₹12.5Cr");
    expect(formatINR(999600000, { compact: true })).toBe("₹1Cr");
  });
  it("refuses a float", () => {
    expect(() => formatINR(12.5)).toThrow(RangeError);
  });
});

describe("other text", () => {
  it("percent never divides by zero", () => {
    expect(percent(1, 0)).toBe(0);
    expect(percent(28, 100)).toBe(28);
  });
  it("days and months", () => {
    expect(formatDay("2026-12-05")).toBe("5 Dec");
    expect(formatDay("2026-12-05T10:00:00+05:30", true)).toBe("5 Dec 2026");
    expect(formatMonth("2026-12")).toBe("December 2026");
  });
  it("due words", () => {
    expect([dueWords(0), dueWords(1), dueWords(3), dueWords(-1), dueWords(-4)]).toEqual([
      "Due today",
      "Due tomorrow",
      "Due in 3 days",
      "1 day overdue",
      "4 days overdue",
    ]);
  });
  it("masks an account", () => {
    expect(maskLast4("1234")).toBe("xx1234");
  });
});

describe("small amounts are never rounded away", () => {
  it("compact keeps paise under 100 rupees", () => {
    expect(formatINR(1770, { compact: true })).toBe("₹17.70");
    expect(formatINR(40, { compact: true })).toBe("₹0.40");
    expect(formatINR(9999, { compact: true })).toBe("₹99.99");
    expect(formatINR(10_050, { compact: true })).toBe("₹101");
    expect(formatINR(7, { compact: true })).toBe("₹0.07");
  });
});
