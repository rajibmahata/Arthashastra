import { beforeEach, describe, expect, it } from "vitest";
import { addMonths, addRecurring, detectRecurring, ensureCategories, markRecurringPaid, setRecurringStopped, setShopStopped, type LabelEnv, type ProcessApi } from "../src/agents/index";
import { setMonthChoice } from "../src/agents/month-choice";
import { searchHasher } from "../src/crypto/index";
import { recurringMonth, recurringView, seedDemo, type MonthSection, type RecurringMonth } from "../src/views/index";
import { FakeServer, device, newKey } from "./helpers";

// CR-096: the recurring cost of one month: what was paid, and what is still to come.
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
const view = async (month?: string): Promise<RecurringMonth> => {
  await detectRecurring(env, now);
  return recurringMonth(env.db, now, month);
};
/** State, name, rupees paid, rupees still to come. */
const lines = (s: MonthSection) => s.lines.map((l) => [l.state, l.name, l.paidPaise / 100, l.toComePaise / 100]);

beforeEach(async () => {
  now = Date.parse("2026-12-20T10:00:00+05:30");
  const dk = await newKey();
  const d = await device(new FakeServer(), dk, "dev-a", () => now);
  env = { db: d.db, engine: d.engine, api, hash: await searchHasher(dk), now: () => now };
  await ensureCategories(env);
  bank = await d.engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "1111", is_own: 1 });
});

const RENT = label("transfer_person.rent_to_landlord");
const LOAN = label("emi.home_loan");
const SIP = label("investment.mutual_funds");
const FOOD = label("spending.groceries");

describe("this month", () => {
  it("splits what is paid from what is still to come, the late ones first", async () => {
    await monthly("LANDLORD", 3, [10000, 10000, 10000, 10000], RENT);
    await monthly("CITY LOAN", 25, [5000, 5000, 5000], LOAN);
    await monthly("FAST NET", 12, [1000, 1000, 1000], label("spending.bills_and_utilities"));
    await monthly("ABC FUND", 5, [2000, 2000, 2000, 2000], SIP);
    await monthly("XYZ FUND", 28, [500, 500, 500], SIP);
    const m = await view();
    expect(lines(m.expenses)).toEqual([["late", "FAST NET", 0, 1000], ["due", "CITY LOAN", 0, 5000], ["paid", "LANDLORD", 10000, 0]]);
    expect(lines(m.investments)).toEqual([["due", "XYZ FUND", 0, 500], ["paid", "ABC FUND", 2000, 0]]);
    expect([m.month, m.current, m.totalPaise, m.paidPaise, m.toComePaise]).toEqual(["2026-12", true, 1_850_000, 1_200_000, 650_000]);
    expect(m.expenses.lines[1]).toMatchObject({ purposeName: "Loans and EMIs", last: { day: "2026-11-25", paise: 500_000 }, dueOn: "2026-12-25", daysUntil: 5 });
    expect(m.expenses.lines[2]).toMatchObject({ last: { day: "2026-12-03", paise: 1_000_000 }, times: 1 });
  });
  it("a shop shows what was spent so far and what it may still cost; one you visit once a month is done", async () => {
    for (const mo of ["09", "10", "11"]) for (const d of ["06", "13", "20", "27"]) await pay("CHICKEN SHOP", `2026-${mo}-${d}`, 300, FOOD);
    await pay("CHICKEN SHOP", "2026-12-06", 320, FOOD);
    await monthly("MILK", 2, [1800, 1800, 1800, 1850], FOOD);
    const m = await view();
    expect(lines(m.expenses)).toEqual([["shop", "CHICKEN SHOP", 320, 880], ["paid", "MILK", 1850, 0]]);
    expect(m.expenses.lines[0]).toMatchObject({ usualPaise: 120_000, last: { day: "2026-12-06", paise: 32_000 } });
    for (const d of ["13", "14", "15"]) await pay("CHICKEN SHOP", `2026-12-${d}`, 400, FOOD);
    expect(lines((await view()).expenses)[0]).toEqual(["shop", "CHICKEN SHOP", 1520, 0]);
    await setShopStopped(env, m.expenses.lines[0]!.id, true);
    expect(lines((await view()).expenses)).toEqual([["paid", "MILK", 1850, 0]]);
  });
  it("a weekly payment is in both: the weeks paid and the weeks left", async () => {
    for (const d of ["2026-11-10", "2026-11-17", "2026-11-24", "2026-12-01", "2026-12-08", "2026-12-15"]) await pay("HOUSE HELP", d, 700, label("transfer_person.family"));
    const m = await view();
    expect(lines(m.expenses)).toEqual([["due", "HOUSE HELP", 0, 1400], ["paid", "HOUSE HELP", 2100, 0]]);
    expect(m.expenses.lines[1]!.times).toBe(3);
  });
  it("one missed last month is late and counted once", async () => {
    now = Date.parse("2026-12-05T10:00:00+05:30");
    await monthly("CITY LOAN", 28, [5000, 5000], LOAN, "2026-08");
    await pay("CITY LOAN", "2026-10-28", 5000, LOAN);
    const m = await view();
    expect(lines(m.expenses)).toEqual([["late", "CITY LOAN", 0, 5000]]);
    expect(m.expenses.lines[0]).toMatchObject({ dueOn: "2026-11-28", daysUntil: -7 });
  });
  it("a payment you moved to this month is the one of this month", async () => {
    const ids = await monthly("LANDLORD", 30, [10000, 10000, 10000], RENT);
    await setMonthChoice(env.engine, ids[2]!, "2026-11-30T18:30:00.000Z");
    const m = await view();
    expect(lines(m.expenses)).toEqual([["paid", "LANDLORD", 10000, 0]]);
    expect(m.expenses.lines[0]!.last).toEqual({ day: "2026-11-30", paise: 1_000_000 });
    expect((await view("2026-11")).totalPaise).toBe(0);
  });
  it("card bills, money coming in, payments without a label and stopped entries are in no total", async () => {
    await monthly("XYZ CLEARING", 7, [2200, 2200, 2200, 2200], { mode: "nach" });
    await monthly("EMPLOYER", 1, [50000, 50000, 50000, 50000], { ...label("income.salary"), direction: "credit" });
    await monthly("LANDLORD", 3, [10000, 10000, 10000, 10000], RENT);
    const v = await view();
    expect(v.totalPaise).toBe(1_000_000);
    await setRecurringStopped(env, v.expenses.lines[0]!.id, true);
    expect([(await view()).totalPaise, (await view("2026-11")).totalPaise]).toEqual([0, 0]);
  });
});

describe("a month before", () => {
  it("shows what was really paid and what changed", async () => {
    await monthly("LANDLORD", 3, [10000, 10000, 10500, 10500], RENT);
    await monthly("POWER", 22, [1700, 1800, 1650], label("spending.bills_and_utilities"));
    await monthly("ABC FUND", 5, [0, 2000, 2000, 2000], SIP);
    const m = await view("2026-11");
    expect(lines(m.expenses)).toEqual([["paid", "LANDLORD", 10500, 0], ["paid", "POWER", 1650, 0]]);
    expect(m.expenses.lines.map((l) => l.changePaise)).toEqual([50_000, -15_000]);
    expect([m.current, m.totalPaise, m.toComePaise, m.beforePaise]).toEqual([false, 1_415_000, 0, 1_380_000]);
    const first = await view("2026-09");
    expect([first.beforePaise, first.expenses.lines[0]!.changePaise, first.firstMonth]).toEqual([null, null, "2026-09"]);
    expect(first.history.map((h) => [h.month, h.expensesPaise / 100, h.investmentsPaise / 100])).toEqual([["2026-09", 11700, 0], ["2026-10", 11800, 2000], ["2026-11", 12150, 2000], ["2026-12", 12200, 2000]]);
  });
  it("a yearly cost counts in full in its own month, and nowhere else", async () => {
    await pay("TERM COVER", "2024-11-14", 12000, label("spending.insurance"));
    await pay("TERM COVER", "2025-11-14", 12000, label("spending.insurance"));
    await pay("TERM COVER", "2026-11-14", 12000, label("spending.insurance"));
    expect((await view("2026-11")).totalPaise).toBe(1_200_000);
    expect((await view("2026-10")).totalPaise).toBe(0);
    expect((await view()).totalPaise).toBe(0);
  });
  it("one that ended still counts in the months it was paid", async () => {
    await monthly("OLD GYM", 7, [900, 900, 900, 900], label("spending.subscriptions"), "2026-05");
    expect((await view("2026-08")).totalPaise).toBe(90_000);
    expect((await view()).totalPaise).toBe(0);
  });
  it("keeps every month you said was paid, and not twice when the payment is read after all", async () => {
    now = Date.parse("2026-11-05T10:00:00+05:30");
    const id = await addRecurring(env, { name: "Piano class", kind: "bill", purpose: "school", amountPaise: 150_000, interval: "monthly", dueOn: "2026-11-05" });
    await markRecurringPaid(env, id, "2026-11-05");
    expect(lines((await view()).expenses)).toEqual([["paid", "Piano class", 1500, 0]]);
    now = Date.parse("2026-12-06T10:00:00+05:30");
    await markRecurringPaid(env, id, "2026-12-06");
    expect([(await view("2026-11")).paidPaise, (await view()).paidPaise]).toEqual([150_000, 150_000]);
    await pay("PIANO CLASS", "2026-12-06", 1500, { ...label("spending.education"), recurring_id: id });
    expect(recurringMonth(env.db, now).paidPaise).toBe(150_000);
  });
  it("a month that has not come yet is this month, and nothing at all is empty", async () => {
    const m = await view("2027-03");
    expect([m.month, m.totalPaise, m.beforePaise, m.firstMonth]).toEqual(["2026-12", 0, null, "2026-12"]);
  });
});

it("the same month in the demo data adds up, and agrees with what is due", async () => {
  await seedDemo(env, { now });
  const m = recurringMonth(env.db, now);
  for (const s of [m.expenses, m.investments]) {
    expect(s.paidPaise + s.toComePaise).toBe(s.totalPaise);
    expect(s.lines.reduce((a, l) => a + l.paidPaise + l.toComePaise, 0)).toBe(s.totalPaise);
  }
  const due = recurringView(env.db, now).upcoming.filter((d) => d.kind !== "card" && d.dueOn <= "2026-12-31").map((d) => d.id).sort();
  expect([...m.expenses.lines, ...m.investments.lines].filter((l) => l.state === "due").map((l) => l.id).sort()).toEqual(due);
  expect(due.length).toBeGreaterThan(0);
});
