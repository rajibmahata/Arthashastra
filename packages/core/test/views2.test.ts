import { beforeAll, describe, expect, it } from "vitest";
import { accountList, activityList, categoryOptions, dueCalendar, latestMonth, maskUpi, reviewCount, seedDemo, transactionDetail } from "../src/views/index";
import type { SqlDb } from "../src/db/types";
import { FakeServer, device, newKey, txn } from "./helpers";

const NOW = Date.parse("2026-12-16T09:00:00+05:30");
let db: SqlDb;
beforeAll(async () => {
  const d = await device(new FakeServer(), await newKey(), "dev-1", () => NOW);
  db = d.db;
  await seedDemo(d, { now: NOW });
  await d.engine.upsert("payment_ids", { account_id: accountList(db)[0]!.id, kind: "upi", value: "asha@demobank" });
});

describe("accounts", () => {
  it("lists own accounts with counts and masked UPI ids", () => {
    const [a] = accountList(db);
    expect(a).toMatchObject({ kind: "bank", institution: "Demo Bank", last4: "1234", name: "Demo Bank savings", lastDay: "2026-12-15" });
    expect(a!.transactions).toBeGreaterThan(80);
    expect(a!.upiIds.map((u) => u.value)).toEqual(["asha@demobank"]);
    expect(maskUpi("asha@demobank")).toBe("as***@demobank");
    expect(maskUpi("nohandle")).toBe("no***");
  });
});

describe("transaction detail", () => {
  it("explains a labelled payment: who labelled it, by which rule, from which source", () => {
    const row = activityList(db, { query: "Cafe Mira", limit: 1 })[0]!;
    const d = transactionDetail(db, row.id)!;
    expect(d).toMatchObject({ payee: "Cafe Mira", direction: "debit", mode: "UPI", categoryKey: "spending.food_and_dining", labelledBy: "The merchant list", ruleId: "demo.seed", needsReview: false });
    expect(d.account).toBe("Demo Bank savings xx1234");
    expect(d.time).toBe("10:00");
  });
  it("marks one that needs a label", () => {
    const row = activityList(db, { filter: "review", limit: 1 })[0]!;
    const d = transactionDetail(db, row.id)!;
    expect(d.needsReview).toBe(true);
    expect(d.categoryKey).toBeNull();
    expect(d.labelledBy).toBe("Not labelled yet");
  });
  it("returns null for a missing or deleted id", () => {
    expect(transactionDetail(db, "nope")).toBeNull();
  });
});

describe("category options", () => {
  it("are the level 2 system categories grouped by their top level", () => {
    const o = categoryOptions(db);
    expect(o.length).toBeGreaterThan(40);
    expect(o.find((c) => c.key === "spending.groceries")).toEqual({ key: "spending.groceries", name: "Groceries", group: "Spending" });
    expect(o.every((c) => c.key.includes("."))).toBe(true);
  });
});

describe("recurring calendar", () => {
  it("lays the due dates of a month on a Monday first grid", () => {
    const cal = dueCalendar(db, "2026-12");
    expect(cal.weeks.every((w) => w.length === 7)).toBe(true);
    expect(cal.weeks[0]!.findIndex((c) => c?.dayOfMonth === 1)).toBe(1); // 1 Dec 2026 is a Tuesday
    expect(cal.count).toBeGreaterThan(3);
    const cells = cal.weeks.flat().filter((c) => c && c.items.length > 0);
    expect(cells.reduce((n, c) => n + c!.items.length, 0)).toBe(cal.count);
    expect(cal.totalPaise).toBeGreaterThan(0);
  });
  it("steps backward and forward, so other months show the same payments", () => {
    expect(dueCalendar(db, "2026-10").count).toBeGreaterThan(0);
    expect(dueCalendar(db, "2027-03").count).toBeGreaterThan(0);
  });
});

describe("month and review helpers for Activity", () => {
  it("counts what needs a label and finds the newest month", async () => {
    expect(reviewCount(db)).toBe(activityList(db, { filter: "review", limit: 1000 }).length);
    expect(latestMonth(db)).toBe("2026-12");
    const empty = await device(new FakeServer(), await newKey(), "dev-9", () => NOW);
    expect(latestMonth(empty.db)).toBeNull();
    expect(reviewCount(empty.db)).toBe(0);
  });
  it("orders by the moment, whatever time zone the text was written in", async () => {
    const d = await device(new FakeServer(), await newKey(), "dev-8", () => NOW);
    await d.engine.upsert("transactions", { id: "early", ...txn({ occurred_at: "2026-12-05T10:00:00+05:30" }) }); // 04:30 UTC
    await d.engine.upsert("transactions", { id: "late", ...txn({ occurred_at: "2026-12-05T06:00:00.000Z" }) });
    expect(activityList(d.db).map((t) => t.id)).toEqual(["late", "early"]);
  });
});

describe("payments without a payee", () => {
  it("says cash withdrawal for an ATM, not unknown payee", async () => {
    const d = await device(new FakeServer(), await newKey(), "dev-7", () => NOW);
    await d.engine.upsert("transactions", { id: "atm", ...txn({ mode: "atm" }) });
    expect(activityList(d.db)[0]!.payee).toBe("Cash withdrawal");
    expect(transactionDetail(d.db, "atm")!.payee).toBe("Cash withdrawal");
  });
});
