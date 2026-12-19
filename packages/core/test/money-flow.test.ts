// Decision 012 step 1: one definition of income, spend and moved, used by every screen.
import { beforeEach, describe, expect, it } from "vitest";
import { ensureCategories, needsAndWants, pairOwnMoves, spendingTotal } from "../src/agents/index";
import { activityList, flowTotals, homeView, monthRange } from "../src/views/index";
import { answer } from "../src/chat/index";
import type { SqlDb } from "../src/db/types";
import type { SyncEngine } from "../src/sync/engine";
import { FakeServer, device, newKey, txn } from "./helpers";

const NOW = Date.parse("2026-12-20T10:00:00+05:30");
const MONTH = "2026-12";
let db: SqlDb;
let engine: SyncEngine;

async function put(id: string, over: Record<string, string | number | null>): Promise<void> {
  await engine.upsert("transactions", { id, ...txn({ occurred_at: "2026-12-05T10:00:00+05:30" }), ...over });
}

beforeEach(async () => {
  const d = await device(new FakeServer(), await newKey(), "dev-a", () => NOW);
  db = d.db;
  engine = d.engine;
  await ensureCategories({ db, engine });
  for (const [id, bank] of [["acc-hdfc", "HDFC Bank"], ["acc-kotak", "Kotak Mahindra Bank"]] as const) {
    await engine.upsert("accounts", { id, kind: "bank", institution: bank, last4: id.slice(-4), is_own: 1 });
  }
});

const totals = () => {
  const { from, to } = monthRange(MONTH);
  return flowTotals(db, from, to);
};

describe("money in from outside is income", () => {
  it("counts a credit with no label yet, such as a salary nothing has named", async () => {
    await put("sal", { account_id: "acc-hdfc", direction: "credit", amount_paise: 8_000_000, status: "needs_review" });
    expect(totals().incomePaise).toBe(8_000_000);
    expect(homeView(db, MONTH, NOW).incomePaise).toBe(8_000_000);
  });

  it("counts money from a person and a labelled salary, never a refund or an own move", async () => {
    await put("sal", { account_id: "acc-hdfc", direction: "credit", amount_paise: 8_000_000, flow_type: "income", category_id: "cat:income.salary" });
    await put("friend", { account_id: "acc-kotak", direction: "credit", amount_paise: 200_000 });
    await put("refund", { account_id: "acc-kotak", direction: "credit", amount_paise: 50_000, flow_type: "refund", category_id: "cat:refund.refund" });
    await put("self", { account_id: "acc-kotak", direction: "credit", amount_paise: 300_000, flow_type: "own_move", category_id: "cat:own_move.self_transfer" });
    expect(totals().incomePaise).toBe(8_200_000);
  });

  it("leaves out excluded and deleted payments", async () => {
    await put("x", { account_id: "acc-hdfc", direction: "credit", amount_paise: 100_000, status: "excluded" });
    await put("y", { account_id: "acc-hdfc", direction: "credit", amount_paise: 100_000 });
    await engine.remove("transactions", "y");
    expect(totals().incomePaise).toBe(0);
  });
});

describe("money out to the outside is spend", () => {
  it("counts shops, EMIs, mutual funds and stocks, labelled or not", async () => {
    await put("food", { amount_paise: 50_000, flow_type: "spending", category_id: "cat:spending.food_and_dining" });
    await put("emi", { amount_paise: 2_000_000, flow_type: "emi", category_id: "cat:emi.home_loan" });
    await put("sip", { amount_paise: 500_000, flow_type: "investment", category_id: "cat:investment.mutual_funds" });
    await put("ipo", { amount_paise: 1_500_000, flow_type: "investment", category_id: "cat:investment.stocks_and_etfs" });
    await put("unknown", { amount_paise: 10_000, status: "needs_review" });
    expect(totals().spentPaise).toBe(4_060_000);
    expect(spendingTotal(db, monthRange(MONTH).from, monthRange(MONTH).to)).toBe(4_060_000);
  });
});

describe("a move between your own accounts is neither", () => {
  it("HDFC to Kotak changes neither income nor spend, only moved", async () => {
    await put("sal", { account_id: "acc-hdfc", direction: "credit", amount_paise: 8_000_000 });
    await put("food", { account_id: "acc-hdfc", amount_paise: 50_000, flow_type: "spending", category_id: "cat:spending.food_and_dining" });
    const before = totals();
    await put("out", { account_id: "acc-hdfc", direction: "debit", amount_paise: 2_000_000, occurred_at: "2026-12-10T10:00:00+05:30" });
    await put("in", { account_id: "acc-kotak", direction: "credit", amount_paise: 2_000_000, occurred_at: "2026-12-10T10:02:00+05:30" });
    expect((await pairOwnMoves({ db, engine })).paired).toBe(1);
    const after = totals();
    expect(after.incomePaise).toBe(before.incomePaise);
    expect(after.spentPaise).toBe(before.spentPaise);
    expect(after.movedPaise).toBe(2_000_000);
  });
});

describe("every screen shows the same month the same way", () => {
  it("Home, Activity, chat, savings and the spend total agree", async () => {
    await put("sal", { account_id: "acc-hdfc", direction: "credit", amount_paise: 8_000_000 });
    await put("friend", { account_id: "acc-kotak", direction: "credit", amount_paise: 200_000, flow_type: "income", category_id: "cat:income.other_income" });
    await put("food", { amount_paise: 50_000, flow_type: "spending", category_id: "cat:spending.food_and_dining" });
    await put("sip", { amount_paise: 500_000, flow_type: "investment", category_id: "cat:investment.mutual_funds" });
    const t = totals();
    const home = homeView(db, MONTH, NOW);
    expect(home.incomePaise).toBe(t.incomePaise);
    expect(home.spentPaise).toBe(t.spentPaise);
    expect(home.movedPaise).toBe(t.movedPaise);
    const listed = activityList(db, { filter: "income", month: MONTH }).reduce((a, x) => a + x.amountPaise, 0);
    expect(listed).toBe(t.incomePaise);
    expect(answer(db, "what was my income this month", NOW).results[0]!.facts["total"]!.value).toBe(t.incomePaise);
    expect(needsAndWants(db, MONTH).incomePaise).toBe(t.incomePaise);
    expect(spendingTotal(db, monthRange(MONTH).from, monthRange(MONTH).to)).toBe(t.spentPaise);
  });
});
