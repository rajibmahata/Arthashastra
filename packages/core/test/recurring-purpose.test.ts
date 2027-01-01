import { beforeEach, describe, expect, it } from "vitest";
import { addMonths, addRecurring, canBeDaily, categoryId, detectRecurring, editRecurring, ensureCategories, setKind, setPurpose, setShopStopped, setSide, type LabelEnv, type ProcessApi } from "../src/agents/index";
import { searchHasher } from "../src/crypto/index";
import { recurringView, type RecurringSection, type RecurringView } from "../src/views/index";
import { FakeServer, device, newKey } from "./helpers";

// CR-094: what a repeating payment is for, regular shops, and the two sections of Recurring.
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
const view = async (): Promise<RecurringView> => {
  await detectRecurring(env, now);
  return recurringView(env.db, now);
};
/** Purpose, name and month of everything in a section. */
const lines = (s: RecurringSection) => s.groups.flatMap((g) => [...g.entries, ...g.shops].map((e) => [g.id, e.name, e.monthlyPaise / 100]));
const categories = (who: string): string[] =>
  env.db.all<{ c: string }>("SELECT DISTINCT t.category_id AS c FROM transactions t JOIN counterparties p ON p.id = t.counterparty_id WHERE p.normalized = ? ORDER BY 1", [who]).map((r) => r.c);
const SUNDAYS = ["2026-09-06", "2026-09-13", "2026-09-20", "2026-09-27", "2026-10-04", "2026-10-11", "2026-10-18", "2026-10-25", "2026-11-01", "2026-11-08", "2026-11-15", "2026-11-22", "2026-11-29", "2026-12-06", "2026-12-13", "2026-12-20"];

beforeEach(async () => {
  now = Date.parse("2026-12-20T10:00:00+05:30");
  const dk = await newKey();
  const d = await device(new FakeServer(), dk, "dev-a", () => now);
  env = { db: d.db, engine: d.engine, api, hash: await searchHasher(dk), now: () => now };
  await ensureCategories(env);
  bank = await d.engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "1111", is_own: 1 });
});

describe("two sections by purpose", () => {
  it("never mixes what is spent with what is invested", async () => {
    await monthly("MR SHARMA", 3, [15000, 15000, 15000, 15000], label("transfer_person.rent_to_landlord"));
    await monthly("CITY BANK LOAN", 5, [9000, 9000, 9000, 9000], label("emi.car_loan"));
    await monthly("ABC MUTUAL FUND", 7, [2000, 2000, 2000, 2000], label("investment.mutual_funds"));
    await monthly("POST OFFICE", 9, [1000, 1000, 1000, 1000], label("investment.ppf"));
    const v = await view();
    expect(lines(v.expenses)).toEqual([["home", "MR SHARMA", 15000], ["loans", "CITY BANK LOAN", 9000]]);
    expect(lines(v.investments)).toEqual([["investment.mutual_funds", "ABC MUTUAL FUND", 2000], ["investment.ppf", "POST OFFICE", 1000]]);
    expect([v.expenses.monthlyPaise, v.investments.monthlyPaise, v.fixedCostsPaise]).toEqual([2_400_000, 300_000, 2_400_000]);
  });
  it("a payment without a label is in neither total until you choose", async () => {
    await monthly("XYZ CLEARING", 7, [2200, 2200, 2200, 2200], { mode: "nach" });
    const v = await view();
    expect(v.entries.map((e) => [e.name, e.list, e.purpose])).toEqual([["XYZ CLEARING", "unsorted", null]]);
    expect([v.expenses.monthlyPaise, v.investments.monthlyPaise, v.fixedCostsPaise]).toEqual([0, 0, 0]);
    await setSide(env, v.entries[0]!.id, "investment", now);
    expect(lines((await view()).investments)).toEqual([["investment.other_investment", "XYZ CLEARING", 2200]]);
    expect(categories("XYZ CLEARING")).toEqual(["cat:investment.other_investment"]);
  });
  it("an autopay with no name becomes a mutual fund, and the one of another amount is left alone", async () => {
    await monthly("NACH DEBIT", 7, [2200, 2200, 2200, 2200], { mode: "nach" });
    await monthly("NACH DEBIT", 15, [7000, 7000, 7000, 7000], { mode: "nach" });
    const one = (await view()).entries.find((e) => e.amountPaise === 220_000)!;
    expect(canBeDaily(env.db, one.id)).toBe(false);
    await setSide(env, one.id, "investment", now);
    const v = await view();
    expect(lines(v.investments)).toEqual([["investment.mutual_funds", "NACH DEBIT", 2200]]);
    expect(v.entries.filter((e) => e.list === "unsorted").map((e) => e.amountPaise)).toEqual([700_000]);
  });
  it("one tap on Expense", async () => {
    await monthly("XYZ CLEARING", 7, [2200, 2200, 2200, 2200], { mode: "nach" });
    await setSide(env, (await view()).entries[0]!.id, "expense", now);
    expect(lines((await view()).expenses)).toEqual([["other", "XYZ CLEARING", 2200]]);
  });
  it("entries you added and premiums from the tracker have a purpose too", async () => {
    await addRecurring(env, { name: "Piano class", kind: "bill", purpose: "school", amountPaise: 150_000, interval: "monthly", dueOn: "2026-12-28" });
    await addRecurring(env, { name: "Gold plan", kind: "bill", purpose: "investment.gold", amountPaise: 100_000, interval: "monthly", dueOn: "2026-12-28" });
    await env.engine.upsert("other_assets", { kind: "insurance", name: "Term plan", value_paise: 0, premium_due_on: "2027-01-04" });
    const v = await view();
    expect(lines(v.expenses)).toEqual([["insurance", "Term plan", 0], ["school", "Piano class", 1500]]);
    expect(lines(v.investments)).toEqual([["investment.gold", "Gold plan", 1000]]);
    const plan = v.entries.find((e) => e.name === "Term plan")!;
    await expect(setPurpose(env, plan.id, "daily", now)).rejects.toThrow(/shop/);
    await setPurpose(env, plan.id, "health", now);
    expect(lines((await view()).expenses)).toContainEqual(["health", "Term plan", 0]);
  });
});

describe("regular shops", () => {
  const weekly = async (who: string, over: Over): Promise<void> => {
    for (const d of SUNDAYS) await pay(who, d, 300, over);
  };
  it("a shop paid in each of the last 3 months is a daily need with a usual month", async () => {
    await weekly("CHICKEN SHOP", label("spending.groceries"));
    await monthly("MILK", 2, [1800, 1750, 1900, 1820], label("spending.groceries"));
    await monthly("CAFE ONCE", 4, [0, 500, 0, 700], label("spending.food_and_dining"));
    await monthly("URBAN WEAR", 4, [900, 400, 2200, 700], label("spending.shopping"));
    const v = await view();
    expect(lines(v.expenses)).toEqual([["daily", "MILK", 1820], ["daily", "CHICKEN SHOP", 1300]]);
    const shop = v.expenses.groups[0]!.shops[1]!;
    expect(shop).toMatchObject({ visits: 4, thisMonth: { month: "2026-12", paise: 90_000, visits: 3 } });
    expect(shop.months.map((m) => [m.month, m.paise, m.visits])).toEqual([["2026-11", 150_000, 5], ["2026-10", 120_000, 4], ["2026-09", 120_000, 4]]);
    // an average is not a fixed cost, and it is never due
    expect([v.fixedCostsPaise, v.upcoming.length, v.overdue.length, v.empty]).toEqual([0, 0, 0, false]);
  });
  it("a shop the bank shows as a person moves to daily needs, with its payments", async () => {
    await weekly("RAHIM", label("transfer_person.other_person"));
    const before = await view();
    expect(lines(before.expenses)).toEqual([["family", "RAHIM", 1300]]);
    const id = await setPurpose(env, before.entries[0]!.id, "daily", now);
    const v = await view();
    expect(lines(v.expenses)).toEqual([["daily", "RAHIM", 1300]]);
    expect([v.entries.length, v.expenses.groups[0]!.shops[0]!.id]).toEqual([0, id]);
    expect(categories("RAHIM")).toEqual(["cat:spending.groceries"]);
  });
  it("stays after you choose it, also when a month is missing", async () => {
    await monthly("CORNER STORE", 12, [500, 500, 500], {}, "2026-10");
    await setPurpose(env, (await view()).entries[0]!.id, "daily", now);
    expect(lines((await view()).expenses)).toEqual([["daily", "CORNER STORE", 500]]);
  });
  it("is never counted twice when it becomes a commitment, and can go back", async () => {
    await monthly("MILK", 2, [1800, 1800, 1800, 1800], label("spending.groceries"));
    const shop = (await view()).expenses.groups[0]!.shops[0]!;
    const id = await setPurpose(env, shop.id, "bills", now);
    expect(id).not.toBe(shop.id);
    expect(lines((await view()).expenses)).toEqual([["bills", "MILK", 1800]]);
    expect(await setPurpose(env, id, "daily", now)).toBe(shop.id);
    expect(lines((await view()).expenses)).toEqual([["daily", "MILK", 1800]]);
  });
  it("can be stopped and followed again", async () => {
    await weekly("CHICKEN SHOP", label("spending.groceries"));
    const shop = (await view()).expenses.groups[0]!.shops[0]!;
    await setShopStopped(env, shop.id, true);
    let v = await view();
    expect([v.expenses.monthlyPaise, v.stoppedShops.map((s) => s.name)]).toEqual([0, ["CHICKEN SHOP"]]);
    await setShopStopped(env, shop.id, false);
    v = await view();
    expect([v.expenses.monthlyPaise, v.stoppedShops.length]).toEqual([130_000, 0]);
  });
});

describe("changing the purpose", () => {
  it("relabels the payments, and later ones follow", async () => {
    await monthly("CITY CLUB", 5, [3000, 3000, 3000, 3000], label("spending.bills_and_utilities"));
    const id = (await view()).entries[0]!.id;
    expect(await setPurpose(env, id, "investment.fd_and_rd", now)).toBe(id);
    expect(categories("CITY CLUB")).toEqual([categoryId("investment.fd_and_rd")]);
    const v = await view();
    expect([lines(v.expenses), lines(v.investments)]).toEqual([[], [["investment.fd_and_rd", "CITY CLUB", 3000]]]);
    await pay("CITY CLUB", "2027-01-05", 3000, label("investment.fd_and_rd"));
    now = Date.parse("2027-01-06T10:00:00+05:30");
    expect((await view()).entries).toMatchObject([{ id, purpose: "investment.fd_and_rd", lastPaidOn: "2027-01-05" }]);
  });
  it("a label you change in Activity moves the entry too", async () => {
    const ids = await monthly("CITY CLUB", 5, [3000, 3000, 3000, 3000], label("spending.bills_and_utilities"));
    await setPurpose(env, (await view()).entries[0]!.id, "school", now);
    for (const id of ids) await setKind(env, id, "investments");
    const v = await view();
    expect([v.expenses.monthlyPaise, v.investments.monthlyPaise]).toEqual([0, 300_000]);
  });
  it("two things paid to one payee do not change together", async () => {
    await monthly("ABC BANK", 5, [9000, 9000, 9000, 9000], label("emi.car_loan"));
    await monthly("ABC BANK", 10, [2000, 2000, 2000, 2000], label("emi.car_loan"));
    const small = (await view()).entries.find((e) => e.amountPaise === 200_000)!;
    await setPurpose(env, small.id, "investment.fd_and_rd", now);
    const v = await view();
    expect(lines(v.expenses)).toEqual([["loans", "ABC BANK", 9000]]);
    expect(lines(v.investments)).toEqual([["investment.fd_and_rd", "ABC BANK", 2000]]);
  });
  it("editing the name or amount keeps the purpose", async () => {
    const id = await addRecurring(env, { name: "Piano class", kind: "bill", purpose: "school", amountPaise: 150_000, interval: "monthly", dueOn: "2026-12-28" });
    await editRecurring(env, id, { name: "Music class", kind: "bill", amountPaise: 160_000, interval: "monthly", dueOn: "2026-12-28" });
    expect(lines((await view()).expenses)).toEqual([["school", "Music class", 1600]]);
  });
  it("refuses an unknown purpose, and writes nothing on the next run", async () => {
    await monthly("CITY CLUB", 5, [3000, 3000, 3000, 3000], label("spending.bills_and_utilities"));
    const id = (await view()).entries[0]!.id;
    await expect(setPurpose(env, id, "investment.nope", now)).rejects.toThrow(/Choose/);
    await setPurpose(env, id, "home", now);
    const before = env.engine.pendingCount();
    await view();
    expect(env.engine.pendingCount()).toBe(before);
  });
});
