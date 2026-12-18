import { beforeEach, describe, expect, it } from "vitest";
import { ensureCategories, pairOwnMoves } from "../src/agents/index";
import type { SqlDb } from "../src/db/types";
import type { SyncEngine } from "../src/sync/engine";
import { categorySpend, dailySpend, dayDetail } from "../src/views/spend";
import { homeView } from "../src/views/index";
import { FakeServer, device, newKey, txn } from "./helpers";

const NOW = Date.parse("2026-12-10T12:00:00+05:30");
let db: SqlDb;
let engine: SyncEngine;
let n = 0;

async function spend(at: string, paise: number, over: Record<string, string | number | null> = {}): Promise<string> {
  n += 1;
  return engine.upsert("transactions", {
    id: `t${n}`,
    ...txn({ occurred_at: at, amount_paise: paise, source_hash: `h${n}` }),
    flow_type: "spending",
    category_id: "cat:spending.food_and_dining",
    label_source: "rule",
    ...over,
  });
}

beforeEach(async () => {
  n = 0;
  const d = await device(new FakeServer(), await newKey(), "dev-a", () => NOW);
  db = d.db;
  engine = d.engine;
  await ensureCategories({ db, engine });
  await engine.upsert("accounts", { id: "acc-1", kind: "bank", institution: "HDFC Bank", last4: "1234", is_own: 1 });
  await engine.upsert("accounts", { id: "acc-2", kind: "bank", institution: "ICICI Bank", last4: "5678", is_own: 1 });
});

describe("daily spend (Home graph)", () => {
  it("has a bar for every day of the month and adds up to what Home calls spent", async () => {
    await spend("2026-12-01T10:00:00+05:30", 10000);
    await spend("2026-12-01T20:00:00+05:30", 5000);
    await spend("2026-12-05T09:00:00+05:30", 20000, { category_id: "cat:spending.shopping" });
    const d = dailySpend(db, "2026-12", NOW);
    expect(d.days).toHaveLength(31);
    expect(d.days[0]).toMatchObject({ day: "2026-12-01", dayOfMonth: 1, paise: 15000, count: 2 });
    expect(d.days[4]!.paise).toBe(20000);
    expect(d.days[1]!.paise).toBe(0);
    expect(d.totalPaise).toBe(35000);
    expect(d.totalPaise).toBe(homeView(db, "2026-12", NOW).spentPaise);
    expect(d.peakDay).toBe("2026-12-05");
  });

  it("the average is over the days gone so far this month, and over all days in a past month", async () => {
    await spend("2026-12-02T10:00:00+05:30", 100000);
    expect(dailySpend(db, "2026-12", NOW).averagePaise).toBe(10000); // 10 days gone
    await spend("2026-11-02T10:00:00+05:30", 300000, { id: "nov" });
    expect(dailySpend(db, "2026-11", NOW).averagePaise).toBe(10000); // 30 days in November
  });

  it("puts a late night payment on the Indian day it happened", async () => {
    await spend("2026-12-03T00:30:00+05:30", 7000); // 2 Dec 19:00 in UTC, 3 Dec in India
    await spend("2026-12-03T23:50:00+05:30", 3000);
    const d = dailySpend(db, "2026-12", NOW);
    expect(d.days[2]!.paise).toBe(10000);
    expect(d.days[1]!.paise).toBe(0);
  });

  it("leaves out income, refunds, excluded lines and moves between your own accounts", async () => {
    await spend("2026-12-02T10:00:00+05:30", 1000);
    await spend("2026-12-02T10:00:00+05:30", 9999, { direction: "credit", flow_type: "income", category_id: "cat:income.salary" });
    await spend("2026-12-02T10:00:00+05:30", 8888, { status: "excluded" });
    await spend("2026-12-02T10:00:00+05:30", 7777, { flow_type: "refund", category_id: null });
    await spend("2026-12-02T10:00:00+05:30", 500000, { account_id: "acc-1" });
    await spend("2026-12-02T10:00:30+05:30", 500000, { account_id: "acc-2", direction: "credit", flow_type: null, category_id: null });
    expect(dailySpend(db, "2026-12", NOW).totalPaise).toBe(501000);
    await pairOwnMoves({ db, engine });
    expect(dailySpend(db, "2026-12", NOW).totalPaise).toBe(1000);
    expect(dailySpend(db, "2026-12", NOW).totalPaise).toBe(homeView(db, "2026-12", NOW).spentPaise);
  });

  it("keeps the month edges right whatever offset the time was stored with", async () => {
    await spend("2026-11-30T23:00:00+05:30", 1000); // still November in India
    await spend("2026-12-01T00:10:00+05:30", 2000); // December in India
    await spend("2026-12-31T23:30:00+05:30", 4000);
    await spend("2026-12-31T18:40:00.000Z", 8000); // 1 Jan 00:10 in India
    expect(dailySpend(db, "2026-12", NOW).totalPaise).toBe(6000);
    expect(homeView(db, "2026-12", NOW).spentPaise).toBe(6000);
    expect(dailySpend(db, "2026-11", NOW).totalPaise).toBe(1000);
  });

  it("is empty and safe with no transactions", () => {
    const d = dailySpend(db, "2026-12", NOW);
    expect(d.totalPaise).toBe(0);
    expect(d.peakDay).toBeNull();
    expect(d.days).toHaveLength(31);
  });
});

describe("spend by category (Home)", () => {
  it("lists categories biggest first with the change from last month", async () => {
    await spend("2026-12-02T10:00:00+05:30", 30000);
    await spend("2026-12-03T10:00:00+05:30", 20000, { category_id: "cat:spending.shopping" });
    await spend("2026-12-04T10:00:00+05:30", 5000, { category_id: "cat:spending.shopping" });
    await spend("2026-11-04T10:00:00+05:30", 20000);
    const c = categorySpend(db, "2026-12");
    expect(c.map((x) => [x.name, x.paise, x.count])).toEqual([
      ["Food and dining", 30000, 1],
      ["Shopping", 25000, 2],
    ]);
    expect(c[0]).toMatchObject({ previousPaise: 20000, changePct: 50 });
    expect(c[1]).toMatchObject({ previousPaise: 0, changePct: null });
  });

  it("counts a line with no category as Not labelled yet", async () => {
    await spend("2026-12-02T10:00:00+05:30", 4000, { category_id: null, flow_type: null, label_source: null });
    expect(categorySpend(db, "2026-12")[0]).toMatchObject({ key: null, name: "Not labelled yet", paise: 4000 });
  });

  it("adds up to the month total", async () => {
    await spend("2026-12-02T10:00:00+05:30", 1234);
    await spend("2026-12-03T10:00:00+05:30", 4321, { category_id: "cat:spending.shopping" });
    await spend("2026-12-04T10:00:00+05:30", 999, { category_id: null, flow_type: null, label_source: null });
    expect(categorySpend(db, "2026-12").reduce((a, c) => a + c.paise, 0)).toBe(dailySpend(db, "2026-12", NOW).totalPaise);
  });
});

describe("one day (tap a date)", () => {
  it("lists that day, newest last, with the day total and a split by category", async () => {
    await spend("2026-12-05T08:10:00+05:30", 12000);
    await spend("2026-12-05T19:45:00+05:30", 30000, { category_id: "cat:spending.shopping" });
    await spend("2026-12-06T09:00:00+05:30", 99999);
    const d = dayDetail(db, "2026-12-05");
    expect(d.day).toBe("2026-12-05");
    expect(d.totalPaise).toBe(42000);
    expect(d.items.map((i) => [i.time, i.amountPaise])).toEqual([["08:10", 12000], ["19:45", 30000]]);
    expect(d.categories.map((c) => [c.name, c.paise])).toEqual([["Shopping", 30000], ["Food and dining", 12000]]);
    expect(d.items[0]!.id).toBeTruthy();
  });

  it("a day with nothing is empty", () => {
    const d = dayDetail(db, "2026-12-07");
    expect(d.items).toEqual([]);
    expect(d.totalPaise).toBe(0);
  });
});
