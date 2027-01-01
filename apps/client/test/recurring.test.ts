import { describe, expect, it } from "vitest";
import { lineWords, monthChange } from "../lib/recurring";

const line = { purposeName: "Bills", state: "paid", paidPaise: 110_000, toComePaise: 0, times: 1, last: { day: "2026-12-12", paise: 110_000 }, dueOn: null, daysUntil: null, usualPaise: null, changePaise: null } as const;
const words = (over: object, current = true, before: string | null = "2026-11"): unknown[] => {
  const w = lineWords({ ...line, ...over }, current, before);
  return [w.sub.replace("\u00a0", " "), w.state, w.tone, w.paise];
};

describe("one row of a month", () => {
  it("says what is still to come, with the last payment", () => {
    const due = { paidPaise: 0, toComePaise: 120_000, last: { day: "2026-11-12", paise: 110_000 } };
    expect(words({ ...due, state: "late", daysUntil: -4, dueOn: "2026-12-12" })).toEqual(["Bills · last ₹1,100 on 12 Nov", "Not seen yet", "late", 120_000]);
    expect(words({ ...due, state: "due", daysUntil: 3, dueOn: "2026-12-19" })).toEqual(["Bills · last ₹1,100 on 12 Nov", "In 3 days", "soon", 120_000]);
    expect(words({ ...due, state: "due", last: null })).toEqual(["Bills · no payment yet", "No due date yet", "plain", 120_000]);
    expect(words({ ...due, state: "due", last: { day: "2026-11-12", paise: 0 } })[0]).toBe("Bills · last 12 Nov");
  });
  it("says what was paid", () => {
    expect(words({})).toEqual(["Bills · paid 12 Dec", "Paid", "paid", 110_000]);
    expect(words({ times: 3 })[0]).toBe("Bills · 3 times, last 12 Dec");
    expect(words({ state: "shop", usualPaise: 420_000 })).toEqual(["Bills · last ₹1,100 on 12 Dec", "of about ₹4,200", "plain", 110_000]);
  });
  it("compares a past month with the one before", () => {
    expect([{ changePaise: 0 }, { changePaise: 6_000 }, { changePaise: -9_000 }, {}].map((o) => words(o, false, "2026-10")[1])).toEqual(["Same as October", "₹60 more", "₹90 less", "Not in October"]);
    expect(words({}, false, null)[1]).toBe("");
  });
  it("compares the totals", () => {
    expect([monthChange(500, 500, "2026-10"), monthChange(92_000, 50_000, "2026-10"), monthChange(0, 50_000, "2026-10")]).toEqual(["The same as October", "₹420 more than October", "₹500 less than October"]);
  });
});
