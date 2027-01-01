import { beforeEach, describe, expect, it } from "vitest";
import { addMonths, addRecurring, detectRecurring, editRecurring, ensureCategories, markRecurringPaid, raiseDueAlerts, removeRecurring, runPipeline, setKind, setRecurringStopped, textFor, type LabelEnv, type ProcessApi } from "../src/agents/index";
import { searchHasher } from "../src/crypto/index";
import { dueCalendar, recurringDetail, recurringView, type RecurringEntry } from "../src/views/index";
import { FakeServer, device, newKey } from "./helpers";

// CR-079, gaps 14 to 22: what repeats. Every scenario is one that was missed or wrong before.
let now = Date.parse("2026-12-20T10:00:00+05:30");
const none = async (): Promise<never> => { throw new Error("unused"); };
const api = { cas: none, excel: none, sms: none, payments: none, detect: none, statement: none, train: none, classify: async (items: { ref: string }[]) => items.map((i) => ({ ref: i.ref, label: null })) } as unknown as ProcessApi;

let env: LabelEnv;
let bank: string;
let n = 0;
type Over = Record<string, string | number | null>;
const label = (key: string): Over => ({ category_id: `cat:${key}`, flow_type: key.split(".")[0]!, label_source: "directory", rule_id: "x", confidence: 1 });
async function pay(who: string | null, day: string, rupees: number, over: Over = {}): Promise<string> {
  let payee: string | null = null;
  if (who) payee = env.db.all<{ id: string }>("SELECT id FROM counterparties WHERE normalized = ?", [who])[0]?.id ?? (await env.engine.upsert("counterparties", { kind: "merchant", name: who, normalized: who }));
  return env.engine.upsert("transactions", { account_id: bank, counterparty_id: payee, occurred_at: `${day}T10:00:00+05:30`, amount_paise: Math.round(rupees * 100), direction: "debit", mode: "upi", status: "auto", source: "sms", source_hash: `h${(n += 1)}`, ...over });
}
/** One payment on the same day of each of these months. */
async function monthly(who: string | null, day: number, amounts: number[], over: Over = {}, first = "2026-09"): Promise<string[]> {
  const out: string[] = [];
  for (const [i, a] of amounts.entries()) if (a > 0) out.push(await pay(who, addMonths(`${first}-${String(day).padStart(2, "0")}`, i), a, over));
  return out;
}
const find = async (): Promise<RecurringEntry[]> => {
  await detectRecurring(env, now);
  return recurringView(env.db, now).entries;
};

beforeEach(async () => {
  now = Date.parse("2026-12-20T10:00:00+05:30");
  const dk = await newKey();
  const d = await device(new FakeServer(), dk, "dev-a", () => now);
  env = { db: d.db, engine: d.engine, api, hash: await searchHasher(dk), now: () => now };
  await ensureCategories(env);
  bank = await d.engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "1111", is_own: 1 });
});

describe("finding what repeats (gaps 14 to 21)", () => {
  it("14: rent and house help are commitments, a friend you pay now and then is not", async () => {
    await monthly("MR SHARMA", 3, [15000, 15000, 15000, 16500], label("transfer_person.rent_to_landlord"));
    await monthly("LAKSHMI", 5, [3000, 3000, 3000, 3000], label("transfer_person.other_person"));
    await monthly("RAHUL", 12, [500, 900, 700, 1200], label("transfer_person.friends"));
    const list = await find();
    expect(list.map((e) => [e.name, e.purpose, e.amountPaise])).toEqual([["MR SHARMA", "home", 1650000], ["LAKSHMI", "family", 300000]]);
    expect(recurringView(env.db, now).fixedCostsPaise).toBe(1950000);
  });
  it("14: money lent is not a commitment", async () => {
    await monthly("RAHUL", 3, [5000, 5000, 5000, 5000], label("transfer_person.lending"));
    expect(await find()).toEqual([]);
  });
  it("15: two SIPs of one fund house are two entries", async () => {
    await monthly("ABC MUTUAL FUND", 5, [2000, 2000, 2000, 2000], label("investment.mutual_funds"));
    await monthly("ABC MUTUAL FUND", 10, [5000, 5000, 5000, 5000], label("investment.mutual_funds"));
    await monthly("BSE STAR", 7, [1000, 1000, 1000, 1000], label("investment.mutual_funds"));
    await monthly("BSE STAR", 7, [2500, 2500, 2500, 2500], label("investment.mutual_funds"));
    const list = await find();
    expect(list.map((e) => [e.name, e.amountPaise, e.dueOn]).sort()).toEqual([["ABC MUTUAL FUND", 200000, "2027-01-05"], ["ABC MUTUAL FUND", 500000, "2027-01-10"], ["BSE STAR", 100000, "2027-01-07"], ["BSE STAR", 250000, "2027-01-07"]]);
    expect(recurringView(env.db, now).fixedCostsPaise).toBe(0);
  });
  it("16: bills that change with the season, and one missed month", async () => {
    await monthly("BESCOM", 8, [800, 2400, 1100, 2900], label("spending.bills_and_utilities"));
    await monthly("AIRTEL FIBER", 12, [999, 999, 0, 999], label("spending.bills_and_utilities"));
    expect((await find()).map((e) => [e.name, e.interval, e.dueOn])).toEqual([["BESCOM", "monthly", "2027-01-08"], ["AIRTEL FIBER", "monthly", "2027-01-12"]]);
  });
  it("17: one extra payment does not stop an entry from following", async () => {
    await monthly("JIO", 5, [299, 299, 299], label("spending.bills_and_utilities"));
    const before = (await find())[0]!;
    await pay("JIO", "2026-11-18", 49, label("spending.bills_and_utilities"));
    await pay("JIO", "2026-12-05", 299, label("spending.bills_and_utilities"));
    const list = await find();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ id: before.id, dueOn: "2027-01-05", lastPaidOn: "2026-12-05", paidThisMonth: true, amountPaise: 29900 });
  });
  it("18: names the bank writes differently, and autopay without a name", async () => {
    const sub = label("spending.subscriptions");
    await pay("NETFLIX COM", "2026-10-15", 649, sub);
    await pay("NETFLIX ENTERTAINMENT", "2026-11-15", 649, sub);
    await pay("NETFLIX UPI", "2026-12-15", 649, sub);
    await monthly(null, 7, [2200, 2200, 2200, 2200], { mode: "nach" });
    const list = await find();
    expect(list.map((e) => [e.name, e.amountPaise])).toEqual([["Autopay with no name", 220000], ["NETFLIX UPI", 64900]]);
  });
  it("19: yearly after two payments, and half yearly", async () => {
    await pay("STAR HEALTH", "2025-11-02", 18000, label("spending.insurance"));
    await pay("STAR HEALTH", "2026-11-02", 19500, label("spending.insurance"));
    for (const day of ["2025-12-10", "2026-06-10", "2026-12-10"]) await pay("CITY CORPORATION", day, 4200, label("spending.tax"));
    await pay("CROMA", "2025-11-02", 18000, label("spending.shopping"));
    await pay("CROMA", "2026-11-02", 18000, label("spending.shopping"));
    expect((await find()).map((e) => [e.name, e.interval, e.dueOn, e.monthlyPaise])).toEqual([["CITY CORPORATION", "halfyearly", "2027-06-10", 70000], ["STAR HEALTH", "yearly", "2027-11-02", 156250]]);
  });
  it("20: the tracker gives loan EMIs and premium dates until payments are found", async () => {
    const loan = await env.engine.upsert("loans", { lender: "HDFC Home loan", principal_paise: 100_000_000, emi_paise: 2_500_000 });
    await env.engine.upsert("other_assets", { kind: "insurance", name: "LIC Jeevan policy", value_paise: 0, premium_due_on: "2026-12-24" });
    let list = await find();
    expect(list.map((e) => [e.name, e.source, e.amountPaise, e.dueOn])).toEqual([["LIC Jeevan policy", "tracker", 0, "2026-12-24"], ["HDFC Home loan", "tracker", 2_500_000, null]]);
    expect(await raiseDueAlerts(env, now)).toBe(1);
    const alert = env.db.all<{ payload: string }>("SELECT payload FROM alerts WHERE kind = 'due_soon'")[0]!;
    expect(textFor(env.db, "due_soon", JSON.parse(alert.payload) as Record<string, unknown>).body).toBe("LIC Jeevan policy is due on 24 Dec 2026.");
    await monthly("HDFC LTD HOME EMI", 5, [25000, 25000, 25000, 25000], label("emi.home_loan"));
    list = await find();
    expect(list.filter((e) => e.purpose === "loans").map((e) => e.source)).toEqual(["payments"]);
    expect(env.engine.get("recurring_series", `loan-emi:${loan}`)?.["deleted"]).toBe(1);
  });
  it("20: the monthly card bill is listed, but not in fixed costs", async () => {
    await env.engine.upsert("accounts", { kind: "card", institution: "ICICI Bank", last4: "9999", is_own: 1 });
    await monthly("CRED CLUB", 9, [12000, 31000, 18000, 22000]);
    await runPipeline(env, { show: () => undefined }, now);
    const v = recurringView(env.db, now);
    expect(v.entries.map((e) => [e.name, e.list, e.dueOn])).toEqual([["ICICI Bank xx9999 bill", "card", "2027-01-09"]]);
    expect(v.fixedCostsPaise).toBe(0);
  });
  it("21: habits are not fixed costs, and an entry goes when its payments change", async () => {
    for (const day of ["2026-11-25", "2026-12-02", "2026-12-09", "2026-12-16"]) await pay("SWIGGY", day, 400, label("spending.food_and_dining"));
    const ids = await monthly("RAMESH", 4, [8000, 8000, 8000, 8000], label("transfer_person.other_person"));
    expect((await find()).map((e) => e.name)).toEqual(["RAMESH"]);
    for (const id of ids) await setKind(env, id, "own");
    expect(await find()).toEqual([]);
    expect(env.db.all("SELECT 1 FROM transactions WHERE recurring_id IS NOT NULL")).toHaveLength(0);
  });
});

describe("what you can do (gap 22)", () => {
  it("adds an entry, and a payment that fits marks it paid", async () => {
    const id = await addRecurring(env, { name: "Society maintenance", kind: "bill", amountPaise: 350000, interval: "monthly", dueOn: "2026-12-22" });
    expect(await find()).toMatchObject([{ id, name: "Society maintenance", source: "you", daysUntil: 2, paidThisMonth: false }]);
    await pay("GREEN PARK SOCIETY", "2026-12-20", 3500);
    expect((await find())[0]).toMatchObject({ id, lastPaidOn: "2026-12-20", dueOn: "2027-01-22", paidThisMonth: true });
    expect(recurringDetail(env.db, id, now)!.payments).toHaveLength(1);
    await pay("GREEN PARK SOCIETY", "2027-01-20", 3500);
    await pay("GREEN PARK SOCIETY", "2027-02-20", 3500);
    now = Date.parse("2027-02-21T10:00:00+05:30");
    const later = await find();
    expect(later).toHaveLength(1);
    expect(later[0]).toMatchObject({ id, name: "Society maintenance", dueOn: "2027-03-22" });
    expect(recurringDetail(env.db, id, now)!.payments).toHaveLength(3);
    await removeRecurring(env, id);
    expect(recurringDetail(env.db, id, now)).toBeNull();
  });
  it("keeps your changes when the payments are looked at again", async () => {
    await monthly("BESCOM", 8, [800, 900, 850, 870], label("spending.bills_and_utilities"));
    const e = (await find())[0]!;
    await editRecurring(env, e.id, { name: "Electricity", kind: "bill", amountPaise: 100000, interval: "monthly", dueOn: "2027-01-10" });
    expect((await find())[0]).toMatchObject({ id: e.id, name: "Electricity", amountPaise: 100000, dueOn: "2027-01-10" });
  });
  it("stops and follows again", async () => {
    await monthly("NEWS PASS", 8, [400, 400, 400, 400], label("spending.subscriptions"));
    const e = (await find())[0]!;
    await setRecurringStopped(env, e.id, true);
    expect(await find()).toEqual([]);
    const v = recurringView(env.db, now);
    expect([v.fixedCostsPaise, v.stopped.length, v.empty]).toEqual([0, 1, false]);
    await setRecurringStopped(env, e.id, false);
    expect(await find()).toHaveLength(1);
  });
  it("marks a payment the app cannot see as paid, late or early", async () => {
    await monthly("MR SHARMA", 5, [15000, 15000, 15000], label("transfer_person.rent_to_landlord"));
    const e = (await find())[0]!;
    expect(e).toMatchObject({ dueOn: "2026-12-05", daysUntil: -15 });
    const v = recurringView(env.db, now);
    expect([v.overdue.length, v.overduePaise, v.weekPaise]).toEqual([1, 1500000, 0]);
    await markRecurringPaid(env, e.id, "2026-12-20");
    expect((await find())[0]).toMatchObject({ dueOn: "2027-01-05", lastPaidOn: "2026-12-20", paidThisMonth: true });
  });
  it("shows salary, and no month before the first payment in the calendar", async () => {
    await monthly("ACME PAYROLL", 1, [90000, 90000, 90000, 90000], { direction: "credit", ...label("income.salary") });
    await monthly("JIO", 31, [299, 299, 299], label("spending.bills_and_utilities"), "2026-08");
    const v = await find();
    expect(v.find((e) => e.list === "income")).toMatchObject({ amountPaise: 9000000, dueOn: "2027-01-01" });
    expect(dueCalendar(env.db, "2026-07").count).toBe(0);
    expect(dueCalendar(env.db, "2027-02").weeks.flat().filter((c) => c?.items.length).map((c) => c!.dayOfMonth)).toEqual([28]);
  });
  it("keeps the due date you typed until a later payment moves it on", async () => {
    for (const day of ["2026-06-05", "2026-09-05", "2026-12-05"]) await pay("CITY CLUB", day, 3000, label("spending.bills_and_utilities"));
    const e = (await find())[0]!;
    expect(e.dueOn).toBe("2027-03-05");
    await editRecurring(env, e.id, { name: e.name, kind: "bill", amountPaise: 300000, interval: "quarterly", dueOn: "2027-04-05" });
    expect((await find())[0]!.dueOn).toBe("2027-04-05");
    await pay("CITY CLUB", "2027-03-07", 3000, label("spending.bills_and_utilities"));
    now = Date.parse("2027-03-08T10:00:00+05:30");
    expect((await find())[0]!.dueOn).toBe("2027-07-05");
  });
  it("a late payment does not skip the next month", async () => {
    await addRecurring(env, { name: "Society maintenance", kind: "bill", amountPaise: 350000, interval: "monthly", dueOn: "2026-12-01" });
    await pay("GREEN PARK SOCIETY", "2026-12-20", 3500);
    expect((await find())[0]).toMatchObject({ lastPaidOn: "2026-12-20", dueOn: "2027-01-01" });
  });
  it("another product of the same bank does not hide a premium date", async () => {
    await env.engine.upsert("other_assets", { kind: "insurance", name: "HDFC Life Sanchay", value_paise: 0, premium_due_on: "2027-01-10" });
    await monthly("HDFC MUTUAL FUND", 5, [2000, 2000, 2000, 2000], label("investment.mutual_funds"));
    await pay("HDFC BILLPAY", "2027-01-09", 900, label("spending.bills_and_utilities"));
    expect((await find()).find((e) => e.source === "tracker")).toMatchObject({ name: "HDFC Life Sanchay", dueOn: "2027-01-10" });
  });
  it("refuses a bad entry", async () => {
    const good = { name: "Rent", kind: "person", amountPaise: 100, interval: "monthly", dueOn: "2026-12-22" } as const;
    await expect(addRecurring(env, { ...good, name: " " })).rejects.toThrow(/name/);
    await expect(addRecurring(env, { ...good, amountPaise: -1 })).rejects.toThrow(/above zero/);
    await expect(addRecurring(env, { ...good, dueOn: "2026-02-31" })).rejects.toThrow(/day/);
    await expect(addRecurring(env, { ...good, name: "Loan 12345678901" })).rejects.toThrow(/account number/);
  });
});

it("writes nothing when nothing changed", async () => {
  await monthly("BESCOM", 8, [800, 2400, 1100, 2900], label("spending.bills_and_utilities"));
  await env.engine.upsert("loans", { lender: "Car loan", principal_paise: 1, emi_paise: 900000 });
  await env.engine.upsert("other_assets", { kind: "insurance", name: "Term plan", value_paise: 0, premium_due_on: "2026-12-01" });
  await addRecurring(env, { name: "Maid", kind: "person", amountPaise: null, interval: "monthly", dueOn: "2026-12-01" });
  await find();
  const before = env.engine.pendingCount();
  await find();
  expect(env.engine.pendingCount()).toBe(before);
});
