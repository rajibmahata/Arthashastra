import { describe, expect, it } from "vitest";
import { monthPace, savingsChange, weekAhead } from "../lib/home";

describe("monthPace", () => {
  it("splits what is left over the days still to come, today included", () => {
    const p = monthPace({ month: "2026-12", today: "2026-12-18", incomePaise: 12_000_000, spentPaise: 7_440_000 });
    expect(p.daysInMonth).toBe(31);
    expect(p.daysLeft).toBe(14);
    expect(p.monthGonePct).toBe(58);
    expect(p.budgetUsedPct).toBe(62);
    expect(p.perDayPaise).toBe(325_700); // ₹45,600 over 14 days is ₹3,257.14: whole rupees only
    expect(Number.isInteger(p.perDayPaise)).toBe(true);
  });
  it("a past month is fully gone and has no per day amount", () => {
    const p = monthPace({ month: "2026-11", today: "2026-12-18", incomePaise: 100_000, spentPaise: 50_000 });
    expect(p.monthGonePct).toBe(100);
    expect(p.daysLeft).toBe(0);
    expect(p.perDayPaise).toBeNull();
  });
  it("no income means no budget share and no per day amount", () => {
    const p = monthPace({ month: "2026-12", today: "2026-12-01", incomePaise: 0, spentPaise: 500 });
    expect(p.budgetUsedPct).toBeNull();
    expect(p.perDayPaise).toBeNull();
  });
  it("spending more than income gives no per day amount and caps nothing in the number", () => {
    const p = monthPace({ month: "2026-02", today: "2026-02-10", incomePaise: 100, spentPaise: 150 });
    expect(p.daysInMonth).toBe(28);
    expect(p.budgetUsedPct).toBe(150);
    expect(p.perDayPaise).toBeNull();
  });
  it("refuses float money", () => {
    expect(() => monthPace({ month: "2026-12", today: "2026-12-18", incomePaise: 10.5, spentPaise: 0 })).toThrow(RangeError);
  });
});

describe("weekAhead", () => {
  it("gives today and the next 6 days, with dues counted per day", () => {
    const w = weekAhead("2026-12-29", ["2026-12-31", "2027-01-02", "2027-01-02", "2027-01-09"]);
    expect(w.map((d) => d.day)).toEqual(["2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03", "2027-01-04"]);
    expect(w.map((d) => d.dueCount)).toEqual([0, 0, 1, 0, 2, 0, 0]);
    expect(w[0]!.isToday).toBe(true);
    expect(w[0]!.weekday).toBe("Tue");
    expect(w[3]!.dayOfMonth).toBe(1);
  });
  it("counts an overdue payment on today", () => {
    expect(weekAhead("2026-12-18", ["2026-12-10"])[0]!.dueCount).toBe(1);
  });
});

describe("savingsChange", () => {
  it("compares the share saved with last month in whole points", () => {
    expect(savingsChange({ incomePaise: 100_000, leftPaise: 19_000 }, { incomePaise: 100_000, leftPaise: 17_000 })).toEqual({ savedPct: 19, changePoints: 2 });
  });
  it("has no change when last month had no income", () => {
    expect(savingsChange({ incomePaise: 100, leftPaise: 10 }, { incomePaise: 0, leftPaise: 0 })).toEqual({ savedPct: 10, changePoints: null });
  });
  it("nothing saved this month gives no share", () => {
    expect(savingsChange({ incomePaise: 100, leftPaise: -5 }, null)).toEqual({ savedPct: null, changePoints: null });
  });
});
