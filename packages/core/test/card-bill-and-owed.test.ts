import { beforeEach, describe, expect, it } from "vitest";
import {
  correctLabel, countCardBill, deleteAccount, ensureCategories, kindNow, netWorth, putBack, recordParsed, runPipeline, setKind, setSpendingCategory,
  type LabelEnv, type ProcessApi,
} from "../src/agents/index";
import { previewRemember } from "../src/agents/rules";
import { searchHasher } from "../src/crypto/index";
import type { SqlValue } from "../src/db/types";
import { totalBehind } from "../src/views/behind";
import { activityList, categoryOptions, homeView, spendingCategories, transactionDetail, wealthView } from "../src/views/index";
import { FakeServer, device, newKey } from "./helpers";

// CR-081: a credit card bill is never income, and can be said in one tap. CR-082: cards and loans are owed, never owned.
const NOW = Date.parse("2026-12-20T10:00:00+05:30");
const none = async (): Promise<never> => { throw new Error("unused"); };
const api = { cas: none, excel: none, sms: none, payments: none, detect: none, statement: none, train: none, classify: async (items: { ref: string }[]) => items.map((i) => ({ ref: i.ref, label: null })) } as unknown as ProcessApi;

let env: LabelEnv;
let hdfc: string;
let card: string;
let n = 0;

type Over = Record<string, string | number | null>;
async function pay(who: string | null, day: string, rupees: number, over: Over & { time?: string } = {}): Promise<string> {
  const { time = "10:00:00", ...rest } = over;
  let payee: string | null = null;
  if (who) payee = env.db.all<{ id: string }>("SELECT id FROM counterparties WHERE normalized = ?", [who])[0]?.id ?? (await env.engine.upsert("counterparties", { kind: "merchant", name: who, normalized: who }));
  return env.engine.upsert("transactions", { account_id: hdfc, counterparty_id: payee, occurred_at: `${day}T${time}+05:30`, amount_paise: rupees * 100, direction: "debit", mode: "upi", status: "auto", source: "sms", source_hash: `h${(n += 1)}`, ...rest });
}
const IN = { direction: "credit" };
const label = (key: string, source = "rule"): Over => ({ category_id: `cat:${key}`, flow_type: key.split(".")[0]!, label_source: source, rule_id: source === "user" ? "user.manual" : "x", confidence: 1 });
const run = () => runPipeline(env, { show: () => undefined }, NOW);
const row = (id: string): Record<string, SqlValue> => env.engine.get("transactions", id)!;
const row2 = (table: "accounts", id: string): Record<string, SqlValue> => env.engine.get(table, id)!;
const home = () => {
  const h = homeView(env.db, "2026-12", NOW);
  return { income: h.incomePaise / 100, spent: h.spentPaise / 100, moved: h.movedPaise / 100 };
};

beforeEach(async () => {
  const dk = await newKey();
  const server = new FakeServer();
  const d = await device(server, dk, "dev-a", () => NOW);
  env = { db: d.db, engine: d.engine, api, hash: await searchHasher(dk), now: () => NOW };
  await ensureCategories(env);
  hdfc = await d.engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "1111", is_own: 1 });
  card = await d.engine.upsert("accounts", { kind: "card", institution: "HDFC Bank", last4: "9999", is_own: 1 });
});

const MOVE = "cat:own_move.credit_card_bill";
const SPENT = "cat:spending.credit_card_bill";
const kind = (id: string) => kindNow(transactionDetail(env.db, id)!);

describe("credit card bill (CR-081)", () => {
  it("counts as spent when no card is in the app, and nowhere when the purchases are", async () => {
    const a = await pay("SOME BILLER", "2026-12-05", 8000);
    await setKind(env, a, "bill");
    expect([row(a)["category_id"], home()]).toEqual([MOVE, { income: 0, spent: 0, moved: 8000 }]);
    await deleteAccount(env, card);
    const b = await pay("SOME BILLER", "2026-12-06", 500);
    await setKind(env, b, "bill");
    expect([row(b)["category_id"], home().spent]).toEqual([SPENT, 500]);
    expect([kind(a), kind(b)]).toEqual(["bill", "bill"]);
  });
  it("money read as received stops being income, and undo brings it back", async () => {
    const id = await pay(null, "2026-12-05", 8000, IN);
    expect(home().income).toBe(8000);
    const before = await setKind(env, id, "bill");
    expect(home()).toMatchObject({ income: 0, spent: 0 });
    await putBack(env, before);
    expect(home().income).toBe(8000);
    await deleteAccount(env, card);
    await setKind(env, id, "bill");
    expect(home()).toEqual({ income: 0, spent: 8000, moved: 0 });
    expect(activityList(env.db, { filter: "spending", month: "2026-12" }).map((t) => t.id)).toEqual([id]);
    expect(totalBehind(env.db, { of: "spent", month: "2026-12" }).totalPaise).toBe(800000);
  });
  it("without a card in the app, the message of the card does not take the bank payment out of spending", async () => {
    await deleteAccount(env, card);
    const bank = await pay("CC PAYMENT 4321", "2026-12-05", 8000);
    const message = await pay(null, "2026-12-05", 8000, { ...IN, account_id: null });
    await setKind(env, message, "bill");
    await run();
    expect(row(message)["category_id"]).toBe(MOVE);
    expect(row(bank)["flow_type"]).not.toBe("own_move");
    expect(home()).toMatchObject({ income: 0, spent: 8000 });
  });
  it("a bill whose card is not in the app has its own category, until the card is added", async () => {
    await deleteAccount(env, card);
    const id = await pay("HDFC CREDIT CARD BILL", "2026-12-05", 8000);
    await run();
    expect([row(id)["category_id"], row(id)["rule_id"], home().spent]).toEqual([SPENT, "spending.card_bill_words", 8000]);
    await env.engine.upsert("accounts", { kind: "card", institution: "HDFC Bank", last4: "9999", is_own: 1 });
    await run();
    expect([row(id)["category_id"], home().spent]).toEqual([MOVE, 0]);
  });
  it("you have the last word, both ways", async () => {
    const id = await pay("SOME BILLER", "2026-12-05", 8000);
    await setKind(env, id, "bill");
    const before = await countCardBill(env, id, true);
    expect(home()).toMatchObject({ spent: 8000 });
    await run();
    expect([kind(id), home().spent]).toEqual(["bill", 8000]);
    await putBack(env, before);
    expect(home().spent).toBe(0);
    await countCardBill(env, id, false);
    expect(home().spent).toBe(0);
  });
  it("is in the category list under Spending, and saving it there works out the same", async () => {
    expect(categoryOptions(env.db)).toContainEqual({ key: "spending.credit_card_bill", name: "Credit card bill", group: "Spending" });
    const id = await pay("SOME BILLER", "2026-12-05", 8000);
    await correctLabel(env, id, "spending.credit_card_bill");
    expect(row(id)["category_id"]).toBe(MOVE);
  });
  it("remembers a bill for the money that goes out, not for a cashback of the same app", async () => {
    await deleteAccount(env, card);
    const id = await pay("PAYAPP", "2026-12-05", 8000);
    const older = await pay("PAYAPP", "2026-11-05", 7000);
    const cashback = await pay("PAYAPP", "2026-12-06", 50, IN);
    expect(previewRemember(env, id, "spending.credit_card_bill").willChange).toBe(1);
    await correctLabel(env, id, "spending.credit_card_bill", { remember: true });
    expect([row(older)["category_id"], row(cashback)["category_id"]]).toEqual([SPENT, null]);
    expect(home()).toMatchObject({ income: 50, spent: 8000 });
    await correctLabel(env, id, "spending.groceries", { remember: true });
    expect(row(older)["category_id"]).toBe("cat:spending.groceries");
    expect(env.db.all("SELECT 1 FROM rules WHERE deleted = 0")).toHaveLength(1);
  });
  it.each([
    ["Rs.8000 credited to your credit card on 05-12-26", MOVE, 0],
    ["Rs.8000 credited to your HDFC Bank Credit Card as refund", "cat:refund.refund", 0],
    ["Rs.8000 credited to your credit card. Cashback offer", null, 8000],
    ["Loan of Rs.8000 credited, repay on your credit card", null, 8000],
    ["Rs.8000 credited to your account by NEFT", null, 8000],
  ])("a card message on no known account: %s", async (body, category, income) => {
    const id = await pay(null, "2026-12-05", 8000, { ...IN, account_id: null });
    await env.engine.upsert("transaction_sources", { transaction_id: id, source: "sms", source_hash: "m1" });
    env.db.run("INSERT INTO sms_source (source_hash, sender, body, received_at) VALUES (?, ?, ?, ?)", ["m1", "VM-HDFCBK", body, "2026-12-05T10:00:00+05:30"]);
    await run();
    expect([row(id)["category_id"], home().income]).toEqual([category, income]);
  });
});

describe("expense in one tap (CR-081)", () => {
  it("money read as received can be an expense, with its category", async () => {
    const id = await pay("SHOP", "2026-12-05", 900, IN);
    await setKind(env, id, "expenses");
    expect(home()).toEqual({ income: 0, spent: 900, moved: 0 });
    await setSpendingCategory(env, id, "spending.groceries");
    expect(transactionDetail(env.db, id)).toMatchObject({ list: "expenses", categoryKey: "spending.groceries", ruleId: "user.manual" });
    await run();
    expect(home()).toEqual({ income: 0, spent: 900, moved: 0 });
  });
  it("a rule for a shop does not turn its refund into an expense", async () => {
    const id = await pay("SHOP", "2026-12-05", 900);
    await pay("SHOP", "2026-12-07", 200, IN);
    await correctLabel(env, id, "spending.shopping", { remember: true });
    expect(home()).toEqual({ income: 200, spent: 900, moved: 0 });
  });
  it("offers the categories used most first, without the card bill", async () => {
    await pay("A", "2026-12-05", 10, label("spending.health"));
    const list = spendingCategories(env.db).map((c) => c.key);
    expect(list[0]).toBe("spending.health");
    expect(list).toHaveLength(18);
    expect(list).not.toContain("spending.credit_card_bill");
  });
});

describe("cards and loans are owed (CR-082)", () => {
  it("lists every loan and card, and takes them away", async () => {
    await env.engine.upsert("loans", { lender: "Car loan", principal_paise: 300000 });
    await env.engine.upsert("other_assets", { kind: "ppf", name: "PPF", value_paise: 1000000 });
    await pay("AMAZON", "2026-12-01", 500, { account_id: card, ...label("spending.shopping") });
    const w = wealthView(env.db);
    expect(w.loans).toMatchObject([{ name: "Car loan", kind: "loan", owedPaise: 300000 }]);
    expect([w.totalPaise, w.loansPaise, w.cardsOwedPaise, w.netPaise]).toEqual([1000000, 300000, 50000, 650000]);
  });
  it("a card or a loan that a tracker put among the assets is owed, money you lent is not", async () => {
    await env.engine.upsert("other_assets", { kind: "other", name: "ICICI Credit Card", value_paise: 200000 });
    await env.engine.upsert("other_assets", { kind: "other", name: "Personal loan", value_paise: 100000 });
    await env.engine.upsert("other_assets", { kind: "other", name: "Loan to Ravi", value_paise: 70000 });
    await env.engine.upsert("other_assets", { kind: "other", name: "HDFC credit card", value_paise: 900000 }); // this card is in the app
    const w = wealthView(env.db);
    expect(w.loans.map((l) => [l.name, l.kind])).toEqual([["ICICI Credit Card", "card"], ["Personal loan", "loan"]]);
    expect(w.items.map((i) => i.name)).toEqual(["Loan to Ravi"]);
    expect([netWorth(env.db).otherAssetsPaise, w.netPaise]).toEqual([70000, 70000 - 300000]);
  });
  it("a credit card added as a bank account becomes a card", async () => {
    const id = await env.engine.upsert("accounts", { kind: "bank", institution: "SBI Card", last4: "4444", is_own: 1 });
    await run();
    expect(row2("accounts", id)["kind"]).toBe("card");
    await recordParsed(env, { occurred_at: "2026-12-10T10:00:00+05:30", amount_paise: 100, direction: "debit", mode: "other", account_last4: "7777", account_kind: "bank", counterparty_raw: null, ref_no: null, balance_after_paise: null, codes: [] } as never, { source: "sms", sourceHash: "z", header: "SBICRD" });
    expect(env.db.all("SELECT kind FROM accounts WHERE last4 = '7777'")).toEqual([{ kind: "card" }]);
  });
});
