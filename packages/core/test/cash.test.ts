import { beforeEach, describe, expect, it } from "vitest";
import type { SqlDb } from "../src/db/types";
import type { SyncEngine } from "../src/sync/engine";
import { addCashExpense, applyCashTracking, cashAccount, cashInHand, cashTracking, parseRupeesToPaise, setCashTracking } from "../src/agents/cash";
import { ensureCategories } from "../src/agents/label";
import { homeView, wealthView } from "../src/views/index";
import { categoryDetail } from "../src/views/spend";
import { runPipeline } from "../src/agents/pipeline";
import { FakeServer, device, newKey, txn } from "./helpers";

const NOW = Date.parse("2026-12-10T12:00:00+05:30");
let db: SqlDb;
let engine: SyncEngine;
const env = (): { db: SqlDb; engine: SyncEngine } => ({ db, engine });
const base = { categoryKey: "spending.groceries", day: "2026-12-10" };

beforeEach(async () => {
  const d = await device(new FakeServer(), await newKey(), "dev-a", () => NOW);
  db = d.db;
  engine = d.engine;
  await ensureCategories(env());
});

describe("parsing the amount", () => {
  it("reads rupees and paise exactly, never as a float", () => {
    expect(parseRupeesToPaise("80")).toBe(8000);
    expect(parseRupeesToPaise("1,250.50")).toBe(125_050);
    expect(parseRupeesToPaise("₹ 0.07")).toBe(7);
    expect(parseRupeesToPaise("19.9")).toBe(1990);
    expect(parseRupeesToPaise("0.1")).toBe(10);
  });
  it("refuses what is not a clean amount", () => {
    for (const bad of ["", "0", "0.00", "-5", "12.345", "1e3", "abc", "1.2.3", "9999999999"]) expect(parseRupeesToPaise(bad)).toBeNull();
  });
});

describe("adding a cash expense", () => {
  it("records a labelled debit on the Cash account", async () => {
    const r = await addCashExpense(env(), { ...base, amountPaise: 12_000, note: "vegetables", payee: "Sabzi wala", key: "form-0001" }, NOW);
    expect(r.created).toBe(true);
    const t = engine.get("transactions", r.id)!;
    expect(t).toMatchObject({ amount_paise: 12_000, direction: "debit", flow_type: "spending", category_id: "cat:spending.groceries", label_source: "user", rule_id: "user.manual", status: "confirmed", source: "manual", mode: "cash", notes: "vegetables", ref_no: null });
    const account = engine.get("accounts", String(t["account_id"]))!;
    expect(account).toMatchObject({ kind: "wallet", institution: "Cash", is_own: 1 });
    expect(await cashAccount(env())).toBe(t["account_id"]);
  });

  it("a double tap or a retry with the same key makes one entry", async () => {
    const a = await addCashExpense(env(), { ...base, amountPaise: 5000, key: "form-0002" }, NOW);
    const b = await addCashExpense(env(), { ...base, amountPaise: 5000, key: "form-0002" }, NOW);
    expect(b).toEqual({ id: a.id, created: false });
    expect(db.all("SELECT 1 FROM transactions WHERE deleted = 0")).toHaveLength(1);
    await addCashExpense(env(), { ...base, amountPaise: 5000, key: "form-0003" }, NOW); // a second, real entry of the same amount
    expect(db.all("SELECT 1 FROM transactions WHERE deleted = 0")).toHaveLength(2);
  });

  it("keeps the real time today and noon on an earlier day, in India time", async () => {
    const today = await addCashExpense(env(), { ...base, amountPaise: 100, key: "form-0004" }, NOW);
    const before = await addCashExpense(env(), { ...base, day: "2026-12-03", amountPaise: 100, key: "form-0005" }, NOW);
    expect(engine.get("transactions", today.id)!["occurred_at"]).toBe(new Date(NOW).toISOString());
    expect(engine.get("transactions", before.id)!["occurred_at"]).toBe("2026-12-03T12:00:00+05:30");
  });

  it("refuses a bad amount, category, day or a day in the future", async () => {
    const bad = (over: object): Promise<unknown> => addCashExpense(env(), { ...base, amountPaise: 100, key: "form-0006", ...over }, NOW);
    await expect(bad({ amountPaise: 0 })).rejects.toThrow("amount");
    await expect(bad({ amountPaise: 1.5 })).rejects.toThrow("amount");
    await expect(bad({ categoryKey: "income.salary" })).rejects.toThrow("spent on");
    await expect(bad({ day: "10-12-2026" })).rejects.toThrow("day");
    await expect(bad({ day: "2026-12-11" })).rejects.toThrow("future");
    await expect(bad({ day: "2026-02-31" })).rejects.toThrow("day");
    expect(db.all("SELECT 1 FROM transactions")).toHaveLength(0);
  });

  it("counts as spending on Home", async () => {
    await addCashExpense(env(), { ...base, amountPaise: 30_000, key: "form-0007" }, NOW);
    expect(homeView(db, "2026-12", NOW).spentPaise).toBe(30_000);
  });
});

describe("ATM withdrawals and cash in hand", () => {
  async function atm(id: string, rupees: number, over: Record<string, string | number | null> = {}): Promise<void> {
    await engine.upsert("transactions", { id, ...txn({ occurred_at: "2026-12-05T10:00:00+05:30", amount_paise: rupees * 100, source_hash: `h${id}` }), mode: "atm", flow_type: "spending", category_id: "cat:spending.cash", label_source: "rule", rule_id: "spending.cash.atm", ...over });
  }

  it("by default a withdrawal is spending and nothing changes", async () => {
    await atm("a1", 5000);
    expect(cashTracking(db)).toBe(false);
    expect(await applyCashTracking(env())).toBe(0);
    expect(homeView(db, "2026-12", NOW).spentPaise).toBe(500_000);
  });

  it("with tracking on, the withdrawal is a move and only what you spend counts", async () => {
    await atm("a1", 5000);
    await addCashExpense(env(), { ...base, amountPaise: 30_000, key: "form-0008" }, NOW);
    expect(homeView(db, "2026-12", NOW).spentPaise).toBe(500_000 + 30_000); // the same rupees counted twice
    expect(await setCashTracking(env(), true)).toBe(1);
    expect(homeView(db, "2026-12", NOW).spentPaise).toBe(30_000); // counted once
    expect(cashInHand(db)).toMatchObject({ tracking: true, withdrawnPaise: 500_000, spentPaise: 30_000, inHandPaise: 470_000, entries: 1 });
  });

  it("is repeatable and reversible, and never touches a withdrawal you labelled by hand", async () => {
    await atm("a1", 5000);
    await atm("a2", 2000, { label_source: "user", rule_id: "user.manual", status: "confirmed" });
    expect(await setCashTracking(env(), true)).toBe(1);
    expect(await applyCashTracking(env())).toBe(0); // again: nothing more to do
    expect(engine.get("transactions", "a2")).toMatchObject({ flow_type: "spending" });
    expect(await setCashTracking(env(), false)).toBe(1);
    expect(engine.get("transactions", "a1")).toMatchObject({ flow_type: "spending", category_id: "cat:spending.cash" });
    expect(cashInHand(db).tracking).toBe(false);
  });

  it("spending more cash than was withdrawn shows below zero, not hidden", async () => {
    await atm("a1", 100);
    await setCashTracking(env(), true);
    await addCashExpense(env(), { ...base, amountPaise: 30_000, key: "form-0009" }, NOW);
    expect(cashInHand(db).inHandPaise).toBe(-20_000);
  });
});

describe("cash in Wealth and in the lists", () => {
  it("Wealth shows Cash in hand only when you track it, and adds it to net worth", async () => {
    await engine.upsert("transactions", { id: "a1", ...txn({ occurred_at: "2026-12-05T10:00:00+05:30", amount_paise: 500_000, source_hash: "ha1" }), mode: "atm", flow_type: "spending", category_id: "cat:spending.cash", label_source: "rule", rule_id: "spending.cash.atm" });
    await addCashExpense(env(), { ...base, amountPaise: 30_000, key: "form-0010" }, NOW);
    expect(wealthView(db).accounts.some((a) => a.isCash)).toBe(true); // an entry exists: shown, without a figure
    expect(wealthView(db).accounts.find((a) => a.isCash)!.balancePaise).toBeNull();
    expect(wealthView(db).cashPaise).toBe(0);
    await setCashTracking(env(), true);
    const w = wealthView(db);
    expect(w.accounts.find((a) => a.isCash)).toMatchObject({ name: "Cash", balancePaise: 470_000 });
    expect(w.cashPaise).toBe(470_000);
  });

  it("the pipeline keeps new withdrawals in line with the switch", async () => {
    await setCashTracking(env(), true);
    await engine.upsert("transactions", { id: "a9", ...txn({ occurred_at: "2026-12-06T10:00:00+05:30", amount_paise: 200_000, source_hash: "ha9" }), mode: "atm", flow_type: "spending", category_id: "cat:spending.cash", label_source: "rule", rule_id: "spending.cash.atm" });
    await runPipeline({ db, engine } as never, { show: () => undefined }, NOW);
    expect(engine.get("transactions", "a9")).toMatchObject({ flow_type: "own_move", rule_id: "own_move.cash_withdrawal" });
  });

  it("a category lists every payment, newest first, and cash shows as Cash", async () => {
    await addCashExpense(env(), { ...base, day: "2026-12-04", amountPaise: 1770, key: "form-0011" }, NOW); // Rs 17.70
    await addCashExpense(env(), { ...base, day: "2026-12-08", amountPaise: 4000, key: "form-0012", payee: "Raju dairy" }, NOW);
    const d = categoryDetail(db, "2026-12", "spending.groceries");
    expect(d).toMatchObject({ key: "spending.groceries", totalPaise: 5770 });
    expect(d.items.map((i) => [i.day, i.payee, i.amountPaise])).toEqual([
      ["2026-12-08", "Raju dairy", 4000],
      ["2026-12-04", "Cash", 1770],
    ]);
  });
});
