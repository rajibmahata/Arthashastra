import { beforeEach, describe, expect, it } from "vitest";
import { addDays, addRecurring, answerDueDay, answerRepeat, billNotices, billQuestions, captureSms, detectRecurring, dismissAlert, markRecurringPaid, notifyDue, openAlerts, planAhead, raiseDueAlerts, recurringName, setRecurringStopped, snoozeAlert, undoPaid, type Notification, type PlannedNotification } from "../src/agents/index";
import { phoneReadsSms, readBill } from "../src/sms/index";
import { alertList, monthBills, popupAlerts, recurringDetail } from "../src/views/index";
import { FakeServer, device, newKey } from "./helpers";

const at = (day: string, time = "10:00:00"): number => Date.parse(`${day}T${time}+05:30`);
type Env = Awaited<ReturnType<typeof device>>;
let env: Env;
let now = 0;
let account = "";
let n = 0;
const BILLS = "cat:spending.bills_and_utilities";

async function pay(name: string, day: string, rupees: number, category = BILLS, flow = "spending"): Promise<string> {
  const normalized = name.toUpperCase();
  const have = env.db.all<{ id: string }>("SELECT id FROM counterparties WHERE normalized = ?", [normalized])[0];
  const payee = have?.id ?? (await env.engine.upsert("counterparties", { kind: "merchant", name, normalized }));
  return env.engine.upsert("transactions", {
    account_id: account, counterparty_id: payee, occurred_at: `${day}T10:00:00+05:30`, amount_paise: rupees * 100, direction: "debit", mode: "upi",
    status: "auto", source: "sms", source_hash: `b${n++}`, flow_type: flow, category_id: category, label_source: "user", rule_id: "user.manual",
  });
}
const noServer = phoneReadsSms({} as never);
const sms = (body: string, day: string, sender = "VM-HDFCBK") => captureSms({ db: env.db, engine: env.engine, api: noServer }, [{ sender, body, receivedAt: new Date(at(day)).toISOString() }]);
const shown: string[] = [];
const notifier = { show: (x: Notification) => void shown.push(x.title) };
/** One day of the app: find, raise, show. */
async function live(day: string, time = "10:00:00"): Promise<void> {
  now = at(day, time);
  await detectRecurring(env, now);
  await raiseDueAlerts(env, now);
  await notifyDue(env, notifier, now);
}
const power = async (): Promise<void> => {
  for (const m of ["09", "10", "11"]) await pay("City Power", `2026-${m}-20`, 1000);
};
const CARD = "Your HDFC Bank Credit Card XX4321 statement is ready. Total due Rs 12,480.50, Min due Rs 620, due date 28-12-26.";

beforeEach(async () => {
  shown.length = 0;
  now = at("2026-12-10");
  env = await device(new FakeServer(), await newKey(), "dev-a", () => now);
  account = await env.engine.upsert("accounts", { kind: "bank", institution: "Demo Bank", last4: "1234" });
});

describe("reading a bill in a bank message (CR-099)", () => {
  const read = (b: string) => readBill(b, "2026-12-10T10:00:00+05:30");
  it("finds the total, the least to pay, the card and the date", () => {
    expect(read(CARD)).toEqual({ kind: "card", last4: "4321", totalPaise: 1248050, minPaise: 62000, dueOn: "2026-12-28" });
    expect(read("Your credit card XX7788 statement: total due Rs 12,000, due date 18-12-26")).toMatchObject({ last4: "7788", totalPaise: 1200000, minPaise: null, dueOn: "2026-12-18" });
    expect(read("Statement dated 08-12-2026 for Card ending 4321. Min Amt Due: INR 500. Total Amt Due: INR 9,000. Pay by 26-Dec-2026")).toMatchObject({ totalPaise: 900000, minPaise: 50000, dueOn: "2026-12-26" });
    expect(read("Your HDFC Bank Credit Card XX4321 bill of Rs.750 is due on 05-01-2027. Please ignore if already paid.")).toMatchObject({ totalPaise: 75000, dueOn: "2027-01-05" });
  });
  it("finds an EMI", () => {
    expect(read("Dear Customer, your EMI of Rs 8,500 is due on 05-01-27. Please keep sufficient balance in A/c XX8765.")).toEqual({ kind: "emi", last4: "8765", totalPaise: 850000, minPaise: null, dueOn: "2027-01-05" });
  });
  it("leaves out what is not a bill, has no date, or is long past", () => {
    for (const b of [
      "Rs 750 due on Card XX4321. If payment is already received please ignore",
      "Rs 649 will be debited from Card XX4321 on 20-12-26 for VIDEO via autopay mandate",
      "Rs 500 spent on Card XX4321 at SHOP on 09-12-26",
      "Your credit card XX7788 statement: total due Rs 12,000, due date 18-10-26",
      "Your credit card XX7788 statement: total due Rs 0, due date 18-12-26",
    ]) expect(read(b), b).toBeNull();
  });
});

describe("a bill the bank wrote about (CR-099)", () => {
  it("is followed from the first message, is no payment, and keeps no text", async () => {
    expect((await sms(CARD, "2026-12-10")).bills).toBe(1);
    expect((await sms(CARD, "2026-12-10")).bills).toBeUndefined();
    await live("2026-12-10");
    const b = monthBills(env.db, now);
    expect(b.bills).toMatchObject([{ name: "HDFC Bank card xx4321 bill", kind: "card", state: "due", paise: 1248050, dueOn: "2026-12-28", leastPaise: 62000 }]);
    expect(env.db.all("SELECT 1 FROM transactions")).toHaveLength(0);
    expect(JSON.stringify(env.db.all("SELECT value FROM settings"))).not.toContain("statement is ready");
  });
  it("is paid by a payment of at least the least to pay, and the next one is a month later", async () => {
    await sms(CARD, "2026-12-10");
    await live("2026-12-10");
    await pay("CREDIT CARD BILL 4321", "2026-12-15", 300, "cat:spending.credit_card_bill");
    await live("2026-12-15");
    expect(monthBills(env.db, now).bills[0]!.state).toBe("due");
    await pay("CREDIT CARD BILL 4321", "2026-12-16", 12180, "cat:spending.credit_card_bill");
    await live("2026-12-16");
    const [s] = env.db.all<{ next_due_on: string; last_seen_on: string }>("SELECT next_due_on, last_seen_on FROM recurring_series WHERE deleted = 0");
    expect(s).toEqual({ next_due_on: "2027-01-28", last_seen_on: "2026-12-16" });
    expect(monthBills(env.db, now)).toMatchObject({ paidCount: 1, totalCount: 1, leftPaise: 0 });
  });
  it("is not paid by a payment before the statement, or for another card", async () => {
    await pay("CREDIT CARD BILL 4321", "2026-12-05", 9000, "cat:spending.credit_card_bill");
    await sms(CARD, "2026-12-10");
    await pay("CREDIT CARD BILL 9999", "2026-12-12", 13000, "cat:spending.credit_card_bill");
    await live("2026-12-12");
    expect(monthBills(env.db, now).bills.find((b) => b.kind === "card" && b.dueOn === "2026-12-28")?.state).toBe("due");
  });
  it("stays one entry when the card is added later, and your Paid stays", async () => {
    await sms(CARD, "2026-12-10");
    await live("2026-12-10");
    const id = monthBills(env.db, now).bills[0]!.id;
    now = at("2026-12-11");
    await markRecurringPaid(env, id, "2026-12-11");
    await env.engine.upsert("accounts", { kind: "card", institution: "HDFC Bank", last4: "4321" });
    await live("2026-12-11");
    const rows = env.db.all<{ next_due_on: string }>("SELECT next_due_on FROM recurring_series WHERE deleted = 0");
    expect(rows).toEqual([{ next_due_on: "2027-01-28" }]);
  });
  it("gives a pattern the real date and amount, and asks nothing when no statement came", async () => {
    const card = await env.engine.upsert("accounts", { kind: "card", institution: "HDFC Bank", last4: "4321" });
    for (const [d, r] of [["2026-09-25", 5000], ["2026-10-25", 7000], ["2026-11-25", 6000]] as const) await pay("CREDIT CARD BILL 4321", d, r, "cat:own_move.credit_card_bill", "own_move");
    await live("2026-12-10");
    await sms(CARD, "2026-12-10");
    await live("2026-12-11");
    expect(env.db.all("SELECT id, next_due_on, amount_typical_paise AS n FROM recurring_series WHERE deleted = 0")).toEqual([{ id: `card-bill:${card}`, next_due_on: "2026-12-28", n: 1248050 }]);
    await pay("CREDIT CARD BILL 4321", "2026-12-20", 12481, "cat:own_move.credit_card_bill", "own_move");
    await live("2026-12-20");
    await live("2027-02-02"); // nothing was bought, so no statement in January
    expect(monthBills(env.db, now).lateCount).toBe(0);
  });
  it("a newer bill replaces the old one; an older message does not; a reminder keeps the full amount", async () => {
    await sms(CARD, "2026-12-10");
    await sms("Min due Rs 620 for your credit card XX4321 by 28-12-26. Ignore if paid", "2026-12-20");
    expect(billNotices(env.db)).toMatchObject([{ totalPaise: 1248050, toldOn: "2026-12-10" }]);
    await sms("Your credit card XX4321 statement: total due Rs 900, due date 28-01-27", "2027-01-10");
    await sms(CARD, "2026-12-09");
    expect(billNotices(env.db)).toMatchObject([{ totalPaise: 90000, dueOn: "2027-01-28" }]);
  });
  it("writes nothing when nothing changed", async () => {
    await sms(CARD, "2026-12-10");
    await power();
    await live("2026-12-11");
    const before = env.engine.pendingCount();
    await detectRecurring(env, now);
    expect(env.engine.pendingCount()).toBe(before);
  });
  it("is found in messages an older version had set aside", async () => {
    env.db.run("INSERT INTO sms_log (source_hash, status, reason, received_at) SELECT 'x', 'ignored', 'upcoming', '2026-12-10'");
    expect((await sms(CARD, "2026-12-10")).bills).toBe(1);
  });
});

describe("reminders until it is paid (CR-099)", () => {
  it("tells 3 days before, on the day, and after it, each once", async () => {
    await power();
    for (let d = "2026-12-15"; d <= "2026-12-30"; d = addDays(d, 1)) {
      await live(d);
      await live(d, "18:00:00");
    }
    expect(shown).toEqual(["Payment due soon", "Payment due today", "Did you pay this?", "Did you pay this?", "Did you pay this?"]);
    expect(alertList(env.db, now)).toHaveLength(1); // still in the list
  });
  it("stops once it is paid", async () => {
    await power();
    await live("2026-12-17");
    await pay("City Power", "2026-12-19", 1000);
    for (const d of ["2026-12-20", "2026-12-21", "2026-12-23"]) await live(d);
    expect(shown).toEqual(["Payment due soon"]);
    expect(openAlerts(env.db, now)).toHaveLength(0);
  });
  it("Not this time ends it, a snooze moves it", async () => {
    await power();
    await live("2026-12-17");
    const id = String(openAlerts(env.db, now)[0]!["id"]);
    await snoozeAlert(env, id, new Date(at("2026-12-18")).toISOString());
    await live("2026-12-17", "20:00:00");
    await live("2026-12-18", "10:30:00");
    await live("2026-12-20");
    expect(shown).toEqual(["Payment due soon", "Payment due soon", "Payment due today"]);
    await dismissAlert(env, id);
    await live("2026-12-21");
    expect(shown).toHaveLength(3);
    expect(monthBills(env.db, now)).toMatchObject({ bills: [{ state: "skipped" }], leftPaise: 0, totalCount: 0 });
  });
  it("tells about a yearly bill a month and a week before", async () => {
    await addRecurring(env, { name: "Car insurance", kind: "bill", amountPaise: 1500000, interval: "yearly", dueOn: "2027-01-20" });
    for (const d of ["2026-12-20", "2026-12-21", "2027-01-13", "2027-01-17", "2027-01-20"]) await live(d);
    expect(shown).toEqual(["Payment due soon", "Payment due soon", "Payment due soon", "Payment due today"]);
  });
  it("hands the phone every reminder without a name or an amount, and none is shown twice", async () => {
    await power();
    const plans: PlannedNotification[][] = [];
    const phone = (told: string[]) => ({ ...notifier, told: async () => told, plan: async (l: PlannedNotification[]) => void plans.push(l) });
    now = at("2026-12-10");
    await detectRecurring(env, now);
    await notifyDue(env, phone([]), now);
    const plan = plans.pop()!;
    expect(plan.map((p) => [p.title, p.at])).toEqual([
      ["Payment due soon", at("2026-12-17", "08:00:00")],
      ["Payment due today", at("2026-12-20", "08:00:00")],
      ["Did you pay this?", at("2026-12-21", "08:00:00")],
      ["Did you pay this?", at("2026-12-23", "08:00:00")],
      ["Did you pay this?", at("2026-12-27", "08:00:00")],
    ]);
    expect(JSON.stringify(plan.map((p) => [p.title, p.body]))).not.toMatch(/City|Power|Rs|1,000/);
    now = at("2026-12-20");
    await raiseDueAlerts(env, now);
    expect(await notifyDue(env, phone(plan.slice(0, 2).flatMap((p) => p.alertIds)), now)).toBe(0);
    now = at("2026-12-21");
    expect(await notifyDue(env, phone(plan.slice(0, 2).flatMap((p) => p.alertIds)), now)).toBe(1); // the phone did not show this one
  });
  it("a due date that is past gives no plan for a stopped entry", async () => {
    await power();
    await live("2026-12-21");
    await setRecurringStopped(env, String(openAlerts(env.db, now)[0]!["ref_id"]), true);
    expect(planAhead(env.db, now)).toEqual([]);
  });
  it("pops up on the last day and once more when it is late", async () => {
    await power();
    await live("2026-12-18");
    expect(popupAlerts(env.db, now, []).items).toEqual([]);
    await live("2026-12-19");
    const first = popupAlerts(env.db, now, []);
    expect(first.items).toMatchObject([{ kind: "due_soon" }]);
    expect(popupAlerts(env.db, now, first.keys).items).toEqual([]);
    await live("2026-12-22");
    expect(popupAlerts(env.db, now, first.keys).items).toHaveLength(1);
  });
});

describe("Paid, and taking it back (CR-099)", () => {
  it("moves on and comes back as it was", async () => {
    await power();
    await live("2026-12-21");
    const id = monthBills(env.db, now).bills.find((b) => b.state === "late")!.id;
    const before = await markRecurringPaid(env, id, "2026-12-21");
    await detectRecurring(env, now);
    expect(monthBills(env.db, now)).toMatchObject({ lateCount: 0, paidCount: 1 });
    await undoPaid(env, before);
    await detectRecurring(env, now);
    expect(monthBills(env.db, now)).toMatchObject({ lateCount: 1, paidCount: 0 });
    expect(recurringDetail(env.db, id, now)!.dueOn).toBe("2026-12-20");
  });
});

describe("questions that find a bill early (CR-099)", () => {
  it("asks about a bill paid once, and follows it from then on", async () => {
    await pay("City Gas", "2026-12-08", 1150);
    await pay("Tea House", "2026-12-08", 50, "cat:spending.food_and_dining");
    await live("2026-12-10");
    const q = billQuestions(env.db, now);
    expect(q).toMatchObject([{ ask: "repeat", name: "City Gas", amountPaise: 115000, paidOn: "2026-12-08" }]);
    const id = (await answerRepeat(env, (q[0] as { payeeId: string }).payeeId, "monthly", now))!;
    await live("2026-12-10");
    expect(billQuestions(env.db, now)).toEqual([]);
    expect(recurringDetail(env.db, id, now)).toMatchObject({ name: "City Gas", dueOn: "2027-01-08", purpose: "bills", source: "you", payments: [{ day: "2026-12-08" }] });
    await pay("City Gas", "2027-01-07", 1300);
    await live("2027-01-07");
    expect(recurringDetail(env.db, id, now)).toMatchObject({ dueOn: "2027-02-08", lastPaidOn: "2027-01-07" });
    await pay("City Gas", "2027-02-08", 1250);
    await live("2027-02-08");
    expect(env.db.all("SELECT id FROM recurring_series WHERE deleted = 0")).toEqual([{ id }]);
  });
  it("a No is remembered", async () => {
    await pay("City Gas", "2026-12-08", 1150);
    const q = billQuestions(env.db, now)[0] as { payeeId: string };
    await answerRepeat(env, q.payeeId, null, now);
    expect(billQuestions(env.db, now)).toEqual([]);
    expect(env.db.all("SELECT 1 FROM recurring_series")).toHaveLength(0);
  });
  it("asks the day of a loan that has none, and then reminds", async () => {
    await env.engine.upsert("loans", { lender: "Home Loan Co", emi_paise: 2500000 });
    await live("2026-12-10");
    const q = billQuestions(env.db, now)[0]!;
    expect(q).toMatchObject({ ask: "day", name: "Home Loan Co" });
    const id = (q as { seriesId: string }).seriesId;
    await expect(answerDueDay(env, id, 32, now)).rejects.toThrow();
    await answerDueDay(env, id, 31, now);
    await live("2026-12-28");
    expect(recurringDetail(env.db, id, now)!.dueOn).toBe("2026-12-31");
    expect(shown).toEqual(["Payment due soon"]);
    expect(recurringName(env.db, id, null)).toBe("Home Loan Co");
  });
});
