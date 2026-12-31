import { describe, expect, it } from "vitest";
import type { ActivityItem } from "@arthashastra/core/src/views/index";
import { byDay, dayName } from "../lib/activity";
import { longDay } from "../lib/format";
import { amountOf } from "../lib/kind";
import { activityHref, backTarget, isDay, paymentsHref, readTotal } from "../lib/nav";

const row = (id: string, day: string, amountPaise: number, direction: "debit" | "credit", list: ActivityItem["list"] = direction === "credit" ? "income" : "expenses", duplicate = false): ActivityItem => ({ id, payee: "P", categoryLabel: "C", day, amountPaise, direction, accountLast4: null, flow: null, needsReview: false, list, time: "10:00", duplicate, notPayment: false, countsIn: null, canMove: false });

describe("Activity days", () => {
  it("adds up each day and leaves own account moves out", () => {
    const days = byDay([row("a", "2026-12-18", 500, "debit"), row("b", "2026-12-18", 2000, "credit"), row("c", "2026-12-18", 9900, "debit", "own"), row("d", "2026-12-17", 100, "debit")]);
    expect(days.map((d) => [d.day, d.netPaise, d.items.length])).toEqual([["2026-12-18", 1500, 3], ["2026-12-17", -100, 1]]);
  });
  it("leaves investments and duplicates out, and shows no amount for a day with nothing else", () => {
    expect(byDay([row("a", "2026-12-18", 500, "debit"), row("b", "2026-12-18", 500, "debit", "expenses", true)])[0]!.netPaise).toBe(-500);
    expect(byDay([row("a", "2026-12-18", 500, "debit", "investments")])[0]!.netPaise).toBeNull();
    expect(byDay([row("a", "2026-12-18", 500, "debit", "refund")])[0]!.netPaise).toBe(500);
  });
  it("puts payments moved into the month first, and does not add up those moved out (CR-080)", () => {
    const moved = { ...row("m", "2026-12-31", 1800, "debit"), countsIn: "2027-01" };
    const jan = byDay([row("a", "2027-01-02", 100, "debit"), moved], "2027-01");
    expect(jan.map((d) => [d.movedFrom, d.netPaise])).toEqual([["2026-12", -1800], [null, -100]]);
    const dec = byDay([row("c", "2026-12-31", 540, "debit"), moved], "2026-12");
    expect(dec.map((d) => [d.movedFrom, d.netPaise, d.items.length])).toEqual([[null, -540, 2]]);
    expect(byDay([moved])[0]).toMatchObject({ day: "2026-12-31", movedFrom: null, netPaise: -1800 }); // a search has no month
  });
  it("names today and yesterday, and the year when it is another one", () => {
    expect(dayName("2026-12-18", "2026-12-18")).toBe("Today, 18 Dec");
    expect(dayName("2026-12-31", "2027-01-01")).toBe("Yesterday, 31 Dec 2026");
    expect(dayName("2026-12-14", "2026-12-18")).toBe("14 Dec");
  });
  it("keeps the filter and the month in the address used to come back", () => {
    expect(activityHref("all")).toBe("/activity");
    expect(activityHref("income", "2026-11")).toBe("/activity?filter=income&month=2026-11");
    expect(activityHref("all", "2026-12", "2026-12-12")).toBe("/activity?month=2026-12&day=2026-12-12");
  });
  it("takes only a real day from the address (CR-089)", () => {
    expect(["2026-12-12", "2028-02-29"].every(isDay)).toBe(true);
    expect(["2026-02-31", "2026-13-01", "12 Dec", "", undefined, ["2026-12-12"]].some(isDay)).toBe(false);
    expect(longDay("2026-12-12")).toBe("Saturday, 12 December");
  });
});

describe("the sign of an amount", () => {
  it("is a minus only for an expense", () => {
    expect(amountOf("expenses", 50000)).toBe("−₹500");
    expect(amountOf("income", 50000)).toBe("+₹500");
    expect(amountOf("refund", 50000)).toBe("+₹500");
    expect(amountOf("investments", 50000)).toBe("₹500");
    expect(amountOf("own", 50000)).toBe("₹500");
  });
});

describe("the address of a total", () => {
  const read = (href: string) => Object.fromEntries(new URL(href, "https://app.test").searchParams);
  it("comes back as it was sent, and its way back stays usable", () => {
    const q = { of: "spent", month: "2026-11", category: "spending.food_and_dining" } as const;
    const inner = paymentsHref(q, { name: "Food: eating out", from: "/(tabs)?month=2026-11" });
    expect(readTotal(read(inner), "2026-12")).toEqual(q);
    expect(backTarget(inner, "/activity")).toBe(inner);
    expect(read(inner)["from"]).toBe("/(tabs)?month=2026-11");
  });
  it("ignores what it does not understand", () => {
    expect(readTotal({ of: "x", month: "2026-13", day: "yesterday", group: "none" }, "2026-12")).toEqual({ of: "spent", month: "2026-12" });
    expect(readTotal({ day: "2026-11-05" }, "2026-12")).toEqual({ of: "spent", month: "2026-11", day: "2026-11-05" });
  });
});
