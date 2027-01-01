import { beforeAll, describe, expect, it } from "vitest";
import { activityList, alertList, groupHoldings, homeView, monthRange, recurringView, seedDemo, shiftMonth, upcomingDues, wealthView } from "../src/views/index";
import type { SqlDb } from "../src/db/types";
import { FakeServer, device, newKey } from "./helpers";

const NOW = Date.parse("2026-12-16T09:00:00+05:30");
let db: SqlDb;

beforeAll(async () => {
  const d = await device(new FakeServer(), await newKey(), "dev-1", () => NOW);
  db = d.db;
  await seedDemo(d, { now: NOW });
});

describe("months", () => {
  it("uses IST calendar months", () => {
    expect(monthRange("2026-12")).toEqual({ from: "2026-11-30T18:30:00.000Z", to: "2026-12-31T18:30:00.000Z" });
    expect(monthRange("2026-12").to).toBe(monthRange("2027-01").from);
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", 1)).toBe("2027-01");
  });
});

describe("home", () => {
  it("adds up: income - spent = left, groups sum to spent", () => {
    const h = homeView(db, "2026-12", NOW);
    expect(h.incomePaise).toBe(12_000_000);
    expect(Object.values(h.groups).reduce((a, b) => a + b, 0)).toBe(h.spentPaise);
    expect(h.leftPaise).toBe(h.incomePaise - h.spentPaise);
    expect(h.groups.investments).toBe(1_500_000);
    expect(h.groups.transfers).toBe(1_080_000);
    expect(Number.isInteger(h.spentPaise)).toBe(true);
  });
  it("counts what needs a label and says so in words", () => {
    const h = homeView(db, "2026-12", NOW);
    expect(h.needsReview).toBe(2);
    expect(h.insights.some((i) => i.startsWith("2 payments need a label"))).toBe(true);
    expect(h.insights.join(" ")).not.toContain("'");
  });
  it("lists dues soonest first, none already paid this cycle", () => {
    const h = homeView(db, "2026-12", NOW);
    const days = h.dues.map((d) => d.daysUntil);
    expect([...days].sort((a, b) => a - b)).toEqual(days);
    expect(h.dues[0]?.name).toBe("Home Loan EMI");
    expect(h.dues[0]?.daysUntil).toBe(3);
  });
  it("is empty only without transactions", () => {
    expect(homeView(db, "2026-12", NOW).empty).toBe(false);
  });
  it("another month has no income of this month", () => {
    expect(homeView(db, "2027-03", NOW).incomePaise).toBe(0);
  });
});

describe("activity", () => {
  it("is newest first and masks nothing it should not show", () => {
    const all = activityList(db, { month: "2026-12" });
    const days = all.map((t) => t.day);
    expect([...days].sort().reverse()).toEqual(days);
    expect(all[0]?.accountLast4).toBe("1234");
  });
  it("filters income, investments and review", () => {
    expect(activityList(db, { filter: "income", month: "2026-12" })).toHaveLength(1);
    expect(activityList(db, { filter: "investments", month: "2026-12" })[0]?.payee).toBe("Index Fund SIP");
    const review = activityList(db, { filter: "review" });
    expect(review).toHaveLength(2);
    expect(review.every((t) => t.categoryLabel === "Needs a label")).toBe(true);
  });
  it("searches payee and amount in rupees; a percent sign is just text", () => {
    expect(activityList(db, { query: "aarav" }).every((t) => t.payee === "Aarav Stores")).toBe(true);
    expect(activityList(db, { query: "2,100" }).every((t) => t.amountPaise === 210_000)).toBe(true);
    expect(activityList(db, { query: "2,100" }).map((t) => t.payee)).toContain("Unknown payee");
    expect(activityList(db, { query: "100%" })).toEqual([]);
  });
});

describe("recurring", () => {
  let r: ReturnType<typeof recurringView>;
  beforeAll(() => {
    r = recurringView(db, NOW);
  });
  it("finds EMIs, subscriptions, bills and the SIP apart from fixed costs", () => {
    const g = Object.fromEntries(r.expenses.groups.map((x) => [x.id, x]));
    expect(g["loans"]).toMatchObject({ monthlyPaise: 2_750_000, entries: { length: 2 } });
    expect(g["subscriptions"]?.entries).toHaveLength(5);
    expect(g["bills"]).toMatchObject({ monthlyPaise: 800_000, entries: { length: 4 } });
    expect(g["home"]).toMatchObject({ monthlyPaise: 1_080_000, entries: { length: 1 } }); // rent to the landlord
    expect(r.investments).toMatchObject({ monthlyPaise: 1_500_000, groups: [{ id: "investment.mutual_funds", name: "Mutual funds" }] });
    expect(r.entries.filter((e) => e.list === "income")).toHaveLength(1);
    // the sections add up, and no investment is in the expenses
    expect(r.expenses.monthlyPaise).toBe(r.expenses.groups.reduce((a, x) => a + x.monthlyPaise, 0));
    expect(r.fixedCostsPaise).toBe(r.expenses.monthlyPaise - r.expenses.groups.flatMap((x) => x.shops).reduce((a, x) => a + x.monthlyPaise, 0));
  });
  it("raises a radar card for the price change", () => {
    expect(r.radar.some((a) => a.text.includes("Video Streaming"))).toBe(true);
  });
  it("upcoming includes the next cycle of what was paid this month", () => {
    expect(upcomingDues(db, "2026-12-16", 62).length).toBeGreaterThan(r.expenses.groups.length);
  });
});

describe("wealth", () => {
  it("net worth = holdings + other assets + cash - loans", () => {
    const w = wealthView(db);
    expect(w.holdingsPaise).toBe(205_000_000);
    expect(w.otherAssetsPaise).toBe(36_000_000);
    expect(w.cashPaise).toBe(18_450_000);
    expect(w.loansPaise).toBe(57_000_000);
    expect(w.netPaise).toBe(w.holdingsPaise + w.otherAssetsPaise + w.cashPaise - w.loansPaise);
    expect(w.items.map((i) => i.valuePaise)).toEqual([...w.items.map((i) => i.valuePaise)].sort((a, b) => b - a));
  });
});

describe("alerts", () => {
  it("lists open alerts with plain titles", () => {
    const a = alertList(db, NOW);
    expect(a.some((x) => x.title === "Price changed")).toBe(true);
    // screens show the rupee sign, never the plain-text "Rs" of a notification
    expect(a.map((x) => x.body).join(" ")).not.toContain("Rs ");
    expect(a.find((x) => x.title === "Price changed")?.body).toContain("₹649");
  });
});

describe("groupHoldings", () => {
  const item = (id: string, kind: string, valuePaise: number) => ({ id, name: id, kind, source: "CAS statement", asOf: "2026-11-30", valuePaise });
  it("groups by type, biggest group first, biggest holding first, with a subtotal", () => {
    const groups = groupHoldings([
      item("s1", "equity", 100),
      item("f1", "mutual_fund", 500),
      item("s2", "equity", 900),
      item("b1", "bond", 300),
      item("x1", "gold_coin", 50),
    ]);
    expect(groups.map((g) => [g.title, g.totalPaise])).toEqual([
      ["Shares and trusts", 1000],
      ["Mutual funds and ETFs", 500],
      ["Bonds and gold bonds", 300],
      ["Other assets", 50],
    ]);
    expect(groups[0]!.items.map((i) => i.id)).toEqual(["s2", "s1"]);
    expect(groupHoldings([])).toEqual([]);
  });
  it("the demo data groups without losing a rupee", () => {
    const w = wealthView(db);
    expect(groupHoldings(w.items).reduce((n, g) => n + g.totalPaise, 0)).toBe(w.items.reduce((n, i) => n + i.valuePaise, 0));
  });
});
