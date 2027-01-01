import { describe, expect, it } from "vitest";
import type { AlertDue, AlertRegular } from "@arthashastra/core/src/views/index";
import { dayChip, dueLine, lastLine, planLine, rangeWords, visitLine } from "../lib/alerts";
import { firedIds, planSlots, readPlan } from "../lib/plan";
import { addSeen, claimPopup, freePopup, readSeen } from "../lib/popup";

const due: AlertDue = { seriesId: "s", name: "Index Fund", kind: "sip", amountPaise: 500000, dueOn: "2026-12-19", daysUntil: 2, leastPaise: null, interval: "monthly", accountLast4: "1234", lastPaidOn: "2026-11-19", lastPaidPaise: 500000, range: null };
const shop: AlertRegular = { payeeId: "p", name: "Chicken Corner", category: "Groceries", weekday: "Sunday", on: "2026-12-20", daysUntil: 1, visits: 7, lowPaise: 50000, highPaise: 60000, monthlyPaise: 230000, months: [], thisMonthPaise: 110000, planPaise: null };

describe("words of an alert (CR-093)", () => {
  it("says when, how often and from where", () => {
    expect(dueLine(due)).toBe("Sat, 19 Dec · Every month · xx1234");
    expect([dayChip(0), dayChip(1), dayChip(3), dayChip(-1), dayChip(-2)]).toEqual(["Today", "Tomorrow", "In 3 days", "Yesterday", "2 days ago"]);
  });
  it("gives the last payment, or the usual range when it changes", () => {
    expect(lastLine(due)).toBe("Last time ₹5,000 on 19 Nov.");
    expect(lastLine({ ...due, range: { lowPaise: 220000, highPaise: 260000 } })).toContain("Usually ₹2,200 to ₹2,600.");
    expect(lastLine({ ...due, daysUntil: -1 })).toContain("not seen");
    expect(lastLine({ ...due, leastPaise: 62000 })).toBe("The least to pay is ₹620.");
    expect(lastLine({ ...due, lastPaidOn: null })).toBeNull();
  });
  it("tells what a shop costs and never what to do about it", () => {
    const over = { ...shop, planPaise: 100000 };
    const all = [visitLine(shop), planLine(shop), planLine(over), rangeWords(50000, 60000), rangeWords(55000, 55000)].join(" ");
    expect(all).toContain("7 of the last 8 Sundays");
    expect(all).toContain("₹500 to ₹600");
    expect(all).toContain("Your plan is ₹1,000");
    expect(all).not.toMatch(/stop|avoid|too much|over your|reduce|['\u2019]/i);
  });
});

describe("one pop-up at a time", () => {
  it("keeps the second one waiting", () => {
    expect(claimPopup("a")).toBe(true);
    expect(claimPopup("b")).toBe(false);
    freePopup("b");
    expect(claimPopup("b")).toBe(false);
    freePopup("a");
    expect(claimPopup("b")).toBe(true);
    freePopup("b");
  });
  it("remembers what was shown, also from a broken memory", () => {
    expect(readSeen(null)).toEqual([]);
    expect(readSeen("{}")).toEqual([]);
    expect(addSeen(["a", "b"], ["b", "c"])).toEqual(["a", "b", "c"]);
    expect(addSeen(Array.from({ length: 60 }, (_, i) => `x${i}`), ["new"])).toHaveLength(60);
  });
});

describe("notifications handed to the phone", () => {
  it("knows which were shown, and forgets them after a week", () => {
    const slots = planSlots([{ alertIds: ["c"], at: 2_000, title: "", body: "" }], [{ at: 1_000, ids: ["a", "b"] }], 1_500);
    expect(firedIds(slots, 1_500)).toEqual(["a", "b"]);
    expect(planSlots([], slots, 1_000 + 8 * 86_400_000)).toEqual([]);
    expect(readPlan([JSON.stringify(slots[0]), null, "{}", "x"])).toEqual([{ at: 1_000, ids: ["a", "b"] }]);
  });
});
