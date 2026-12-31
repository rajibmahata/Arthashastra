import { beforeEach, describe, expect, it } from "vitest";
import { duplicatesOf, keepBoth, markDuplicate, suspectedDuplicates, unmarkDuplicate } from "../src/agents/duplicates";
import { markAllDuplicates, undoAll } from "../src/agents/mark-all";
import { kindsFor, putBack, remember, setKind, type Before } from "../src/agents/kind";
import { correctLabel, ensureCategories } from "../src/agents/label";
import { needsAndWants } from "../src/agents/savings";
import { NONE, totalBehind } from "../src/views/behind";
import { activityList, homeView, transactionDetail } from "../src/views/index";
import { categorySpend, dailySpend } from "../src/views/spend";
import { flowTotals } from "../src/views/flow";
import { monthRange } from "../src/views/index";
import { FakeServer, device, newKey } from "./helpers";

const START = Date.parse("2026-12-10T10:00:00+05:30");
const MONTH = "2026-12";
type Env = Awaited<ReturnType<typeof device>>;
let env: Env;
let bank: string;
let n = 0;

const pay = async (minutes: number, paise: number, over: Record<string, unknown> = {}, source = "sms"): Promise<string> => {
  n += 1;
  const id = await env.engine.upsert("transactions", {
    account_id: bank, occurred_at: new Date(START + minutes * 60_000).toISOString(), amount_paise: paise, direction: "debit", mode: "upi",
    status: "auto", source, source_hash: `h${n}`, ...over,
  } as never);
  await env.engine.upsert("transaction_sources", { transaction_id: id, source, source_hash: `h${n}` });
  return id;
};
const label = (category: string, source = "rule"): Record<string, unknown> => ({ category_id: `cat:${category}`, flow_type: category.split(".")[0], label_source: source, rule_id: "x", confidence: 1 });
const home = () => homeView(env.db, MONTH, START + 86_400_000);

beforeEach(async () => {
  env = await device(new FakeServer(), await newKey(), "dev-a", () => START);
  await ensureCategories(env as never);
  bank = await env.engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "1234" });
});

describe("likely duplicates are asked about", () => {
  it("asks about the same amount on the same account minutes apart, and keeps the earlier one", async () => {
    const a = await pay(0, 54000);
    const b = await pay(3, 54000);
    const [s, ...rest] = suspectedDuplicates(env.db);
    expect(rest).toEqual([]);
    expect([s!.keep.id, s!.copy.id]).toEqual([a, b]);
    expect(s!.reasons).toContain("They are 3 minutes apart");
    expect(home().spentPaise).toBe(108000); // asking changes nothing
  });
  it("names the same balance after as the first reason, even when the payee was read differently", async () => {
    const p = await env.engine.upsert("counterparties", { name: "Cafe", normalized: "cafe", kind: "merchant" } as never);
    const q = await env.engine.upsert("counterparties", { name: "Cafe Mira", normalized: "cafe mira", kind: "merchant" } as never);
    await pay(0, 54000, { balance_after_paise: 900, counterparty_id: p });
    await pay(3, 54000, { balance_after_paise: 900, counterparty_id: q });
    expect(suspectedDuplicates(env.db)[0]!.reasons[0]).toBe("The balance after is the same in both");
  });
  it("stays quiet when the evidence says two payments", async () => {
    await pay(0, 100, { ref_no: "1" });
    await pay(1, 100, { ref_no: "2" });
    await pay(0, 200, { balance_after_paise: 900 });
    await pay(1, 200, { balance_after_paise: 700 });
    await pay(0, 300);
    await pay(30, 300); // half an hour apart
    await pay(0, 400);
    await pay(1, 400, { direction: "credit" });
    const other = await env.engine.upsert("accounts", { kind: "bank", institution: "Kotak", last4: "9012" });
    await pay(0, 500);
    await pay(1, 500, { account_id: other });
    await pay(0, 600, {}, "statement");
    await pay(1, 600, {}, "statement"); // two lines of a statement
    expect(suspectedDuplicates(env.db)).toEqual([]);
  });
  it("compares a statement line with a message by day", async () => {
    await pay(0, 700);
    await pay(300, 700, {}, "statement");
    expect(suspectedDuplicates(env.db)).toHaveLength(1);
  });
  it("keeps the one you labelled, and does not ask again once you answered", async () => {
    const a = await pay(0, 54000);
    const b = await pay(3, 54000, label("spending.food_and_dining", "user"));
    expect(suspectedDuplicates(env.db)[0]!.keep.id).toBe(b);
    await keepBoth(env, a, b);
    expect(suspectedDuplicates(env.db)).toEqual([]);
    await markDuplicate(env, a, b);
    await unmarkDuplicate(env, a);
    expect(suspectedDuplicates(env.db)).toEqual([]);
  });
});

describe("marking all of them (CR-090)", () => {
  it("says where each side came from, so the two can be compared", async () => {
    await pay(0, 700, { balance_after_paise: 900 });
    await pay(300, 700, {}, "statement");
    const s = suspectedDuplicates(env.db)[0]!;
    expect([s.keep.sources, s.copy.sources]).toEqual([["sms"], ["statement"]]);
    expect(s.keep.balanceAfterPaise).toBe(900);
    expect(s.keep.accountLast4).toMatch(/^\d{4}$/);
  });
  it("marks each copy against its own payment, counts each once, and is taken back whole", async () => {
    for (const p of [100, 200, 300]) {
      await pay(0, p);
      await pay(2, p);
    }
    const asked = suspectedDuplicates(env.db);
    const steps: Before[] = [];
    const seen: string[] = [];
    expect(await markAllDuplicates(env, asked, (id, b) => { seen.push(id); if (b) steps.push(b); })).toBe(3);
    expect(seen).toEqual(asked.map((s) => s.copy.id));
    for (const s of asked) expect(env.engine.get("transactions", s.copy.id)).toMatchObject({ status: "excluded", duplicate_of: s.keep.id });
    expect(home().spentPaise).toBe(600);
    expect(suspectedDuplicates(env.db)).toEqual([]);
    await undoAll(env, steps);
    expect(home().spentPaise).toBe(1200);
    expect(suspectedDuplicates(env.db)).toHaveLength(3); // a slip, not "both are real"
  });
  it("leaves a pair alone that was answered in the meantime", async () => {
    await pay(0, 100);
    await pay(2, 100);
    const asked = suspectedDuplicates(env.db);
    await markDuplicate(env, asked[0]!.keep.id, asked[0]!.copy.id); // the other way round, on another device
    expect(await markAllDuplicates(env, asked, () => undefined)).toBe(0);
    expect(home().spentPaise).toBe(100); // never both hidden
  });
});

describe("a marked duplicate", () => {
  it("stays in All, is in no total and no other list", async () => {
    const a = await pay(0, 54000);
    const b = await pay(3, 54000);
    await markDuplicate(env, b, a);
    expect(activityList(env.db, { month: MONTH }).map((t) => [t.id, t.duplicate])).toEqual([[b, true], [a, false]]);
    expect(activityList(env.db, { month: MONTH, filter: "spending" }).map((t) => t.id)).toEqual([a]);
    expect(home().spentPaise).toBe(54000);
    expect(totalBehind(env.db, { of: "spent", month: MONTH }).leftOut).toEqual([{ label: "Marked duplicates", paise: 54000 }]);
  });
  it("is not brought back by a new label", async () => {
    const a = await pay(0, 54000);
    const b = await pay(3, 54000);
    await markDuplicate(env, b, a);
    await correctLabel(env as never, b, "spending.shopping");
    expect(home().spentPaise).toBe(54000);
  });
  it("can be undone, with the copies that pointed at it", async () => {
    const a = await pay(0, 54000);
    const b = await pay(1, 54000);
    const c = await pay(2, 54000);
    await markDuplicate(env, c, b);
    const before = remember(env, b);
    await markDuplicate(env, b, a);
    expect(duplicatesOf(env.db, a)).toHaveLength(2);
    await putBack(env, before);
    expect(duplicatesOf(env.db, b).map((x) => x.id)).toEqual([c]);
    expect(home().spentPaise).toBe(108000);
  });
});

describe("what a payment is", () => {
  it("moves between the lists and totals at once, and undo restores it", async () => {
    const id = await pay(0, 500000, label("spending.shopping"));
    const before = await setKind(env, id, "investments");
    expect(transactionDetail(env.db, id)!.list).toBe("investments");
    expect([home().spentPaise, home().groups.investments]).toEqual([500000, 500000]);
    await setKind(env, id, "own");
    expect([home().spentPaise, home().movedPaise]).toEqual([0, 500000]);
    await setKind(env, id, "refund");
    expect([home().spentPaise, home().incomePaise]).toEqual([0, 0]);
    await putBack(env, before);
    expect(transactionDetail(env.db, id)).toMatchObject({ list: "expenses", categoryKey: "spending.shopping", ruleId: "x" });
  });
  it("counts a debit you call income as income everywhere, and keeps the bank direction", async () => {
    const id = await pay(0, 500000);
    await setKind(env, id, "income");
    const { from, to } = monthRange(MONTH);
    expect(flowTotals(env.db, from, to)).toEqual({ incomePaise: 500000, spentPaise: 0, movedPaise: 0, refundedPaise: 0, lentPaise: 0, lentBackPaise: 0 });
    expect([home().incomePaise, home().spentPaise]).toEqual([500000, 0]);
    expect(activityList(env.db, { filter: "income", month: MONTH })).toHaveLength(1);
    expect(transactionDetail(env.db, id)!.direction).toBe("debit");
  });
  it("does not let a rule or the model turn a debit into income", async () => {
    await pay(0, 500000, label("income.cashback", "ml"));
    await pay(9, 100, label("income.cashback", "rule"));
    expect([home().incomePaise, home().spentPaise]).toEqual([0, 500100]);
    expect(activityList(env.db, { month: MONTH }).every((t) => t.list === "expenses")).toBe(true);
  });
  it("offers only what fits money that came in", async () => {
    const id = await pay(0, 500, { direction: "credit" });
    expect(kindsFor("credit")).toEqual(["income", "expenses", "bill", "refund", "own", "lent"]);
    await expect(setKind(env, id, "investments")).rejects.toThrow(/came in/);
  });
  it("frees the other leg when a move was not a move, and undo pairs them again", async () => {
    const a = await pay(0, 1000, label("own_move.self_transfer"));
    const b = await pay(1, 1000, { ...label("own_move.self_transfer"), direction: "credit", paired_with: a });
    await env.engine.upsert("transactions", { id: a, paired_with: b });
    const before = await setKind(env, a, "expenses");
    expect(home()).toMatchObject({ spentPaise: 1000, incomePaise: 1000 });
    await putBack(env, before);
    expect(home()).toMatchObject({ spentPaise: 0, incomePaise: 0, movedPaise: 1000 });
  });
});

describe("the payments behind a total", () => {
  const sum = (of: Parameters<typeof totalBehind>[1]): number => totalBehind(env.db, of).items.reduce((a, t) => a + t.amountPaise, 0);
  beforeEach(async () => {
    await pay(0, 8_500_000, { ...label("income.salary"), direction: "credit" });
    await pay(20, 200_000, label("investment.ppf"));
    await pay(40, 54_000, label("spending.food_and_dining"));
    await pay(60, 30_000, label("spending.rent_and_housing"));
    await pay(80, 7_000); // no label, no payee
    await pay(100, 1_000_000, label("own_move.self_transfer"));
    await pay(101, 1_000_000, { ...label("own_move.self_transfer"), direction: "credit" });
    await pay(120, 89_900, { ...label("refund.refund"), direction: "credit" });
    await pay(2000, 11_000, label("spending.shopping"));
    await pay(60 * 24 * 40, 99, label("spending.shopping")); // another month
  });
  it("adds up to what Home shows", () => {
    const h = home();
    expect(sum({ of: "spent", month: MONTH })).toBe(h.spentPaise);
    expect(sum({ of: "income", month: MONTH })).toBe(h.incomePaise);
    expect(sum({ of: "invested", month: MONTH })).toBe(h.groups.investments);
    expect(sum({ of: "moved", month: MONTH })).toBe(h.movedPaise);
    expect(sum({ of: "wants", month: MONTH })).toBe(needsAndWants(env.db, MONTH)!.wantsPaise);
    expect(totalBehind(env.db, { of: "left", month: MONTH }).totalPaise).toBe(h.leftPaise);
    for (const [group, paise] of Object.entries(h.groups)) expect(sum({ of: "spent", month: MONTH, group: group as never })).toBe(paise);
  });
  it("adds up for every category and every day", () => {
    for (const c of categorySpend(env.db, MONTH)) expect(sum({ of: "spent", month: MONTH, category: c.key ?? NONE })).toBe(c.paise);
    for (const d of dailySpend(env.db, MONTH, START).days) expect(sum({ of: "spent", month: MONTH, day: d.day })).toBe(d.paise);
    expect(sum({ of: "spent", month: MONTH, payee: NONE })).toBe(home().spentPaise);
  });
  it("shows the steps and what is left out", () => {
    const t = totalBehind(env.db, { of: "spent", month: MONTH });
    expect(t.parts.reduce((a, p) => a + p.paise, 0)).toBe(t.totalPaise);
    expect(t.leftOut).toEqual([{ label: "Moved between your accounts", paise: 1_000_000 }, { label: "Refunds", paise: 89_900 }]);
  });
});
