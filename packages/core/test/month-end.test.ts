import { beforeEach, describe, expect, it } from "vitest";
import { answerMonthEnd, countInNextMonth, countInOwnMonth, monthEndQuestion } from "../src/agents/month";
import { putBack, remember, setKind } from "../src/agents/kind";
import { markDuplicate } from "../src/agents/duplicates";
import { ensureCategories } from "../src/agents/label";
import { accountBalance } from "../src/agents/balances";
import { needsAndWants } from "../src/agents/savings";
import { answer } from "../src/chat/index";
import { monthlyReport } from "../src/insights/index";
import { totalBehind } from "../src/views/behind";
import { isMonthEnd } from "../src/views/month-end";
import { activityList, homeView, latestMonth, transactionDetail } from "../src/views/index";
import { categoryDetail, categorySpend, dailySpend, dayDetail } from "../src/views/spend";
import { FakeServer, device, newKey } from "./helpers";

const DEC = "2026-12";
const JAN = "2027-01";
const NOW = Date.parse("2026-12-31T21:00:00+05:30");
type Env = Awaited<ReturnType<typeof device>>;
let env: Env;
let server: FakeServer;
let key: Awaited<ReturnType<typeof newKey>>;
let bank: string;
let n = 0;

const pay = (when: string, paise: number, category: string, over: Record<string, unknown> = {}): Promise<string> => {
  n += 1;
  return env.engine.upsert("transactions", {
    account_id: bank, occurred_at: `${when}:00+05:30`, amount_paise: paise, direction: category.startsWith("income") ? "credit" : "debit", mode: "upi", status: "auto", source: "sms", source_hash: `m${n}`,
    category_id: `cat:${category}`, flow_type: category.split(".")[0]!, label_source: "rule", rule_id: "x", confidence: 1, ...over,
  } as never);
};
const spent = (m: string): number => homeView(env.db, m, NOW).spentPaise;
const income = (m: string): number => homeView(env.db, m, NOW).incomePaise;

beforeEach(async () => {
  server = new FakeServer();
  key = await newKey();
  env = await device(server, key, "dev-a", () => NOW);
  await ensureCategories(env as never);
  bank = await env.engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "1234" });
});

describe("the last two days of a month", () => {
  it("follows the length of the month", () => {
    expect(["2026-12-30", "2026-12-31", "2026-11-29", "2026-11-30", "2027-02-27", "2028-02-28"].map(isMonthEnd)).toEqual([true, true, true, true, true, true]);
    expect(["2026-12-29", "2026-11-28", "2027-02-26", "2028-02-27", "2026-12-01"].map(isMonthEnd)).toEqual([false, false, false, false, false]);
  });
});

describe("a payment moved to the next month", () => {
  it("leaves every total of its month and enters every total of the next", async () => {
    const cafe = await pay("2026-12-31T20:40", 54000, "spending.food_and_dining");
    const shop = await pay("2026-12-31T10:12", 1800000, "spending.shopping");
    const salary = await pay("2026-12-31T18:05", 8500000, "income.salary");
    await countInNextMonth(env, [shop, salary]);

    expect([spent(DEC), income(DEC), spent(JAN), income(JAN)]).toEqual([54000, 0, 1800000, 8500000]);
    for (const m of [DEC, JAN]) {
      const h = homeView(env.db, m, NOW);
      expect(totalBehind(env.db, { of: "spent", month: m }).totalPaise).toBe(h.spentPaise);
      expect(totalBehind(env.db, { of: "income", month: m }).totalPaise).toBe(h.incomePaise);
      expect(totalBehind(env.db, { of: "left", month: m }).totalPaise).toBe(h.leftPaise);
      expect(dailySpend(env.db, m, NOW).totalPaise).toBe(h.spentPaise);
      expect(categorySpend(env.db, m).reduce((a, c) => a + c.paise, 0)).toBe(h.spentPaise);
      expect(needsAndWants(env.db, m).leftPaise).toBe(h.leftPaise);
      expect(monthlyReport(env.db, m, NOW).home.spentPaise).toBe(h.spentPaise);
    }
    expect(answer(env.db, "How much did I spend in January 2027?", NOW).text).toContain("18,000");
    // On the graph it stands on the 1st, and that bar opens it. It still says its real day.
    expect(dailySpend(env.db, JAN, NOW).days[0]).toMatchObject({ day: "2027-01-01", paise: 1800000 });
    expect(dayDetail(env.db, "2027-01-01").totalPaise).toBe(1800000);
    expect(totalBehind(env.db, { of: "spent", month: JAN, day: "2027-01-01" }).items[0]).toMatchObject({ id: shop, day: "2026-12-31" });
    expect(categoryDetail(env.db, JAN, "spending.shopping").items[0]!.day).toBe("2026-12-31");
    expect(latestMonth(env.db)).toBe(JAN);

    // The log of December keeps all three, the log of January starts with the moved ones.
    await pay("2027-01-02T09:00", 100, "spending.groceries");
    expect(activityList(env.db, { month: DEC }).map((t) => [t.id, t.countsIn])).toEqual([[cafe, null], [salary, JAN], [shop, JAN]]);
    expect(activityList(env.db, { month: JAN }).map((t) => t.countsIn)).toEqual([JAN, JAN, null]);
    expect(activityList(env.db, { month: JAN, filter: "income" }).map((t) => t.id)).toEqual([salary]);

    await countInOwnMonth(env, [shop, salary]);
    expect([spent(DEC), income(DEC), spent(JAN)]).toEqual([1854000, 8500000, 100]);
    await countInNextMonth(env, [shop]); // and there again
    expect(spent(JAN)).toBe(1800100);
  });

  it("keeps its bank date and the balance of the account", async () => {
    const id = await pay("2026-12-31T10:12", 1800000, "spending.shopping", { balance_after_paise: 500000 });
    const before = [accountBalance(env.db, bank), env.engine.get("transactions", id)];
    await countInNextMonth(env, [id]);
    expect([accountBalance(env.db, bank), env.engine.get("transactions", id)]).toEqual(before);
    expect(transactionDetail(env.db, id)).toMatchObject({ day: "2026-12-31", countsIn: JAN, canMove: true });
  });

  it("works at the edge of the day in India, and into February", async () => {
    const late = await pay("2026-12-31T23:59", 100, "spending.shopping");
    const jan = await pay("2027-01-31T00:01", 200, "spending.shopping");
    await countInNextMonth(env, [late, jan]);
    expect([spent(DEC), spent(JAN), spent("2027-02")]).toEqual([0, 100, 200]);
  });

  it("is refused for another day, a move between own accounts and a duplicate", async () => {
    const early = await pay("2026-12-29T10:00", 100, "spending.shopping");
    const own = await pay("2026-12-31T10:00", 200, "own_move.self_transfer");
    const a = await pay("2026-12-31T10:00", 300, "spending.shopping");
    const b = await pay("2026-12-31T10:03", 300, "spending.shopping");
    await markDuplicate(env, b, a);
    for (const id of [early, own, b, "nothing"]) await expect(countInNextMonth(env, [a, id])).rejects.toThrow("last two days");
    expect(spent(JAN)).toBe(0); // all or nothing
  });

  it("counts on its own day while it is a move between own accounts, as in Accounts", async () => {
    const id = await pay("2026-12-31T10:00", 200, "spending.shopping");
    await countInNextMonth(env, [id]);
    await setKind(env, id, "own");
    expect(transactionDetail(env.db, id)).toMatchObject({ countsIn: null, canMove: false });
    expect([homeView(env.db, DEC, NOW).movedPaise, homeView(env.db, JAN, NOW).movedPaise]).toEqual([200, 0]);
    await setKind(env, id, "expenses");
    expect([spent(DEC), spent(JAN)]).toEqual([0, 200]);
  });

  it("does not offer the fee of a move, which belongs to its move", async () => {
    const fee = await pay("2026-12-31T10:00", 500, "spending.fees_and_charges", { source: "move_fee" });
    await expect(countInNextMonth(env, [fee])).rejects.toThrow("last two days");
    expect(monthEndQuestion(env.db, NOW)).toBeNull();
  });

  it("keeps the chosen month when that record is marked as the duplicate, and undo takes it back", async () => {
    const a = await pay("2026-12-31T10:00", 300, "spending.shopping");
    const b = await pay("2026-12-31T10:03", 300, "spending.shopping");
    await countInNextMonth(env, [b]);
    const before = remember(env, b);
    await markDuplicate(env, b, a);
    expect([spent(DEC), spent(JAN)]).toEqual([0, 300]);
    await putBack(env, before);
    expect([spent(DEC), spent(JAN)]).toEqual([300, 300]);
    expect(transactionDetail(env.db, a)!.countsIn).toBeNull();
  });

  it("reaches your other device, and so does moving it back", async () => {
    const id = await pay("2026-12-31T10:00", 200, "spending.shopping");
    await countInNextMonth(env, [id]);
    const other = await device(server, key, "dev-b", () => NOW + 1000);
    await env.engine.sync();
    await other.engine.sync();
    expect(homeView(other.db, JAN, NOW).spentPaise).toBe(200);
    await countInOwnMonth(other, [id]);
    await other.engine.sync();
    await env.engine.sync();
    expect([spent(DEC), spent(JAN)]).toEqual([200, 0]);
  });
});

describe("the question at the month end", () => {
  const at = (day: string): number => Date.parse(`${day}T12:00:00+05:30`);
  it("lists the payments of the last two days, from the 30th to the 7th", async () => {
    const a = await pay("2026-12-30T10:00", 100, "spending.shopping");
    const b = await pay("2026-12-31T10:00", 200, "income.salary");
    await pay("2026-12-29T10:00", 300, "spending.shopping");
    await pay("2026-12-31T11:00", 400, "own_move.self_transfer");
    expect(monthEndQuestion(env.db, at("2026-12-29"))).toBeNull();
    expect(monthEndQuestion(env.db, at("2026-12-31"))).toMatchObject({ month: DEC, next: JAN, items: [{ id: b }, { id: a }] });
    expect(monthEndQuestion(env.db, at("2027-01-07"))!.items).toHaveLength(2);
    expect(monthEndQuestion(env.db, at("2027-01-08"))).toBeNull();
  });
  it("moves only what is ticked and does not ask again, except about new payments", async () => {
    const a = await pay("2026-12-30T10:00", 100, "spending.shopping");
    const b = await pay("2026-12-30T11:00", 200, "spending.shopping");
    await answerMonthEnd(env, monthEndQuestion(env.db, at("2026-12-30"))!, [b]);
    expect([spent(DEC), spent(JAN)]).toEqual([100, 200]);
    expect(monthEndQuestion(env.db, at("2026-12-30"))).toBeNull();
    const c = await pay("2026-12-31T09:00", 300, "spending.shopping");
    const q = monthEndQuestion(env.db, at("2026-12-31"))!;
    expect(q.items.map((t) => t.id)).toEqual([c]);
    await answerMonthEnd(env, q, []);
    expect(monthEndQuestion(env.db, at("2027-01-02"))).toBeNull();
    expect(spent(DEC)).toBe(400);
    await countInNextMonth(env, [a]); // still possible by hand
    expect(spent(JAN)).toBe(300);
  });
});

describe("Ask", () => {
  it("explains how to move a payment, and still answers about money", () => {
    for (const q of ["How do I move a payment to next month?", "How can I count this expense in next month", "Can I mark an expense as next month"]) expect(answer(env.db, q, NOW).text).toContain("Count it in");
    expect(answer(env.db, "How much did I spend this month?", NOW).intent).toBe("spend");
    expect(answer(env.db, "Can I put 5000 in savings this month?", NOW).intent).toBe("left");
  });
});
