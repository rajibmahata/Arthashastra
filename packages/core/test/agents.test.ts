import { beforeEach, describe, expect, it } from "vitest";
import {
  checkBalances,
  checkEmis,
  checkSalary,
  checkUnusualSpend,
  detectRecurring,
  dismissAlert,
  mutedKinds,
  notifyDue,
  setKindMuted,
  openAlerts, textFor,
  raiseDueAlerts,
  runPipeline,
  snoozeAlert,
  addMonths,
  type LabelEnv,
  type Notification,
  type Notifier,
  type ProcessApi,
} from "../src/agents/index";
import { searchHasher } from "../src/crypto/index";
import type { SqlValue } from "../src/db/types";
import { FakeServer, device, newKey } from "./helpers";

const ist = (day: string, time = "10:00:00"): string => `${day}T${time}+05:30`;
const at = (day: string, time = "10:00:00"): number => Date.parse(ist(day, time));

const api: ProcessApi = {
  cas: async () => {
    throw new Error("unused");
  },
  excel: async () => {
    throw new Error("unused");
  },
  classify: async (items) => items.map((i) => ({ ref: i.ref, label: null })),
  train: async () => ({ trained: false, reason: "unused", weights: null, eval_accuracy: null }),
  sms: async () => {
    throw new Error("unused");
  },
  payments: async () => {
    throw new Error("unused");
  },
  detect: async () => {
    throw new Error("unused");
  },
  statement: async () => {
    throw new Error("unused");
  },
};

class Shown implements Notifier {
  items: Notification[] = [];
  show(n: Notification): void {
    this.items.push(n);
  }
}

let env: LabelEnv;
let now = at("2026-12-10");
let server: FakeServer;
let dk: Uint8Array;
let account: string;

async function payee(e: LabelEnv, name: string): Promise<string> {
  const found = e.db.all<{ id: string }>("SELECT id FROM counterparties WHERE normalized = ?", [name])[0];
  return found?.id ?? e.engine.upsert("counterparties", { kind: "merchant", name, normalized: name });
}

async function pay(e: LabelEnv, who: string | null, day: string, amount: number, over: Record<string, string | number | null> = {}): Promise<string> {
  return e.engine.upsert("transactions", {
    account_id: account,
    counterparty_id: who ? await payee(e, who) : null,
    occurred_at: ist(day),
    amount_paise: amount,
    direction: "debit",
    mode: "upi",
    status: "auto",
    source: "sms",
    source_hash: `h-${Math.random()}`,
    ...over,
  });
}

const alerts = (kind?: string) =>
  env.db.all<Record<string, SqlValue>>("SELECT * FROM alerts WHERE deleted = 0" + (kind ? ` AND kind = '${kind}'` : ""));

beforeEach(async () => {
  server = new FakeServer();
  dk = await newKey();
  const d = await device(server, dk, "dev-a", () => now);
  env = { db: d.db, engine: d.engine, api, hash: await searchHasher(dk), now: () => now };
  account = await d.engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "1234" });
  now = at("2026-12-10");
});

describe("balance continuity (AC8.1)", () => {
  const sequence = async (skip: number | null): Promise<void> => {
    // opening 10,000.00; payments of 250, 150, 400, 100 rupees
    const steps: [string, number, number][] = [["2026-12-01", 25000, 975000], ["2026-12-02", 15000, 960000], ["2026-12-03", 40000, 920000], ["2026-12-04", 10000, 910000]];
    for (const [i, [day, amount, balance]] of steps.entries()) {
      if (i !== skip) await pay(env, null, day, amount, { balance_after_paise: balance });
    }
  };

  it("a full sequence is fine", async () => {
    await sequence(null);
    expect(await checkBalances(env, now)).toBe(0);
  });

  it("removing one transaction raises one balance-gap alert, once", async () => {
    await sequence(2);
    expect(await checkBalances(env, now)).toBe(1);
    expect(await checkBalances(env, now)).toBe(0);
    const [a] = alerts("balance_gap");
    // the 400 rupee payment is missing: 9,600.00 - 100.00 = 9,500.00 expected, 9,100.00 found
    expect(JSON.parse(String(a!["payload"]))).toMatchObject({ expected_paise: 950000, found_paise: 910000, gap_paise: -40000 });
    expect(alerts()).toHaveLength(1);
  });

  it("payments at one instant are checked as a group", async () => {
    await pay(env, null, "2026-12-01", 25000, { balance_after_paise: 975000 });
    await pay(env, null, "2026-12-02", 10000, { balance_after_paise: 965000 });
    await pay(env, null, "2026-12-02", 5000, { balance_after_paise: 960000 });
    expect(await checkBalances(env, now)).toBe(0);
  });
});

describe("recurring payments (AC9.1, AC9.2)", () => {
  it("AC9.1: three monthly debits make a series with the next due date", async () => {
    for (const d of ["2026-10-05", "2026-11-05", "2026-12-05"]) await pay(env, "NETFLIX", d, 64900);
    const r = await detectRecurring(env, now);
    expect(r).toMatchObject({ series: 1, created: 1 });
    const [s] = env.db.all<Record<string, SqlValue>>("SELECT * FROM recurring_series WHERE deleted = 0");
    expect(s).toMatchObject({ interval: "monthly", amount_typical_paise: 64900, next_due_on: "2027-01-05", last_seen_on: "2026-12-05", active: 1, day_of_period: 5 });
    expect(env.db.all("SELECT 1 FROM transactions WHERE recurring_id = ?", [s!["id"] as string])).toHaveLength(3);
    // again changes nothing
    expect(await detectRecurring(env, now)).toMatchObject({ created: 0 });
    expect(env.db.all("SELECT 1 FROM recurring_series WHERE deleted = 0")).toHaveLength(1);
  });

  it("AC9.2: 649 to 799 keeps the series and raises an alert", async () => {
    for (const d of ["2026-09-05", "2026-10-05", "2026-11-05"]) await pay(env, "NETFLIX", d, 64900);
    await detectRecurring(env, now);
    const [before] = env.db.all<{ id: string }>("SELECT id FROM recurring_series WHERE deleted = 0");
    await pay(env, "NETFLIX", "2026-12-05", 79900);
    const r = await detectRecurring(env, now);
    expect(r.priceChanges).toBe(1);
    const all = env.db.all<Record<string, SqlValue>>("SELECT * FROM recurring_series WHERE deleted = 0");
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ id: before!.id, amount_typical_paise: 79900 });
    expect(JSON.parse(String(alerts("price_change")[0]!["payload"]))).toMatchObject({ old_paise: 64900, new_paise: 79900 });
    expect((await detectRecurring(env, now)).priceChanges).toBe(0); // not raised twice
  });

  it("does not make a series of irregular or too few payments, or of own moves", async () => {
    for (const d of ["2026-10-05", "2026-11-20", "2026-12-02"]) await pay(env, "RANDOM SHOP", d, 10000);
    for (const d of ["2026-11-05", "2026-12-05"]) await pay(env, "TWO ONLY", d, 10000);
    for (const d of ["2026-10-05", "2026-11-05", "2026-12-05"]) await pay(env, "SELF", d, 10000, { flow_type: "own_move" });
    expect(await detectRecurring(env, now)).toMatchObject({ series: 0 });
  });

  it("a series that missed two intervals is inactive", async () => {
    for (const d of ["2026-05-05", "2026-06-05", "2026-07-05"]) await pay(env, "OLD GYM", d, 100000);
    await detectRecurring(env, now);
    expect(env.db.all<{ active: number }>("SELECT active FROM recurring_series")[0]!.active).toBe(0);
  });

  it("monthly dates clamp to the end of a short month", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2026-12-15", 1)).toBe("2027-01-15");
  });
});

describe("alerts (AC11.x)", () => {
  async function emiSeries(): Promise<void> {
    for (const d of ["2026-09-20", "2026-10-20", "2026-11-20"]) await pay(env, "BAJAJ FINANCE", d, 1523400, { flow_type: "emi" });
    await detectRecurring(env, now);
  }

  it("AC11.1: an EMI due in 3 days is shown at 08:00 IST, once", async () => {
    await emiSeries(); // next due 2026-12-20
    const shown = new Shown();
    now = at("2026-12-16", "23:00:00");
    await raiseDueAlerts(env, now);
    expect(await notifyDue(env, shown, now)).toBe(0); // 3 days before is the 17th
    now = at("2026-12-17", "07:59:00");
    expect(await notifyDue(env, shown, now)).toBe(0);
    now = at("2026-12-17", "08:00:00");
    await raiseDueAlerts(env, now);
    expect(await notifyDue(env, shown, now)).toBe(1);
    expect(shown.items[0]!.body).toContain("BAJAJ FINANCE");
    expect(shown.items[0]!.body).toContain("15,234");
    now = at("2026-12-17", "12:00:00");
    await raiseDueAlerts(env, now);
    expect(await notifyDue(env, shown, now)).toBe(0); // once
    expect(shown.items).toHaveLength(1);
  });

  it("AC11.2: dues above the last known balance raise a low-balance alert", async () => {
    await emiSeries();
    await pay(env, null, "2026-12-08", 100, { balance_after_paise: 1_000_000 });
    now = at("2026-12-17");
    await raiseDueAlerts(env, now);
    const [a] = alerts("low_balance");
    expect(JSON.parse(String(a!["payload"]))).toMatchObject({ balance_paise: 1_000_000, dues_paise: 1523400 });
  });

  it("no low-balance alert when the balance covers the dues", async () => {
    await emiSeries();
    await pay(env, null, "2026-12-08", 100, { balance_after_paise: 9_000_000 });
    now = at("2026-12-17");
    await raiseDueAlerts(env, now);
    expect(alerts("low_balance")).toHaveLength(0);
  });

  it("a muted kind is not shown as a notification but stays in the list", async () => {
    await emiSeries();
    now = at("2026-12-17", "08:00:00");
    await raiseDueAlerts(env, now);
    expect(mutedKinds(env.db)).toEqual([]);
    await setKindMuted(env, "due_soon", true);
    const shown = new Shown();
    expect(await notifyDue(env, shown, now)).toBe(0);
    expect(shown.items).toHaveLength(0);
    expect(alerts("due_soon")).toHaveLength(1);
    await setKindMuted(env, "due_soon", false);
    expect(mutedKinds(env.db)).toEqual([]);
  });

  it("AC11.3: dismiss and snooze sync to the other device", async () => {
    await emiSeries();
    await pay(env, "NETFLIX", "2026-12-18", 100, { flow_type: "emi" });
    now = at("2026-12-17", "09:00:00");
    await raiseDueAlerts(env, now);
    const shown = new Shown();
    await notifyDue(env, shown, now);
    const id = String(alerts("due_soon")[0]!["id"]);
    expect(openAlerts(env.db, now)).toHaveLength(1);
    expect(textFor(env.db, "due_soon", JSON.parse(String(alerts("due_soon")[0]!["payload"])) as Record<string, unknown>).body).toMatch(/is due on \d{1,2} Dec 2026\.$/);
    await snoozeAlert(env, id, new Date(now + 86_400_000).toISOString());
    await env.engine.sync();

    const d = await device(server, dk, "dev-b", () => now);
    const other: LabelEnv = { db: d.db, engine: d.engine, api, hash: env.hash, now: () => now };
    await other.engine.sync();
    expect(openAlerts(other.db, now)).toHaveLength(0); // snoozed there too
    const later = now + 2 * 86_400_000;
    expect(openAlerts(other.db, later)).toHaveLength(1);
    expect(await notifyDue(other, shown, later)).toBe(1); // shown again when the snooze ends
    await dismissAlert(other, id);
    await other.engine.sync();
    await env.engine.sync();
    expect(openAlerts(env.db, later)).toHaveLength(0);
    // a dismissed alert does not come back when the agents run again
    await raiseDueAlerts(env, later);
    expect(openAlerts(env.db, later)).toHaveLength(0);
  });
});

describe("other validation rules", () => {
  it("V7: a payment more than 3 times the usual of its category", async () => {
    for (let i = 0; i < 6; i++) await pay(env, "CAFE", `2026-11-0${i + 1}`, 20000, { flow_type: "spending", category_id: "cat:spending.food_and_dining" });
    const big = await pay(env, "CAFE", "2026-12-09", 90000, { flow_type: "spending", category_id: "cat:spending.food_and_dining" });
    expect(await checkUnusualSpend(env, now)).toBe(1);
    expect(alerts("unusual_spend")[0]!["ref_id"]).toBe(big);
    expect(await checkUnusualSpend(env, now)).toBe(0);
  });

  it("V6: an EMI that differs from the loan record by more than a rupee", async () => {
    await env.engine.upsert("loans", { lender: "Bajaj Finance", emi_paise: 1523400 });
    await pay(env, "BAJAJ FINANCE LTD", "2026-12-05", 1523400, { flow_type: "emi" });
    await pay(env, "BAJAJ FINANCE LTD", "2026-12-06", 1523450, { flow_type: "emi" }); // 50 paise: fine
    await pay(env, "BAJAJ FINANCE LTD", "2026-12-07", 1600000, { flow_type: "emi" });
    expect(await checkEmis(env, now)).toBe(1);
  });

  it("V8: salary missing three days after the usual day", async () => {
    for (const d of ["2026-10-01", "2026-11-01"]) await pay(env, "ACME", d, 8500000, { direction: "credit", category_id: "cat:income.salary", flow_type: "income" });
    now = at("2026-12-04");
    expect(await checkSalary(env, now)).toBe(0);
    now = at("2026-12-05");
    expect(await checkSalary(env, now)).toBe(1);
    expect(await checkSalary(env, now)).toBe(0);
    await pay(env, "ACME", "2026-12-06", 8500000, { direction: "credit", category_id: "cat:income.salary", flow_type: "income" });
    now = at("2027-01-02");
    expect(await checkSalary(env, now)).toBe(0); // January: not yet late
  });
});

describe("the pipeline", () => {
  it("runs the agents in order and is safe to repeat", async () => {
    for (const d of ["2026-10-05", "2026-11-05", "2026-12-05"]) await pay(env, "NETFLIX", d, 64900);
    now = at("2026-12-10");
    const shown = new Shown();
    const first = await runPipeline(env, shown, now);
    expect(first.series).toBe(1);
    const second = await runPipeline(env, shown, now);
    expect(second.alertsRaised).toBe(0);
    expect(second.shown).toBe(0);
  });
});
