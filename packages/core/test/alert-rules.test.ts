import { beforeEach, describe, expect, it } from "vitest";
import { addDays, ALERT_KINDS, detectRecurring, findHabits, notifyDue, openAlerts, planAhead, quietHabits, raiseAlert, raiseDueAlerts, regularShops, saveRecurringEdit, setHabitChoice, setKindMuted, setRecurringStopped, snoozeAlert, dismissAlert, textFor, usualRange, type Notification, type PlannedNotification } from "../src/agents/index";
import type { SqlDb } from "../src/db/types";
import type { SyncEngine } from "../src/sync/engine";
import { alertList, popupAlerts } from "../src/views/index";
import { FakeServer, device, newKey } from "./helpers";

const at = (day: string, time = "10:00:00"): number => Date.parse(`${day}T${time}+05:30`);
let env: { db: SqlDb; engine: SyncEngine };
let now = 0;
let account = "";
let n = 0;

async function pay(name: string, day: string, rupees: number, over: Record<string, string | number | null> = {}): Promise<string> {
  const normalized = name.toUpperCase();
  const have = env.db.all<{ id: string }>("SELECT id FROM counterparties WHERE normalized = ?", [normalized])[0];
  const payee = have?.id ?? (await env.engine.upsert("counterparties", { kind: "merchant", name, normalized }));
  return env.engine.upsert("transactions", {
    account_id: account, counterparty_id: payee, occurred_at: `${day}T10:00:00+05:30`, amount_paise: rupees * 100, direction: "debit", mode: "upi",
    status: "auto", source: "sms", source_hash: `h${n++}`, flow_type: "spending", category_id: "cat:spending.groceries", label_source: "user", rule_id: "user.manual", ...over,
  });
}
const COSTS = [520, 560, 610, 540, 500, 580, 600, 550, 530, 590, 560, 540];
/** Twelve Sundays, the last one 2026-12-13. */
async function chicken(): Promise<void> {
  for (const [i, c] of COSTS.entries()) await pay("Chicken Corner", addDays("2026-12-13", -7 * (11 - i)), c);
}
const sip = async (day = "19"): Promise<void> => {
  for (const m of ["09", "10", "11"]) await pay("Flexi Fund", `2026-${m}-${day}`, 5000, { flow_type: "investment", category_id: "cat:investment.mutual_funds" });
  await detectRecurring(env, now);
};
const shown: Notification[] = [];
const notifier = { show: (x: Notification) => void shown.push(x) };

beforeEach(async () => {
  shown.length = 0;
  now = at("2026-12-17");
  env = await device(new FakeServer(), await newKey(), "dev-a", () => now);
  account = await env.engine.upsert("accounts", { kind: "bank", institution: "Demo Bank", last4: "1234" });
});

describe("regular shops (CR-093)", () => {
  it("finds chicken every Sunday with its usual cost and the last months", async () => {
    await chicken();
    const [h] = findHabits(env.db, now);
    expect(h).toMatchObject({ name: "Chicken Corner", weekday: 0, nextOn: "2026-12-20", visits: 8, lowPaise: 53000, highPaise: 59000, thisMonthPaise: 110000 });
    // the first payment is on 27 September, so September is not a full month
    expect(h!.months).toEqual([{ month: "2026-10", paise: 221000 }, { month: "2026-11", paise: 285000 }]);
    expect(h!.monthlyPaise).toBe(253000);
  });
  it("gives a whole range for a few amounts", () => {
    expect(usualRange([50000, 60000])).toEqual({ lowPaise: 50000, highPaise: 60000 });
    expect(usualRange([54900, 55100, 55000, 55000, 900000])).toEqual({ lowPaise: 55000, highPaise: 55000 }); // one party does not count
  });
  it("leaves out a shop of any day, one you stopped going to, transfers to family and payments in Recurring", async () => {
    for (let i = 0; i < 56; i++) await pay("Milk Booth", addDays("2026-12-16", -i), 60);
    for (let i = 0; i < 8; i++) await pay("Old Cafe", addDays("2026-11-22", -7 * i), 300);
    for (let i = 0; i < 8; i++) await pay("Mother", addDays("2026-12-13", -7 * i), 400 + i * 50, { flow_type: "transfer_person", category_id: "cat:transfer_person.family" });
    for (let i = 0; i < 8; i++) await pay("Yoga Class", addDays("2026-12-13", -7 * i), 500, { category_id: "cat:spending.entertainment", recurring_id: "x" });
    expect(findHabits(env.db, now)).toEqual([]);
  });
  it("tells the evening before, once, in words that never say to stop", async () => {
    await chicken();
    await raiseDueAlerts(env, now);
    expect(await notifyDue(env, notifier, at("2026-12-19", "17:59:00"))).toBe(0);
    now = at("2026-12-19", "18:00:00");
    await raiseDueAlerts(env, now);
    expect(await notifyDue(env, notifier, now)).toBe(1);
    expect(shown[0]).toMatchObject({ title: "Sunday is your day for Chicken Corner", body: "It is usually Rs 530 to Rs 590, about Rs 2,530 a month." });
    expect(await notifyDue(env, notifier, now)).toBe(0);
    expect(`${shown[0]!.title} ${shown[0]!.body}`).not.toMatch(/stop|avoid|cut|reduce|too much|less/i);
  });
  it("joins several shops of one day in one notification", async () => {
    await chicken();
    for (let i = 0; i < 8; i++) await pay("Fruit Stall", addDays("2026-12-13", -7 * i), 200 + i * 10);
    now = at("2026-12-19", "18:00:00");
    await raiseDueAlerts(env, now);
    expect(await notifyDue(env, notifier, now)).toBe(1);
    expect(shown[0]!.body).toContain("Chicken Corner");
    expect(shown[0]!.body).toContain("Fruit Stall");
    expect(alertList(env.db, now)).toHaveLength(2);
  });
  it("goes away once it is bought, also a day early, and when the day is over", async () => {
    await chicken();
    await raiseDueAlerts(env, now);
    expect(alertList(env.db, now).map((a) => a.group)).toEqual(["regular"]);
    expect(alertList(env.db, at("2026-12-21"))).toEqual([]);
    await pay("Chicken Corner", "2026-12-19", 550);
    expect(alertList(env.db, at("2026-12-19", "12:00:00"))).toEqual([]);
  });
  it("keeps a plan next to what was paid, and can be switched off and on", async () => {
    await chicken();
    await raiseDueAlerts(env, now);
    const id = findHabits(env.db, now)[0]!.payeeId;
    await setHabitChoice(env, id, { planPaise: 200000 });
    expect(alertList(env.db, now)[0]!.regular).toMatchObject({ planPaise: 200000, thisMonthPaise: 110000, weekday: "Sunday", daysUntil: 3 });
    await expect(setHabitChoice(env, id, { planPaise: 0 })).rejects.toThrow();
    await setHabitChoice(env, id, { off: true });
    expect(alertList(env.db, now)).toEqual([]);
    expect(quietHabits(env.db)).toEqual([{ payeeId: id, name: "Chicken Corner" }]);
    await setHabitChoice(env, id, { off: false, planPaise: null });
    expect(alertList(env.db, now)[0]!.regular!.planPaise).toBeNull();
  });
});

describe("together with the regular shops of Recurring (CR-094)", () => {
  it("gives the same name and month, and is quiet once the shop is stopped there", async () => {
    await chicken();
    for (const d of ["2026-09-06", "2026-09-13", "2026-09-20"]) await pay("Chicken Corner", d, 550);
    await raiseDueAlerts(env, now);
    const shop = regularShops(env.db, now)[0]!;
    const note = alertList(env.db, now)[0]!.regular!;
    expect({ name: note.name, monthly: note.monthlyPaise }).toEqual({ name: shop.name, monthly: shop.monthlyPaise });
    await saveRecurringEdit(env, shop.id, { stopped: true });
    expect(alertList(env.db, now)).toEqual([]);
    expect(planAhead(env.db, now)).toEqual([]);
    await saveRecurringEdit(env, shop.id, { stopped: false });
    expect(alertList(env.db, now)).toHaveLength(1);
  });
});

describe("upcoming investments (CR-093)", () => {
  it("has its own words and its own switch, and pops up once", async () => {
    await sip();
    await raiseDueAlerts(env, now);
    const [a] = alertList(env.db, now);
    expect(a).toMatchObject({ kind: "investment_due", group: "investments", title: "Your upcoming investment", body: "Flexi Fund: ₹5,000 goes out on 19 Dec 2026." });
    expect(a!.due).toMatchObject({ amountPaise: 500000, daysUntil: 2, accountLast4: "1234", lastPaidOn: "2026-11-19", range: null });
    expect(popupAlerts(env.db, now, [])).toMatchObject({ investPaise: 500000, items: [{ id: a!.id }] });
    expect(popupAlerts(env.db, now, [a!.id]).items).toEqual([]);
    await setKindMuted(env, "investment_due", true);
    expect(popupAlerts(env.db, now, []).items).toEqual([]);
    expect(await notifyDue(env, notifier, now)).toBe(0);
    expect(alertList(env.db, now)).toHaveLength(1); // still in the list
  });
  it("is not in the pop-up before its 3 days, and comes before other alerts", async () => {
    await sip("23");
    await chicken();
    await raiseDueAlerts(env, now);
    expect(alertList(env.db, now).map((a) => a.group)).toEqual(["investments", "regular"]);
    expect(popupAlerts(env.db, now, []).items).toEqual([]);
  });
});

describe("notifications while the app is closed (CR-093)", () => {
  const plans: PlannedNotification[][] = [];
  const phone = (told: string[]) => ({ ...notifier, told: async () => told, plan: async (l: PlannedNotification[]) => void plans.push(l) });

  it("hands the phone what is coming, without a name or an amount", async () => {
    now = at("2026-12-14");
    await sip("23");
    await chicken();
    const plan = planAhead(env.db, now);
    expect(plan.map((p) => [p.title, p.at])).toEqual([
      ["A regular expense is coming up", at("2026-12-19", "18:00:00")],
      ["Your upcoming investment", at("2026-12-20", "08:00:00")],
    ]);
    expect(JSON.stringify(plan.map((p) => [p.title, p.body]))).not.toMatch(/Chicken|Flexi|Rs|₹|5,000/);
  });
  it("is not shown a second time when the app opens later, and the details are then in the list", async () => {
    await sip("23");
    await notifyDue(env, phone([]), now);
    const ids = plans.pop()![0]!.alertIds;
    now = at("2026-12-20", "09:00:00");
    await raiseDueAlerts(env, now);
    expect(await notifyDue(env, phone(ids), now)).toBe(0);
    expect(shown).toHaveLength(0);
    expect(alertList(env.db, now)).toHaveLength(1);
    expect(plans.pop()).toEqual([]);
    expect(await notifyDue(env, phone([]), now)).toBe(0); // remembered in the alert itself
  });
  it("leaves out what you dismissed or switched off, and follows a snooze", async () => {
    await sip("23");
    await raiseDueAlerts(env, now);
    const id = alertList(env.db, now)[0]!.id;
    await snoozeAlert(env, id, new Date(at("2026-12-21")).toISOString());
    expect(planAhead(env.db, now)[0]!.at).toBe(at("2026-12-21"));
    await setKindMuted(env, "investment_due", true);
    expect(planAhead(env.db, now)).toEqual([]);
    await setKindMuted(env, "investment_due", false);
    await dismissAlert(env, id);
    expect(planAhead(env.db, now)).toEqual([]);
  });
});

describe("alerts clear themselves (CR-093)", () => {
  it("a due date leaves when it is paid, stopped or long past", async () => {
    await sip();
    await raiseDueAlerts(env, now);
    expect(openAlerts(env.db, at("2026-12-22"))).toHaveLength(1);
    expect(openAlerts(env.db, at("2026-12-23"))).toHaveLength(0);
    const id = String(openAlerts(env.db, now)[0]!["ref_id"]);
    await setRecurringStopped(env, id, true);
    expect(openAlerts(env.db, now)).toHaveLength(0);
    await setRecurringStopped(env, id, false);
    await pay("Flexi Fund", "2026-12-19", 5000, { flow_type: "investment", category_id: "cat:investment.mutual_funds" });
    await detectRecurring(env, at("2026-12-19", "12:00:00"));
    expect(openAlerts(env.db, at("2026-12-19", "12:00:00"))).toHaveLength(0);
  });
  it("one low balance for the same payments, with the figures of now, gone once the money is there", async () => {
    await sip();
    const seen = await pay("Tea", "2026-12-16", 10, { balance_after_paise: 100000 });
    await raiseDueAlerts(env, now);
    await raiseDueAlerts(env, at("2026-12-18"));
    const low = (): { body: string }[] => alertList(env.db, at("2026-12-18")).filter((a) => a.kind === "low_balance");
    expect(low()).toHaveLength(1);
    await env.engine.upsert("transactions", { id: seen, balance_after_paise: 200000 });
    expect(low()[0]!.body).toContain("₹2,000");
    await env.engine.upsert("transactions", { id: seen, balance_after_paise: 900000 });
    expect(low()).toHaveLength(0);
  });
  it("a check leaves with its payment, or after 30 days", async () => {
    const id = await pay("Shop", "2026-12-16", 9000);
    await raiseAlert(env, { key: "u", kind: "unusual_spend", refTable: "transactions", refId: id, dueAt: new Date(now).toISOString(), payload: { amount_paise: 900000 } });
    expect(alertList(env.db, now)[0]).toMatchObject({ group: "checks", transactionId: id });
    expect(openAlerts(env.db, now + 31 * 86_400_000)).toHaveLength(0);
    await env.engine.upsert("transactions", { id, status: "excluded" });
    expect(openAlerts(env.db, now)).toHaveLength(0);
  });
  it("every rule has a name, a reason and words of its own", () => {
    for (const k of ALERT_KINDS) expect(textFor(env.db, k.kind, { on: "2026-12-20", due_on: "2026-12-20" }).title, k.kind).not.toBe("Reminder");
    expect(JSON.stringify(ALERT_KINDS)).not.toMatch(/['\u2019]/);
  });
});
