/** CR-063: the gaps in what is counted, read and uploaded. Each test failed before the change it names. */
import { beforeEach, describe, expect, it } from "vitest";
import {
  accountBalance,
  captureSms,
  confirmSips,
  ensureCategories,
  importCas,
  importExcel,
  importPaymentList,
  importStatement,
  labelCardCredits,
  NoMapping,
  pairOwnMoves,
  ProcessHttpError,
  runPipeline,
  saveMapping,
  stampDutyRoom,
  type CasResult,
  type ExcelAsset,
  type LabelEnv,
  type ParsedTxn,
  type PaymentLineIn,
  type ProcessApi,
  type StatementLineIn,
} from "../src/agents/index";
import { answer } from "../src/chat/index";
import { homeView, monthRange, wealthView } from "../src/views/index";
import { totalBehind } from "../src/views/behind";
import { flowTotals } from "../src/views/flow";
import { needsAndWants } from "../src/agents/savings";
import { readBalance } from "../src/sms/parse";
import type { SqlDb, SqlValue } from "../src/db/types";
import type { SyncEngine } from "../src/sync/engine";
import { FakeServer, device, newKey, txn } from "./helpers";

const NOW = Date.parse("2026-12-20T10:00:00+05:30");
const MONTH = "2026-12";
const FILE = { file: new Blob(["x"]), filename: "a.xlsx", passwordProtected: false };
type Row = Record<string, SqlValue>;

const line = (over: Partial<StatementLineIn> = {}): StatementLineIn => ({
  index: 0,
  occurred_at: "2026-12-10T12:00:00+05:30",
  narration: "POS DMART",
  amount_paise: 25000,
  direction: "debit",
  balance_after_paise: null,
  ref_no: null,
  mode: "card",
  counterparty_raw: "DMART",
  codes: [],
  ...over,
});
const listed = (over: Partial<PaymentLineIn> = {}): PaymentLineIn => ({ ...line({ narration: "Groceries", counterparty_raw: "Groceries", mode: "other" }), category_key: "essential.groceries", ...over });
const parsed = (over: Partial<ParsedTxn> = {}): ParsedTxn => ({
  amount_paise: 25000,
  direction: "debit",
  mode: "card",
  account_last4: "1111",
  account_kind: "bank",
  counterparty_raw: "DMART",
  ref_no: null,
  balance_after_paise: null,
  occurred_at: "2026-12-10T18:30:00+05:30",
  codes: [],
  ...over,
});

const unused = async (): Promise<never> => {
  throw new Error("unused");
};
let lines: StatementLineIn[];
let list: PaymentLineIn[];
let texts: Map<string, ParsedTxn>;
let assets: ExcelAsset[];
let cas: CasResult;
const api: ProcessApi = {
  sms: async (messages) => messages.map((m, index) => ({ index, status: "parsed", reason: null, transaction: texts.get(m.body) ?? null })),
  statement: async () => ({ lines, period_from: "2026-12-01", period_to: "2026-12-31" }),
  payments: async () => ({ lines: list, period_from: "2026-12-01", period_to: "2026-12-31" }),
  detect: unused,
  cas: async () => cas,
  excel: async () => ({ sheets: null, proposed: null, assets, skipped: 0 }),
  classify: async (items) => items.map((i) => ({ ref: i.ref, label: null })),
  train: unused,
};

let db: SqlDb;
let engine: SyncEngine;
let env: LabelEnv;
let bank: string;
let other: string;
let card: string;

const live = (): Row[] => db.all<Row>("SELECT * FROM transactions WHERE deleted = 0 ORDER BY occurred_at, id");
const row = (id: string): Row => db.all<Row>("SELECT * FROM transactions WHERE id = ?", [id])[0]!;
const put = (over: Record<string, string | number | null>): Promise<string> => engine.upsert("transactions", txn({ account_id: bank, occurred_at: "2026-12-10T10:00:00+05:30", ...over }));
const sms = (body: string, at = "2026-12-10T18:30:00+05:30") => captureSms(env, [{ sender: "VM-HDFCBK", body, receivedAt: at }]);
const run = () => runPipeline(env, { show: () => undefined }, NOW);

beforeEach(async () => {
  const d = await device(new FakeServer(), await newKey(), "dev-a", () => NOW);
  ({ db, engine } = d);
  env = { db, engine, api, hash: (t) => t, now: () => NOW };
  lines = [];
  list = [];
  texts = new Map();
  assets = [];
  await ensureCategories(env);
  bank = await engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "1111", is_own: 1 });
  other = await engine.upsert("accounts", { kind: "bank", institution: "ICICI Bank", last4: "2222", is_own: 1 });
  card = await engine.upsert("accounts", { kind: "card", institution: "HDFC Bank", last4: "3333", is_own: 1 });
});

describe("one payment is counted once", () => {
  it("a statement line that a rule labelled still joins the message that comes later", async () => {
    lines = [line()];
    await importStatement(env, bank, FILE);
    await engine.upsert("transactions", { id: String(live()[0]!["id"]), category_id: "cat:essential.groceries", flow_type: "expense", label_source: "rule", rule_id: "dir.dmart", confidence: 0.95 });
    texts.set("s", parsed());
    await sms("s");
    expect(live()).toHaveLength(1);
    expect(live()[0]).toMatchObject({ category_id: "cat:essential.groceries", rule_id: "dir.dmart", occurred_at: "2026-12-10T18:30:00+05:30" });
    expect(homeView(db, MONTH, NOW).spentPaise).toBe(25000);
  });

  it("a line you hid stays hidden", async () => {
    lines = [line()];
    await importStatement(env, bank, FILE);
    await engine.upsert("transactions", { id: String(live()[0]!["id"]), status: "excluded" });
    texts.set("s", parsed());
    await sms("s");
    expect(live().filter((t) => t["status"] === "excluded")).toHaveLength(1);
  });

  it("when you labelled both, both stay with your labels", async () => {
    lines = [line({ occurred_at: "2026-12-10T12:00:00+05:30" })];
    const mine = await put({ amount_paise: 25000, label_source: "user", category_id: "cat:essential.groceries", flow_type: "expense", status: "confirmed" });
    await engine.upsert("transaction_sources", { transaction_id: mine, source: "sms", source_hash: "m1" });
    await importStatement(env, bank, FILE);
    expect(live()).toHaveLength(1); // the line had no label of yours
    expect(live()[0]).toMatchObject({ id: mine, label_source: "user" });
  });

  it("the other leg of a move follows when the line is joined", async () => {
    lines = [line({ amount_paise: 500000, narration: "IMPS OUT", counterparty_raw: null, mode: "imps" })];
    await importStatement(env, bank, FILE);
    const credit = await put({ account_id: other, direction: "credit", amount_paise: 500000, occurred_at: "2026-12-10T18:31:00+05:30" });
    expect((await pairOwnMoves(env)).paired).toBe(1);
    texts.set("s", parsed({ amount_paise: 500000, counterparty_raw: null, mode: "imps" }));
    await sms("s");
    const debit = live().find((t) => t["direction"] === "debit")!;
    expect(live()).toHaveLength(2);
    expect(debit).toMatchObject({ flow_type: "own_move", paired_with: credit });
    expect(row(credit)["paired_with"]).toBe(debit["id"]);
  });

  it("the same statement as PDF and then as Excel adds nothing", async () => {
    lines = [
      line({ balance_after_paise: 90000 }),
      line({ index: 1, balance_after_paise: 65000 }),
      line({ index: 2, narration: "UPI-SWIGGY-998877", amount_paise: 40000, ref_no: "0000998877" }),
    ];
    await importStatement(env, bank, FILE);
    lines = [
      line({ narration: "PURCHASE DMART MUMBAI", balance_after_paise: 90000 }),
      line({ index: 1, narration: "PURCHASE DMART MUMBAI", balance_after_paise: 65000 }),
      line({ index: 2, narration: "UPI SWIGGY", amount_paise: 40000, ref_no: "998877" }),
    ];
    expect(await importStatement(env, bank, FILE)).toMatchObject({ known: 3, created: 0 });
    expect(await importStatement(env, bank, FILE)).toMatchObject({ known: 3, created: 0 });
    expect(live()).toHaveLength(3);
  });

  it("a real second payment with another balance is still added", async () => {
    lines = [line({ balance_after_paise: 90000 })];
    await importStatement(env, bank, FILE);
    lines = [line({ balance_after_paise: 90000 }), line({ index: 1, balance_after_paise: 65000 })];
    expect(await importStatement(env, bank, FILE)).toMatchObject({ known: 1, created: 1 });
  });
});

describe("credits on a credit card", () => {
  it("a bill payment is a move and a shop credit is a refund; neither is income", async () => {
    lines = [
      line({ narration: "PAYMENT RECEIVED THANK YOU", counterparty_raw: "PAYMENT RECEIVED THANK YOU", direction: "credit", amount_paise: 1200000, mode: "other" }),
      line({ index: 1, narration: "AMAZON", counterparty_raw: "AMAZON", direction: "credit", amount_paise: 99900 }),
      line({ index: 2, narration: "FLIPKART REFUND", counterparty_raw: "FLIPKART REFUND", direction: "credit", amount_paise: 5000 }),
      line({ index: 3, narration: "CASHBACK", counterparty_raw: "CASHBACK", direction: "credit", amount_paise: 700 }),
    ];
    await importStatement(env, card, FILE);
    expect(await labelCardCredits(env)).toBe(3);
    const t = flowTotals(db, monthRange(MONTH).from, monthRange(MONTH).to);
    expect(t.incomePaise).toBe(700); // cashback is left to its own rule
    expect(t.refundedPaise).toBe(104900);
    expect(live().every((x) => x["category_id"] === null || x["rule_id"] !== null)).toBe(true);
  });

  it("the card side pairs with the bank debit, and money into a bank account is still income", async () => {
    await put({ account_id: card, amount_paise: 100, occurred_at: "2026-11-20T10:00:00+05:30" }); // what the bill pays for
    const debit = await put({ amount_paise: 1200000 });
    const credit = await put({ account_id: card, direction: "credit", amount_paise: 1200000, occurred_at: "2026-12-10T11:00:00+05:30" });
    await put({ direction: "credit", amount_paise: 777 });
    await run();
    expect(row(debit)).toMatchObject({ flow_type: "own_move", paired_with: credit });
    expect(homeView(db, MONTH, NOW)).toMatchObject({ incomePaise: 777, spentPaise: 0 });
  });
});

describe("refunds", () => {
  it("what is left is income minus spend plus refunds, the same on every screen", async () => {
    await put({ direction: "credit", amount_paise: 1000000, flow_type: "income", category_id: "cat:income.salary" });
    await put({ amount_paise: 300000, flow_type: "expense", category_id: "cat:essential.groceries" });
    await put({ direction: "credit", amount_paise: 50000, flow_type: "refund", category_id: "cat:refund.refund" });
    const home = homeView(db, MONTH, NOW);
    expect(home).toMatchObject({ incomePaise: 1000000, spentPaise: 300000, refundedPaise: 50000, leftPaise: 750000 });
    const behind = totalBehind(db, { of: "left", month: MONTH });
    expect(behind.totalPaise).toBe(750000);
    expect(behind.items).toHaveLength(3);
    expect(behind.parts.reduce((a, p) => a + (p.minus ? -p.paise : p.paise), 0)).toBe(750000);
    expect(needsAndWants(db, MONTH).leftPaise).toBe(750000);
    const said = answer(db, "how much is left to spend", NOW);
    expect(said.results[0]!.facts["left"]!.value).toBe(750000);
    expect(said.text).toContain("back in refunds");
  });
});

describe("moves between own accounts", () => {
  const debit = (over: Record<string, string | number | null> = {}) => put({ amount_paise: 1000000, ...over });
  const credit = (over: Record<string, string | number | null> = {}) => put({ account_id: other, direction: "credit", amount_paise: 1000000, ...over });

  it("the same reference pairs even when equal amounts exist, up to five days", async () => {
    const d = await debit({ ref_no: "utr77", occurred_at: "2026-12-07T10:00:00+05:30" });
    await debit({ occurred_at: "2026-12-11T09:00:00+05:30" });
    const c = await credit({ ref_no: "UTR77", occurred_at: "2026-12-11T10:00:00+05:30" });
    await credit({ occurred_at: "2026-12-11T10:05:00+05:30" });
    await pairOwnMoves(env);
    expect(row(d)).toMatchObject({ paired_with: c, rule_id: "own_move.reference", confidence: 0.99 });
  });

  it("a NEFT over a weekend pairs after three days; one in the week does not", async () => {
    const friday = await debit({ occurred_at: "2026-12-04T18:00:00+05:30" });
    const monday = await credit({ occurred_at: "2026-12-07T19:00:00+05:30" });
    await pairOwnMoves(env);
    expect(row(friday)["paired_with"]).toBe(monday);
    const tuesday = await debit({ amount_paise: 2000000, occurred_at: "2026-12-08T10:00:00+05:30" });
    await credit({ amount_paise: 2000000, occurred_at: "2026-12-11T11:00:00+05:30" });
    await pairOwnMoves(env);
    expect(row(tuesday)["paired_with"]).toBeNull();
  });

  it("a credit only the model called income can pair; salary and your own label cannot", async () => {
    await debit();
    const c = await credit({ flow_type: "income", category_id: "cat:income.other", label_source: "ml" });
    await debit({ amount_paise: 2000000 });
    const salary = await credit({ amount_paise: 2000000, flow_type: "income", category_id: "cat:income.salary", label_source: "ml" });
    await debit({ amount_paise: 3000000 });
    const mine = await credit({ amount_paise: 3000000, flow_type: "income", category_id: "cat:income.other", label_source: "user" });
    await pairOwnMoves(env);
    expect([c, salary, mine].map((id) => row(id)["flow_type"])).toEqual(["own_move", "income", "income"]);
  });
});

describe("balances", () => {
  const TEXT = "Available balance in A/c XX1111 as on 15-12-26 is Rs.54,321.50";
  it("a message that only states a balance is read, never as a payment", async () => {
    expect(readBalance(TEXT)).toEqual({ last4: "1111", paise: 5432150 });
    expect(readBalance("Your HDFC Bank Credit Card XX3333 available limit is Rs 50,000")).toBeNull();
  });

  it("is where the account stands, and payments after it count", async () => {
    const real: ProcessApi = { ...api, sms: async (m) => m.map((_, index) => ({ index, status: "ignored", reason: "balance_only", transaction: null })) };
    const read = (body: string, receivedAt: string) => captureSms({ ...env, api: real }, [{ sender: "VM-HDFCBK", body, receivedAt }]);
    await put({ occurred_at: "2026-12-14T10:00:00+05:30", amount_paise: 100 });
    await read(TEXT, "2026-12-15T09:00:00+05:30");
    expect(accountBalance(db, bank)).toMatchObject({ balancePaise: 5432150, basis: "bank", since: 0 });
    await put({ occurred_at: "2026-12-16T10:00:00+05:30", amount_paise: 150 });
    await read("Available balance in A/c XX1111 is Rs.9.00", "2026-12-13T09:00:00+05:30"); // older: no change
    expect(accountBalance(db, bank)).toMatchObject({ balancePaise: 5432000, since: 1 });
    expect(live()).toHaveLength(2);
  });
});

describe("the tracker", () => {
  const asset = (over: Partial<ExcelAsset>): ExcelAsset => ({ name: "FD", kind: "fd", value_paise: 100, maturity_on: null, premium_due_on: null, ...over });
  beforeEach(() => saveMapping(env, { sheet: "A", header_row: 1, columns: { name: "N", value: "V" } }));

  it("a loan is money you owe, and an old asset row of it goes", async () => {
    assets = [asset({ name: "Home loan", kind: "other", value_paise: 300000000 }), asset({ value_paise: 500000000 })];
    await importExcel(env, FILE);
    assets = [asset({ name: "Home loan", kind: "loan", value_paise: 300000000, emi_paise: 2500000 }), asset({ value_paise: 500000000 })];
    expect(await importExcel(env, FILE)).toMatchObject({ loans: 1, created: 1, unchanged: 1 });
    expect(wealthView(db).netPaise).toBe(200000000);
    expect(await importExcel(env, FILE)).toMatchObject({ loans: 1, created: 0, unchanged: 2 });
  });

  it("a loan you typed yourself is updated, not added twice", async () => {
    await engine.upsert("loans", { lender: "home  Loan", principal_paise: 5, start_on: "2020-01-01" });
    assets = [asset({ name: "Home Loan", kind: "loan", value_paise: 900 })];
    await importExcel(env, FILE);
    expect(db.all("SELECT principal_paise, start_on FROM loans WHERE deleted = 0")).toEqual([{ principal_paise: 900, start_on: "2020-01-01" }]);
  });

  it("a full account number in a name is cut to its last 4 digits", async () => {
    assets = [asset({ name: "PPF 123456789012" }), asset({ name: "FD 2028" })];
    await importExcel(env, FILE);
    expect(db.all("SELECT name FROM other_assets WHERE deleted = 0 ORDER BY name")).toEqual([{ name: "FD 2028" }, { name: "PPF xx9012" }]);
    expect(await importExcel(env, FILE)).toMatchObject({ unchanged: 2 });
  });

  it("two rows with one name are both kept", async () => {
    assets = [asset({ value_paise: 100 }), asset({ value_paise: 200 })];
    await importExcel(env, FILE);
    await importExcel(env, FILE);
    expect(wealthView(db).netPaise).toBe(300);
  });

  it("a saved mapping for another tracker asks for the columns again", async () => {
    const changed: ProcessApi = { ...api, excel: async () => Promise.reject(new ProcessHttpError(422, "missing-column", "missing-column")) };
    await expect(importExcel({ ...env, api: changed }, FILE)).rejects.toBeInstanceOf(NoMapping);
  });
});

describe("investments", () => {
  const buy = { instrument_key: "INF1", folio_last4: "1", date: "2026-12-08", kind: "sip" as const, units: "10", amount_paise: 499975, nav: "50" };
  beforeEach(() => {
    cas = {
      source: "cams",
      cas_type: null,
      period_from: "2026-12-01",
      period_to: "2026-12-19",
      instruments: [{ key: "INF1", name: "Fund", isin: "INF1", amfi: null, kind: "mutual_fund" }],
      holdings: [],
      transactions: [buy, buy],
      warning_count: 0,
    };
  });

  it("two equal purchases on one day are two, and the file again adds none", async () => {
    expect(await importCas(env, FILE)).toMatchObject({ newTransactions: 2 });
    expect(await importCas(env, FILE)).toMatchObject({ newTransactions: 0, knownTransactions: 2 });
  });

  it("a SIP less stamp duty is confirmed; one of another amount is not", async () => {
    await importCas(env, FILE);
    const d = await put({ amount_paise: 500000, category_id: "cat:investment.mutual_funds", flow_type: "investment", occurred_at: "2026-12-07T09:00:00+05:30" });
    const e = await put({ amount_paise: 510000, category_id: "cat:investment.mutual_funds", flow_type: "investment", occurred_at: "2026-12-07T09:00:00+05:30" });
    const got = new Map((await confirmSips(env, NOW)).map((s) => [s.transactionId, s.confirmed]));
    expect([got.get(d), got.get(e)]).toEqual([true, false]);
    expect(stampDutyRoom(500000)).toBe(51);
  });
});

describe("your own payment list", () => {
  it("adds what is new, with its category, and nothing the second time", async () => {
    list = [listed(), listed({ index: 1, narration: "Auto", counterparty_raw: "Auto", amount_paise: 8000, category_key: null })];
    expect(await importPaymentList(env, FILE)).toMatchObject({ lines: 2, created: 2, matched: 0, known: 0 });
    expect(await importPaymentList(env, FILE)).toMatchObject({ created: 0, known: 2 });
    expect(live()).toHaveLength(2);
    expect(live().find((t) => t["amount_paise"] === 25000)).toMatchObject({ category_id: "cat:essential.groceries", rule_id: "import.category", label_source: "rule", account_id: null });
    expect(homeView(db, MONTH, NOW).spentPaise).toBe(33000);
  });

  it("a payment the bank already told is linked, not added; two equal lines need two payments", async () => {
    texts.set("s", parsed());
    await sms("s");
    list = [listed(), listed({ index: 1 })];
    expect(await importPaymentList(env, FILE)).toMatchObject({ created: 1, matched: 1 });
    expect(live()).toHaveLength(2);
    expect(live().filter((t) => t["category_id"] === "cat:essential.groceries")).toHaveLength(2);
  });

  it("your own label is not changed by the list", async () => {
    const mine = await put({ amount_paise: 25000, category_id: "cat:discretionary.shopping", flow_type: "expense", label_source: "user", status: "confirmed" });
    list = [listed()];
    expect(await importPaymentList(env, FILE)).toMatchObject({ matched: 1 });
    expect(row(mine)["category_id"]).toBe("cat:discretionary.shopping");
  });

  it("messages and statements that arrive later take the place of listed payments, one each", async () => {
    list = [listed(), listed({ index: 1 })];
    await importPaymentList(env, FILE);
    texts.set("s", parsed());
    await sms("s");
    expect(live()).toHaveLength(2);
    lines = [line({ balance_after_paise: 5 }), line({ index: 1, balance_after_paise: 4, narration: "POS AGAIN" })];
    await importStatement(env, bank, FILE);
    expect(live()).toHaveLength(2);
    expect(live().every((t) => t["account_id"] === bank && t["category_id"] === "cat:essential.groceries")).toBe(true);
    expect(await importPaymentList(env, FILE)).toMatchObject({ created: 0, known: 2 });
  });
});
