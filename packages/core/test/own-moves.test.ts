import { beforeEach, describe, expect, it } from "vitest";
import { ensureCategories, pairOwnMoves, unpairOwnMove } from "../src/agents/index";
import { spendingTotal } from "../src/agents/index";
import type { SqlDb, SqlValue } from "../src/db/types";
import type { SyncEngine } from "../src/sync/engine";
import { FakeServer, device, newKey, txn } from "./helpers";

const START = Date.parse("2026-12-01T10:00:00+05:30");
let db: SqlDb;
let engine: SyncEngine;

async function account(id: string, institution: string, over: Record<string, string | number | null> = {}): Promise<void> {
  await engine.upsert("accounts", { id, kind: "bank", institution, last4: id.slice(-4), is_own: 1, ...over });
}

async function put(id: string, over: Record<string, string | number | null>): Promise<string> {
  return engine.upsert("transactions", { id, ...txn(), ...over });
}

const row = (id: string): Record<string, SqlValue> => db.all<Record<string, SqlValue>>("SELECT * FROM transactions WHERE id = ?", [id])[0]!;

beforeEach(async () => {
  const d = await device(new FakeServer(), await newKey(), "dev-a", () => START);
  db = d.db;
  engine = d.engine;
  await ensureCategories({ db, engine });
  await account("acc-aaaa", "HDFC Bank");
  await account("acc-bbbb", "ICICI Bank");
  await account("acc-cccc", "SBI");
});

describe("moves between own accounts (CR-025)", () => {
  it("pairs a debit and a credit of the same amount on two own accounts", async () => {
    await put("d1", { account_id: "acc-aaaa", direction: "debit", amount_paise: 500000, occurred_at: "2026-12-01T10:00:00+05:30" });
    await put("c1", { account_id: "acc-bbbb", direction: "credit", amount_paise: 500000, occurred_at: "2026-12-01T10:01:00+05:30" });
    const report = await pairOwnMoves({ db, engine });
    expect(report.paired).toBe(1);
    for (const [id, other] of [["d1", "c1"], ["c1", "d1"]] as const) {
      const t = row(id);
      expect(t["flow_type"]).toBe("own_move");
      expect(t["category_id"]).toBe("cat:own_move.self_transfer");
      expect(t["paired_with"]).toBe(other);
      expect(t["rule_id"]).toBe("own_move.pair");
      expect(t["label_source"]).toBe("rule");
      expect(Number(t["confidence"])).toBeGreaterThanOrEqual(0.9);
    }
  });

  it("pairs when the credit arrives up to two days later, not three", async () => {
    await put("d1", { account_id: "acc-aaaa", direction: "debit", amount_paise: 100000, occurred_at: "2026-12-01T10:00:00+05:30" });
    await put("c1", { account_id: "acc-bbbb", direction: "credit", amount_paise: 100000, occurred_at: "2026-12-03T09:00:00+05:30" });
    await put("d2", { account_id: "acc-aaaa", direction: "debit", amount_paise: 200000, occurred_at: "2026-12-01T10:00:00+05:30" });
    await put("c2", { account_id: "acc-bbbb", direction: "credit", amount_paise: 200000, occurred_at: "2026-12-04T11:00:00+05:30" });
    expect((await pairOwnMoves({ db, engine })).paired).toBe(1);
    expect(row("c1")["flow_type"]).toBe("own_move");
    expect(row("c2")["flow_type"]).toBeNull();
  });

  it("does not pair different amounts, the same account, or an account that is not yours", async () => {
    await put("d1", { account_id: "acc-aaaa", direction: "debit", amount_paise: 100000 });
    await put("c1", { account_id: "acc-bbbb", direction: "credit", amount_paise: 100001 });
    await put("d2", { account_id: "acc-aaaa", direction: "debit", amount_paise: 300000 });
    await put("c2", { account_id: "acc-aaaa", direction: "credit", amount_paise: 300000 });
    await account("acc-dddd", "Friend Bank", { is_own: 0 });
    await put("d3", { account_id: "acc-aaaa", direction: "debit", amount_paise: 400000 });
    await put("c3", { account_id: "acc-dddd", direction: "credit", amount_paise: 400000 });
    expect((await pairOwnMoves({ db, engine })).paired).toBe(0);
    expect(db.all("SELECT 1 FROM transactions WHERE flow_type = 'own_move'")).toHaveLength(0);
  });

  it("leaves an ambiguous match for review instead of guessing", async () => {
    await put("d1", { account_id: "acc-aaaa", direction: "debit", amount_paise: 500000 });
    await put("c1", { account_id: "acc-bbbb", direction: "credit", amount_paise: 500000 });
    await put("c2", { account_id: "acc-cccc", direction: "credit", amount_paise: 500000 });
    const report = await pairOwnMoves({ db, engine });
    expect(report.paired).toBe(0);
    expect(report.ambiguous).toBe(1);
    expect(row("d1")["paired_with"]).toBeNull();
  });

  it("never pairs a credit that is labelled as income", async () => {
    await put("d1", { account_id: "acc-aaaa", direction: "debit", amount_paise: 8000000 });
    await put("c1", { account_id: "acc-bbbb", direction: "credit", amount_paise: 8000000, flow_type: "income", category_id: "cat:income.salary", label_source: "rule", rule_id: "x", confidence: 0.9 });
    expect((await pairOwnMoves({ db, engine })).paired).toBe(0);
    expect(row("c1")["flow_type"]).toBe("income");
  });

  it("puts an ambiguous debit in the review queue", async () => {
    await put("d1", { account_id: "acc-aaaa", direction: "debit", amount_paise: 500000 });
    await put("c1", { account_id: "acc-bbbb", direction: "credit", amount_paise: 500000 });
    await put("c2", { account_id: "acc-cccc", direction: "credit", amount_paise: 500000 });
    await pairOwnMoves({ db, engine });
    expect(row("d1")["status"]).toBe("needs_review");
  });

  it("is safe to run again and never re-pairs", async () => {
    await put("d1", { account_id: "acc-aaaa", direction: "debit", amount_paise: 500000 });
    await put("c1", { account_id: "acc-bbbb", direction: "credit", amount_paise: 500000 });
    expect((await pairOwnMoves({ db, engine })).paired).toBe(1);
    expect((await pairOwnMoves({ db, engine })).paired).toBe(0);
  });

  it("keeps a credit card bill label and only links the legs", async () => {
    await put("d1", { account_id: "acc-aaaa", direction: "debit", amount_paise: 800000, flow_type: "own_move", category_id: "cat:own_move.credit_card_bill", label_source: "rule", rule_id: "sys.own.card_bill", confidence: 1 });
    await put("c1", { account_id: "acc-bbbb", direction: "credit", amount_paise: 800000 });
    await pairOwnMoves({ db, engine });
    expect(row("d1")["category_id"]).toBe("cat:own_move.credit_card_bill");
    expect(row("d1")["paired_with"]).toBe("c1");
    expect(row("c1")["category_id"]).toBe("cat:own_move.credit_card_bill");
  });

  it("never overrides a label you set by hand", async () => {
    await put("d1", { account_id: "acc-aaaa", direction: "debit", amount_paise: 500000, flow_type: "spending", category_id: "cat:spending.shopping", label_source: "user", rule_id: "user.manual", confidence: 1, status: "confirmed" });
    await put("c1", { account_id: "acc-bbbb", direction: "credit", amount_paise: 500000 });
    expect((await pairOwnMoves({ db, engine })).paired).toBe(0);
    expect(row("d1")["flow_type"]).toBe("spending");
  });

  it("an own move is not spending, and unpairing puts it back", async () => {
    await put("d1", { account_id: "acc-aaaa", direction: "debit", amount_paise: 500000, flow_type: "spending", category_id: "cat:spending.shopping", label_source: "rule", rule_id: "x", confidence: 0.9 });
    await put("c1", { account_id: "acc-bbbb", direction: "credit", amount_paise: 500000 });
    const before = spendingTotal(db, "2026-12-01T00:00:00+05:30", "2027-01-01T00:00:00+05:30");
    expect(before).toBe(500000);
    await pairOwnMoves({ db, engine });
    expect(spendingTotal(db, "2026-12-01T00:00:00+05:30", "2027-01-01T00:00:00+05:30")).toBe(0);
    await unpairOwnMove({ db, engine }, "d1");
    expect(row("d1")["paired_with"]).toBe("-");
    expect(row("c1")["paired_with"]).toBe("-");
    expect(row("d1")["flow_type"]).toBeNull();
    expect(row("d1")["category_id"]).toBeNull();
    // a pair you undid is never made again
    expect((await pairOwnMoves({ db, engine })).paired).toBe(0);
  });
});

describe("what the screens show", () => {
  it("Home counts a move once, apart from spending and income, and the detail names the other leg", async () => {
    const { homeView, transactionDetail } = await import("../src/views/index");
    await put("d1", { account_id: "acc-aaaa", direction: "debit", amount_paise: 500000 });
    await put("c1", { account_id: "acc-bbbb", direction: "credit", amount_paise: 500000 });
    await pairOwnMoves({ db, engine });
    const home = homeView(db, "2026-12", START);
    expect(home.movedPaise).toBe(500000);
    expect(home.spentPaise).toBe(0);
    expect(home.incomePaise).toBe(0);
    const detail = transactionDetail(db, "c1");
    expect(detail?.pairedWith?.id).toBe("d1");
    expect(detail?.pairedWith?.account).toContain("xxaaaa");
    await unpairOwnMove({ db, engine }, "c1");
    expect(transactionDetail(db, "c1")?.pairedWith).toBeNull();
    expect(homeView(db, "2026-12", START).movedPaise).toBe(0);
  });
});
