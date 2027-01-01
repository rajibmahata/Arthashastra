import { beforeEach, describe, expect, it } from "vitest";
import {
  accountBalance, cashInHand, correctLabel, deleteAccount, ensureCategories, linkMove, linkToAccount, moveCandidates, owedOnCard, pairOwnMoves, putBack, recordParsed, runPipeline,
  setAccountBalance, setCashTracking, setKind, setOtherSide, setOwnNames, beforeAll as joinUndo, unpairOwnMove, type LabelEnv, type ParsedTxn, type ProcessApi,
} from "../src/agents/index";
import { searchHasher } from "../src/crypto/index";
import type { SqlValue } from "../src/db/types";
import { totalBehind } from "../src/views/behind";
import { homeView, transactionDetail, wealthView } from "../src/views/index";
import { FakeServer, device, newKey } from "./helpers";

type Device = Awaited<ReturnType<typeof device>>;

// CR-079, gaps 1 to 13: money between accounts. Every scenario is one that gave a wrong total before.
const NOW = Date.parse("2026-12-20T10:00:00+05:30");
const none = async (): Promise<never> => { throw new Error("unused"); };
const api = { cas: none, excel: none, sms: none, payments: none, detect: none, statement: none, train: none, classify: async (items: { ref: string }[]) => items.map((i) => ({ ref: i.ref, label: null })) } as unknown as ProcessApi;

let env: LabelEnv;
let phone: Device;
let laptop: Device; // the same person, the same server
let hdfc: string;
let kotak: string;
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
const home = () => {
  const h = homeView(env.db, "2026-12", NOW);
  return { income: h.incomePaise / 100, spent: h.spentPaise / 100, moved: h.movedPaise / 100 };
};
const at = (day: string): Date => new Date(`${day}T08:00:00+05:30`);

beforeEach(async () => {
  const dk = await newKey();
  const server = new FakeServer();
  const d = await device(server, dk, "dev-a", () => NOW);
  phone = d;
  laptop = await device(server, dk, "dev-b", () => NOW);
  env = { db: d.db, engine: d.engine, api, hash: await searchHasher(dk), now: () => NOW };
  await ensureCategories(env);
  hdfc = await d.engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "1111", is_own: 1 });
  kotak = await d.engine.upsert("accounts", { kind: "bank", institution: "Kotak Bank", last4: "2222", is_own: 1 });
  card = await d.engine.upsert("accounts", { kind: "card", institution: "HDFC Bank", last4: "9999", is_own: 1 });
});

describe("income and spending (gaps 1 to 9)", () => {
  it("1: matches equal moves on days next to each other in time order", async () => {
    const ids: string[] = [];
    for (const day of ["2026-12-01", "2026-12-02"]) ids.push(await pay(null, day, 5000), await pay(null, day, 5000, { ...IN, account_id: kotak, time: "10:01:00" }));
    await run();
    expect(home()).toEqual({ income: 0, spent: 0, moved: 10000 });
    expect([row(ids[0]!)["paired_with"], row(ids[2]!)["paired_with"]]).toEqual([ids[1], ids[3]]);
  });
  it("1: asks when the numbers on each side differ", async () => {
    const d = await pay(null, "2026-12-01", 5000);
    await pay(null, "2026-12-02", 5000);
    await pay(null, "2026-12-02", 5000, { ...IN, account_id: kotak });
    await run();
    expect(row(d)).toMatchObject({ paired_with: null, status: "needs_review" });
  });
  it("2: a shop and a friend with the same amount are not a move", async () => {
    await pay("SWIGGY", "2026-12-01", 500, label("spending.food_and_dining", "directory"));
    await pay("RAHUL", "2026-12-02", 500, { ...IN, account_id: kotak });
    await run();
    expect(home()).toEqual({ income: 500, spent: 500, moved: 0 });
  });
  it("2: asks about a payment to a person, unless your own name or a reference proves it", async () => {
    const d = await pay("RAHUL", "2026-12-01", 700, label("transfer_person.other_person"));
    await pay(null, "2026-12-01", 700, { ...IN, account_id: kotak });
    const mine = await pay("RAJIB MAHATA", "2026-12-05", 900);
    await pay(null, "2026-12-05", 900, { ...IN, account_id: kotak });
    const ref = await pay("SOMEONE", "2026-12-08", 800, { ref_no: "777" });
    await pay(null, "2026-12-08", 800, { ...IN, account_id: kotak, ref_no: "777" });
    await setOwnNames(env, ["RAJIB MAHATA"]);
    await run();
    expect(row(d)).toMatchObject({ paired_with: null, status: "needs_review" });
    expect(row(mine)["flow_type"]).toBe("own_move");
    expect(row(ref)["rule_id"]).toBe("own_move.reference");
  });
  it.each(["CRED CLUB", "HDFC CREDIT CARD BILL", "CC PAYMENT 9999", "HDFC BANK CARD AUTOPAY"])("3: the bill paid through %s is not counted on top of the purchases", async (name) => {
    await pay("AMAZON", "2026-12-01", 8000, { account_id: card, ...label("spending.shopping") });
    await pay(name, "2026-12-05", 8000);
    await run();
    expect(home()).toEqual({ income: 0, spent: 8000, moved: 8000 });
    expect(owedOnCard(env.db, card).owedPaise).toBe(0);
  });
  it("3: a bill for a card that is not in the app stays spending", async () => {
    await pay("CC PAYMENT 4321", "2026-12-05", 8000);
    await run();
    expect(home().spent).toBe(8000);
    await deleteAccount(env, card);
    await pay("CRED CLUB", "2026-12-06", 100);
    await run();
    expect(home().spent).toBe(8100);
  });
  it("3: a wallet top up is a move only when the wallet is in the app", async () => {
    const id = await pay("PAYTM WALLET", "2026-12-05", 300);
    await run();
    expect(home().spent).toBe(300);
    await env.engine.upsert("accounts", { kind: "wallet", institution: "Paytm", last4: "0001", is_own: 1 });
    await run();
    expect(row(id)["category_id"]).toBe("cat:own_move.wallet_top_up");
  });
  it("4: marking one side changes the other side too, and undo puts both back", async () => {
    const d = await pay("KOTAK SAVINGS PLAN", "2026-12-01", 5000);
    const c = await pay(null, "2026-12-05", 5000, { ...IN, account_id: kotak });
    await run();
    expect(home()).toEqual({ income: 5000, spent: 5000, moved: 0 });
    const before = await setKind(env, d, "own");
    expect(home()).toEqual({ income: 0, spent: 0, moved: 5000 });
    expect(row(c)["paired_with"]).toBe(d);
    await putBack(env, before);
    expect(home()).toEqual({ income: 5000, spent: 5000, moved: 0 });
  });
  it("4: offers the possible sides and links the one you pick", async () => {
    const d = await pay(null, "2026-12-01", 5000);
    const friend = await pay("RAHUL", "2026-12-02", 5000, { ...IN, account_id: kotak });
    await setKind(env, d, "own");
    expect(row(d)["paired_with"]).toBeNull();
    expect(moveCandidates(env.db, d)).toMatchObject([{ id: friend, otherName: true, account: "Kotak Bank xx2222" }]);
    await linkMove(env, d, friend);
    await run();
    expect(home()).toEqual({ income: 0, spent: 0, moved: 5000 });
  });
  it("5: a new category on one side sets the other side free", async () => {
    const d = await pay(null, "2026-12-01", 5000);
    const c = await pay(null, "2026-12-01", 5000, { ...IN, account_id: kotak });
    await run();
    await correctLabel(env, d, "spending.shopping");
    await run();
    expect(home()).toEqual({ income: 5000, spent: 5000, moved: 0 });
    expect(row(c)["flow_type"]).toBeNull();
  });
  it("5: puts right a side left behind by an older version", async () => {
    const d = await pay(null, "2026-12-01", 5000, label("spending.shopping", "user"));
    const c = await pay(null, "2026-12-01", 5000, { ...IN, account_id: kotak, ...label("own_move.self_transfer"), paired_with: d });
    await env.engine.upsert("transactions", { id: d, paired_with: c });
    await run();
    expect(home()).toEqual({ income: 5000, spent: 5000, moved: 0 });
  });
  it("6: a transfer that arrived a fee short is a move, and only the fee is spent", async () => {
    await setAccountBalance(env, hdfc, 2_000_000, at("2026-12-01"));
    const d = await pay(null, "2026-12-01", 5005, { mode: "imps" });
    await pay(null, "2026-12-01", 5000, { ...IN, account_id: kotak, mode: "imps" });
    await run();
    await run();
    expect(home()).toMatchObject({ income: 0, spent: 5 });
    expect(accountBalance(env.db, hdfc).balancePaise).toBe(1_499_500);
    expect(transactionDetail(env.db, `fee:${d}`)!.pairedWith).toBeNull();
    await unpairOwnMove(env, d);
    expect(home()).toEqual({ income: 5000, spent: 5005, moved: 0 });
  });
  it("6: a difference larger than a fee, or a UPI payment, is not a fee", async () => {
    await pay(null, "2026-12-01", 5100, { mode: "imps" });
    await pay(null, "2026-12-01", 5000, { ...IN, account_id: kotak });
    await pay(null, "2026-12-10", 3005);
    await pay(null, "2026-12-10", 3000, { ...IN, account_id: kotak });
    await run();
    expect(home()).toEqual({ income: 8000, spent: 8105, moved: 0 });
  });
  it("7: the same reference is enough when one account is unknown", async () => {
    await pay(null, "2026-12-01", 5000, { account_id: null, ref_no: "612345" });
    await pay(null, "2026-12-01", 5000, { ...IN, account_id: kotak, ref_no: "612345" });
    await run();
    expect(home()).toEqual({ income: 0, spent: 0, moved: 5000 });
  });
  it("8: cash put back into the bank is not income while cash is tracked", async () => {
    await pay(null, "2026-12-01", 10000, { mode: "atm" });
    await setCashTracking(env, true);
    await pay("CASH DEPOSIT", "2026-12-05", 4000, IN);
    await run();
    expect(home().income).toBe(0);
    expect(cashInHand(env.db)).toMatchObject({ withdrawnPaise: 1_000_000, depositedPaise: 400_000, inHandPaise: 600_000 });
    await setCashTracking(env, false);
    expect(home()).toMatchObject({ income: 4000, spent: 10000 });
  });
  it("9: a payment that came back is a refund, once", async () => {
    await pay("RAHUL", "2026-12-01", 3000);
    await pay("RAHUL", "2026-12-01", 3000, { ...IN, time: "10:05:00" });
    await run();
    await pay("RAHUL", "2026-12-02", 3000, IN);
    await run();
    expect(home()).toMatchObject({ income: 3000, spent: 3000 });
    expect(homeView(env.db, "2026-12", NOW).refundedPaise).toBe(300_000);
  });
});

describe("balances (gaps 10 to 12)", () => {
  const parsed = (over: Partial<ParsedTxn> = {}): ParsedTxn => ({ amount_paise: 500_000, direction: "credit", mode: "upi", account_last4: "2222", account_kind: "bank", counterparty_raw: null, ref_no: "991", balance_after_paise: null, occurred_at: "2026-12-04T09:00:00+05:30", codes: [], ...over });
  beforeEach(async () => {
    await setAccountBalance(env, hdfc, 2_000_000, at("2026-12-01"));
    await setAccountBalance(env, kotak, 1_000_000, at("2026-12-01"));
  });
  const balances = () => [hdfc, kotak].map((a) => accountBalance(env.db, a).balancePaise! / 100);

  it("10: naming the other account moves both balances", async () => {
    const d = await pay("SOMETHING", "2026-12-02", 5000);
    await linkToAccount(env, d, kotak);
    await run();
    expect(balances()).toEqual([15000, 15000]);
    expect(home()).toEqual({ income: 0, spent: 0, moved: 5000 });
    expect(transactionDetail(env.db, d)!.pairedWith?.account).toBe("Kotak Bank xx2222");
  });
  it("10: the message of the other bank takes the place of the named side, whatever is read first", async () => {
    const d = await pay("SOMETHING", "2026-12-02", 5000);
    await linkToAccount(env, d, kotak);
    const r = await recordParsed(env, parsed(), { source: "sms", sourceHash: "late", header: "KOTAKB" });
    await run();
    expect(balances()).toEqual([15000, 15000]);
    expect(row(d)["paired_with"]).toBe(r.id);
    expect(row(r.id)).toMatchObject({ source: "sms", paired_with: d, flow_type: "own_move" });
    expect(env.db.all("SELECT 1 FROM transactions WHERE deleted = 0 AND source = 'mirror'")).toHaveLength(0);
  });
  it("10: the named side goes when the payment is something else, or the account is deleted", async () => {
    const d = await pay("SOMETHING", "2026-12-02", 5000);
    await linkToAccount(env, d, kotak);
    await correctLabel(env, d, "spending.shopping");
    expect(balances()).toEqual([15000, 10000]);
    const e = await pay("SOMETHING", "2026-12-03", 100);
    await linkToAccount(env, e, kotak);
    await deleteAccount(env, hdfc);
    await run();
    expect(accountBalance(env.db, kotak).balancePaise).toBe(1_000_000);
    expect(home().income).toBe(0);
  });
  it("the chosen account can be changed, and both taps are undone together (CR-097)", async () => {
    const third = await env.engine.upsert("accounts", { kind: "bank", institution: "SBI", last4: "3333", is_own: 1 });
    await setAccountBalance(env, third, 0, at("2026-12-01"));
    const d = await pay("SOMETHING", "2026-12-02", 5000, label("spending.shopping"));
    let undo = await setKind(env, d, "own");
    const tap = async (account: string) => { undo = joinUndo(undo, await setOtherSide(env, d, { account })); };
    await tap(kotak);
    expect(balances()).toEqual([15000, 15000]);
    await tap(third);
    expect([...balances(), accountBalance(env.db, third).balancePaise]).toEqual([15000, 10000, 500_000]);
    expect(transactionDetail(env.db, d)!.pairedWith).toMatchObject({ accountId: third, account: "SBI xx3333" });
    await tap(card); // a card makes it a bill, and a bank account makes it a move again
    expect(row(d)["category_id"]).toBe("cat:own_move.credit_card_bill");
    await tap(kotak);
    expect(row(d)["category_id"]).toBe("cat:own_move.self_transfer");
    await putBack(env, undo);
    await run();
    expect(row(d)).toMatchObject({ paired_with: null, category_id: "cat:spending.shopping" });
    expect(balances()).toEqual([15000, 10000]);
    expect(env.db.all("SELECT 1 FROM transactions WHERE deleted = 0 AND source = 'mirror'")).toHaveLength(0);
  });
  it("changing the account frees the payment it was linked with, and undo links it again (CR-097)", async () => {
    const third = await env.engine.upsert("accounts", { kind: "bank", institution: "SBI", last4: "3333", is_own: 1 });
    const d = await pay(null, "2026-12-02", 5000);
    const c = await pay(null, "2026-12-02", 5000, { ...IN, account_id: kotak });
    await run();
    expect(row(d)["paired_with"]).toBe(c);
    const undo = await setOtherSide(env, d, { account: third });
    await run();
    expect(row(c)).toMatchObject({ paired_with: null, flow_type: null });
    expect(transactionDetail(env.db, d)!.pairedWith?.accountId).toBe(third);
    await putBack(env, undo);
    await run();
    expect([row(d)["paired_with"], row(c)["paired_with"]]).toEqual([c, d]);
    expect(balances()).toEqual([15000, 15000]);
  });
  it("undo of a change goes back to the account named before (CR-097)", async () => {
    const third = await env.engine.upsert("accounts", { kind: "bank", institution: "SBI", last4: "3333", is_own: 1 });
    const d = await pay("SOMETHING", "2026-12-02", 5000);
    await linkToAccount(env, d, kotak);
    await putBack(env, await setOtherSide(env, d, { account: third }));
    await run();
    expect(transactionDetail(env.db, d)!.pairedWith?.accountId).toBe(kotak);
    expect(balances()).toEqual([15000, 15000]);
    const e = await pay("OTHER", "2026-12-03", 100, label("own_move.self_transfer", "user"));
    await putBack(env, await setOtherSide(env, e, { account: kotak }));
    expect(row(e)["paired_with"]).toBeNull();
    expect(balances()).toEqual([14900, 15000]);
  });
  it("10: refuses the account the payment is on", async () => {
    await expect(linkToAccount(env, await pay(null, "2026-12-02", 5000), hdfc)).rejects.toThrow(/other account/);
  });
  it("11: what is owed on a card is shown and taken away", async () => {
    await pay("AMAZON", "2026-12-02", 8000, { account_id: card });
    const w = wealthView(env.db);
    expect(w.cards).toMatchObject([{ last4: "9999", owedPaise: 800_000, setDay: null }]);
    expect(w.netPaise).toBe(3_000_000 - 800_000);
    await setAccountBalance(env, card, 1_200_000, at("2026-12-03"));
    const bill = await pay("CC PAYMENT 9999", "2026-12-05", 5000);
    await run();
    expect(owedOnCard(env.db, card).owedPaise).toBe(700_000);
    await linkToAccount(env, bill, card); // the same bill, now linked: taken away once
    expect(owedOnCard(env.db, card).owedPaise).toBe(700_000);
  });
  it("12: a move known only from the receiving side is counted once", async () => {
    await setOwnNames(env, ["RAJIB MAHATA"]);
    await pay("RAJIB MAHATA", "2026-12-02", 2200, IN);
    await run();
    expect(home()).toEqual({ income: 0, spent: 0, moved: 2200 });
    expect(totalBehind(env.db, { of: "moved", month: "2026-12" }).totalPaise).toBe(220_000);
  });
});

describe("lent money (gap 13)", () => {
  it("is on its own line, with what comes back from the same person up to what is out", async () => {
    const d = await pay("RAHUL", "2026-12-01", 10000);
    await setKind(env, d, "lent");
    await pay("RAHUL", "2026-12-10", 4000, IN);
    await pay("RAHUL", "2026-12-15", 7000, IN); // more than is still out
    await run();
    await run();
    expect(home()).toEqual({ income: 7000, spent: 0, moved: 0 });
    expect(homeView(env.db, "2026-12", NOW)).toMatchObject({ lentPaise: 1_000_000, lentBackPaise: 400_000, leftPaise: 700_000 });
    const t = totalBehind(env.db, { of: "lent", month: "2026-12" });
    expect([t.items.length, t.totalPaise]).toEqual([2, 600_000]);
  });
  it("other payments to people still count as before", async () => {
    await pay("RAHUL", "2026-12-01", 10000, label("transfer_person.friends", "user"));
    await pay("RAHUL", "2026-12-15", 10000, IN);
    await run();
    expect(home()).toEqual({ income: 10000, spent: 10000, moved: 0 });
  });
});

it("changes nothing when it runs again, and writes nothing new to sync", async () => {
  await pay(null, "2026-12-01", 5005, { mode: "neft" });
  await pay(null, "2026-12-01", 5000, { ...IN, account_id: kotak });
  await pay("CRED CLUB", "2026-12-05", 8000);
  await run();
  await pairOwnMoves(env);
  const before = env.engine.pendingCount();
  await run();
  expect(env.engine.pendingCount()).toBe(before);
});

describe("found in the code review", () => {
  const other = (): LabelEnv => ({ ...env, db: laptop.db, engine: laptop.engine });
  const totals = (db: LabelEnv["db"]) => {
    const h = homeView(db, "2026-12", NOW);
    return { income: h.incomePaise / 100, spent: h.spentPaise / 100, moved: h.movedPaise / 100 };
  };
  const syncBoth = async () => {
    for (let i = 0; i < 2; i++) for (const d of [phone, laptop]) await d.engine.sync();
  };
  const both = () => [totals(phone.db), totals(laptop.db)];

  it("a link you take back is taken back on the other device too", async () => {
    const d = await pay("RAHUL", "2026-12-01", 700);
    const c = await pay("SOMEONE", "2026-12-02", 700, { ...IN, account_id: kotak });
    await setKind(env, d, "own");
    await linkMove(env, d, c);
    await syncBoth();
    expect(both()).toEqual([{ income: 0, spent: 0, moved: 700 }, { income: 0, spent: 0, moved: 700 }]);
    await unpairOwnMove(env, d);
    await syncBoth();
    await run();
    await runPipeline(other(), { show: () => undefined }, NOW);
    await syncBoth();
    expect(both()).toEqual([{ income: 700, spent: 700, moved: 0 }, { income: 700, spent: 700, moved: 0 }]);
  });
  it("a side relabelled on one device frees the other side on both", async () => {
    const d = await pay("RAHUL", "2026-12-01", 700);
    const c = await pay("SOMEONE", "2026-12-02", 700, { ...IN, account_id: kotak });
    await linkMove(env, d, c);
    await syncBoth();
    await correctLabel(env, d, "spending.shopping");
    await syncBoth();
    await runPipeline(other(), { show: () => undefined }, NOW);
    await syncBoth();
    expect(both()).toEqual([{ income: 700, spent: 700, moved: 0 }, { income: 700, spent: 700, moved: 0 }]);
  });
  it("undo of a kind reaches the other device", async () => {
    const d = await pay("SWIGGY", "2026-12-01", 700, label("spending.food_and_dining"));
    const before = await setKind(env, d, "income");
    await syncBoth();
    await putBack(env, before);
    await syncBoth();
    expect(both()).toEqual([{ income: 0, spent: 700, moved: 0 }, { income: 0, spent: 700, moved: 0 }]);
  });
  it("a side named on the laptop makes way for the message read on the phone", async () => {
    const d = await pay("SOMETHING", "2026-12-02", 10000);
    await syncBoth();
    await linkToAccount(other(), d, kotak);
    await pay(null, "2026-12-02", 10000, { ...IN, account_id: kotak });
    await syncBoth();
    await run();
    await runPipeline(other(), { show: () => undefined }, NOW);
    await syncBoth();
    expect(both()).toEqual([{ income: 0, spent: 0, moved: 10000 }, { income: 0, spent: 0, moved: 10000 }]);
    for (const x of [phone, laptop]) expect(x.db.all("SELECT 1 FROM transactions WHERE deleted = 0 AND source = 'mirror'")).toHaveLength(0);
  });
  it("the named side also makes way when the bank took a fee, and the fee counts once", async () => {
    const d = await pay("SOMETHING", "2026-12-02", 10005, { mode: "imps" });
    await linkToAccount(env, d, kotak);
    await pay(null, "2026-12-02", 10000, { ...IN, account_id: kotak });
    await run();
    expect(home()).toEqual({ income: 0, spent: 5, moved: 10000 });
    expect(totalBehind(env.db, { of: "moved", month: "2026-12" }).totalPaise).toBe(1_000_000);
  });
  it("a payment from someone else does not take the named side", async () => {
    const d = await pay("SOMETHING", "2026-12-02", 10000);
    await linkToAccount(env, d, kotak);
    await pay("RAHUL VERMA", "2026-12-05", 10000, { ...IN, account_id: kotak });
    await run();
    expect(home()).toEqual({ income: 10000, spent: 0, moved: 10000 });
  });
  it.each(["atm", "card", "cash"])("money out by %s is never one side of a move", async (mode) => {
    await pay(null, "2026-12-01", 10000, { mode });
    await pay(null, "2026-12-02", 10000, { ...IN, account_id: kotak });
    await run();
    expect(home()).toEqual({ income: 10000, spent: 10000, moved: 0 });
  });
  it.each(["METRO CARD PAYMENT", "GIFT CARD PAYMENT", "PAN CARD PAYMENT"])("%s is not a credit card bill", async (name) => {
    await pay(name, "2026-12-01", 500);
    await run();
    expect(home().spent).toBe(500);
  });
  it("bills of a deleted card are spending again", async () => {
    await pay("SHOP", "2026-11-20", 100, { account_id: card, mode: "card" }); // what the bill pays for
    await pay("CRED CLUB", "2026-12-01", 9000);
    await run();
    expect(home().spent).toBe(0);
    await deleteAccount(env, card);
    expect(home().spent).toBe(9000);
  });
  it("undo brings the fee back too", async () => {
    const d = await pay(null, "2026-12-01", 5005, { mode: "imps" });
    await pay(null, "2026-12-01", 5000, { ...IN, account_id: kotak });
    await run();
    await putBack(env, await setKind(env, d, "expenses"));
    expect(home()).toEqual({ income: 0, spent: 5, moved: 5000 });
  });
});
