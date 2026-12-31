import { beforeEach, describe, expect, it } from "vitest";
import { monthWeeks } from "../src/agents/days";
import { countInNextMonth } from "../src/agents/month";
import { ensureCategories } from "../src/agents/label";
import { totalBehind } from "../src/views/behind";
import { flowTotals } from "../src/views/flow";
import { activityDays, activityList, dayRange, monthRange } from "../src/views/index";
import { FakeServer, device, newKey } from "./helpers";

const NOW = Date.parse("2027-01-05T21:00:00+05:30");
let env: Awaited<ReturnType<typeof device>>;
let bank: string;
let n = 0;

const pay = (at: string, paise: number, category: string): Promise<string> => {
  n += 1;
  return env.engine.upsert("transactions", {
    account_id: bank, occurred_at: at, amount_paise: paise, direction: category.startsWith("income") ? "credit" : "debit", mode: "upi", status: "auto", source: "sms", source_hash: `d${n}`,
    category_id: `cat:${category}`, flow_type: category.split(".")[0]!, label_source: "rule", rule_id: "x", confidence: 1,
  } as never);
};
const on = (day: string) => activityList(env.db, { month: day.slice(0, 7), day });

beforeEach(async () => {
  env = await device(new FakeServer(), await newKey(), "dev-a", () => NOW);
  await ensureCategories(env as never);
  bank = await env.engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "1234" });
});

describe("one day of Activity (CR-089)", () => {
  it("starts and ends at midnight in India, however the time is stored", async () => {
    const first = await pay("2026-12-12T00:00:00+05:30", 100, "spending.shopping");
    const last = await pay("2026-12-12T18:29:59Z", 200, "spending.shopping"); // 23:59:59 in India
    await pay("2026-12-11T18:29:59Z", 400, "spending.shopping");
    await pay("2026-12-13T00:00:00+05:30", 800, "spending.shopping");
    expect(on("2026-12-12").map((t) => t.id)).toEqual([last, first]);
    expect(on("2026-12-14")).toEqual([]);
  });

  it("narrows by filter and search", async () => {
    await pay("2026-12-12T10:00:00+05:30", 54000, "spending.shopping");
    await pay("2026-12-12T11:00:00+05:30", 8500000, "income.salary");
    await pay("2026-12-15T11:00:00+05:30", 54000, "spending.shopping");
    const day = "2026-12-12";
    expect(activityList(env.db, { day, filter: "income" }).map((t) => t.amountPaise)).toEqual([8500000]);
    expect(activityList(env.db, { day, query: "540" })).toHaveLength(1);
    expect([...activityDays(env.db, "2026-12", { filter: "income" })]).toEqual([day]);
    expect([...activityDays(env.db, "2026-12")].sort()).toEqual([day, "2026-12-15"]);
  });

  it("agrees with the month, the dots and the payments behind its totals, also for a payment moved to the next month", async () => {
    await pay("2026-12-31T10:00:00+05:30", 54000, "spending.shopping");
    const rent = await pay("2026-12-31T11:00:00+05:30", 1800000, "spending.rent_and_housing");
    await pay("2027-01-01T09:00:00+05:30", 700, "spending.shopping");
    await pay("2027-01-03T09:00:00+05:30", 900, "income.salary");
    await countInNextMonth(env, [rent]);

    expect(on("2026-12-31")).toHaveLength(2); // still shown on its real day
    expect(on("2027-01-01").map((t) => t.id)[0]).toBe(rent); // and first on the 1st, where it counts
    for (const month of ["2026-12", "2027-01"]) {
      const whole = monthRange(month);
      const days = monthWeeks(month).flat().filter((d): d is string => d !== null);
      const each = days.map((d) => flowTotals(env.db, dayRange(d).from, dayRange(d).to));
      const all = flowTotals(env.db, whole.from, whole.to);
      expect(each.reduce((a, t) => a + t.spentPaise, 0)).toBe(all.spentPaise);
      expect(each.reduce((a, t) => a + t.incomePaise, 0)).toBe(all.incomePaise);
      days.forEach((d, i) => expect(totalBehind(env.db, { of: "spent", month, day: d }).totalPaise).toBe(each[i]!.spentPaise));
      expect(days.filter((d) => on(d).length > 0)).toEqual([...activityDays(env.db, month)].sort());
    }
  });
});

describe("the weeks of a month", () => {
  it("run from Monday to Sunday and hold every day once", () => {
    const dec = monthWeeks("2026-12");
    expect(dec[0]).toEqual([null, "2026-12-01", "2026-12-02", "2026-12-03", "2026-12-04", "2026-12-05", "2026-12-06"]);
    expect(dec.every((w) => w.length === 7)).toBe(true);
    expect(monthWeeks("2028-02").flat().filter(Boolean)).toHaveLength(29);
    expect(monthWeeks("2027-02")).toHaveLength(4); // 1 February 2027 is a Monday
  });
});
