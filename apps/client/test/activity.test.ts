import { describe, expect, it } from "vitest";
import type { ActivityItem } from "@arthashastra/core/src/views/index";
import { byDay, dayName } from "../lib/activity";
import { activityHref } from "../lib/nav";

const row = (id: string, day: string, amountPaise: number, direction: "debit" | "credit", flow: string | null = null): ActivityItem => ({ id, payee: "P", categoryLabel: "C", day, amountPaise, direction, accountLast4: null, flow, needsReview: false });

describe("Activity days", () => {
  it("adds up each day and leaves own account moves out", () => {
    const days = byDay([row("a", "2026-12-18", 500, "debit"), row("b", "2026-12-18", 2000, "credit"), row("c", "2026-12-18", 9900, "debit", "own_move"), row("d", "2026-12-17", 100, "debit")]);
    expect(days.map((d) => [d.day, d.netPaise, d.items.length])).toEqual([["2026-12-18", 1500, 3], ["2026-12-17", -100, 1]]);
  });
  it("names today and yesterday, and the year when it is another one", () => {
    expect(dayName("2026-12-18", "2026-12-18")).toBe("Today, 18 Dec");
    expect(dayName("2026-12-31", "2027-01-01")).toBe("Yesterday, 31 Dec 2026");
    expect(dayName("2026-12-14", "2026-12-18")).toBe("14 Dec");
  });
  it("keeps the filter and the month in the address used to come back", () => {
    expect(activityHref("all")).toBe("/activity");
    expect(activityHref("income", "2026-11")).toBe("/activity?filter=income&month=2026-11");
  });
});
