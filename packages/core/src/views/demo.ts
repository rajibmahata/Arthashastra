// One invented dataset for tests, design QA and the screenshots. No real names, numbers or
// merchants. It is written through the sync engine like any other data, then the recurring
// agent finds the series, so the screens show what the real pipeline produces.
import { raiseDueAlerts } from "../agents/alerts";
import { addDays, addMonths } from "../agents/days";
import { detectRecurring } from "../agents/recurring";
import { ensureCategories } from "../agents/label";
import { istDay } from "../agents/ledger";
import type { SqlDb } from "../db/types";
import type { SyncEngine } from "../sync/engine";

const R = (rupees: number): number => rupees * 100;
const at = (day: string): string => new Date(Date.parse(`${day}T10:00:00+05:30`)).toISOString();

interface Monthly {
  payee: string;
  day: number;
  rupees: number;
  flow: string;
  category: string;
  /** Rupees in the latest month, when the price changed. */
  latest?: number;
}

const MONTHLY: Monthly[] = [
  { payee: "Home Loan EMI", day: 19, rupees: 18500, flow: "emi", category: "emi.home_loan" },
  { payee: "Car Loan EMI", day: 5, rupees: 9000, flow: "emi", category: "emi.car_loan" },
  { payee: "Video Streaming", day: 15, rupees: 649, flow: "spending", category: "spending.subscriptions", latest: 799 },
  { payee: "Music Streaming", day: 2, rupees: 119, flow: "spending", category: "spending.subscriptions" },
  { payee: "Cloud Storage", day: 9, rupees: 130, flow: "spending", category: "spending.subscriptions" },
  { payee: "News Pass", day: 11, rupees: 400, flow: "spending", category: "spending.subscriptions" },
  { payee: "Fitness Club", day: 7, rupees: 1450, flow: "spending", category: "spending.subscriptions" },
  { payee: "Electricity Board", day: 22, rupees: 2400, flow: "spending", category: "spending.bills_and_utilities" },
  { payee: "Broadband", day: 8, rupees: 1100, flow: "spending", category: "spending.bills_and_utilities" },
  { payee: "Mobile Plan", day: 12, rupees: 599, flow: "spending", category: "spending.bills_and_utilities" },
  { payee: "Water Board", day: 24, rupees: 3901, flow: "spending", category: "spending.bills_and_utilities" },
  { payee: "Index Fund SIP", day: 6, rupees: 15000, flow: "investment", category: "investment.mutual_funds" },
];

/** Spending that does not repeat on a steady day: [payee, day, rupees, flow, category]. */
const VARIABLE: [string, number, number, string, string][] = [
  ["Aarav Stores", 3, 3250, "spending", "spending.groceries"],
  ["Aarav Stores", 14, 2980, "spending", "spending.groceries"],
  ["Cafe Mira", 4, 480, "spending", "spending.food_and_dining"],
  ["Spice Kitchen", 10, 1250, "spending", "spending.food_and_dining"],
  ["City Cabs", 13, 720, "spending", "spending.transport_and_fuel"],
  ["Fuel Point", 9, 2400, "spending", "spending.transport_and_fuel"],
  ["Urban Wear", 8, 4200, "spending", "spending.shopping"],
  ["Cinema Hall", 12, 900, "spending", "spending.entertainment"],
  ["Rent to landlord", 3, 10800, "transfer_person", "transfer_person.rent_to_landlord"],
];

export interface DemoOptions {
  /** Add a payment that was reported twice. */
  twice?: boolean;
  /** Add an autopay that names no one, so the app has to ask what it is for. */
  autopay?: boolean;
  /** Add payments on the last day of each month. */
  monthEnd?: boolean;
  /** Add a SIP due in two days and a shop paid on the weekday of tomorrow, so their alerts can be seen. */
  upcoming?: boolean;
  /** Add a card bill the bank wrote about, a bill that is late and one paid for the first time, so the bill reminders can be seen. */
  bills?: boolean;
  /** Epoch ms of "now"; the latest month is the month of this day. */
  now: number;
}

export async function seedDemo(env: { db: SqlDb; engine: SyncEngine }, opts: DemoOptions): Promise<void> {
  const { engine, db } = env;
  await ensureCategories(env);
  const today = istDay(new Date(opts.now).toISOString());
  const thisMonth = today.slice(0, 7);
  const months = [-3, -2, -1, 0].map((by) => {
    const [y, m] = thisMonth.split("-").map(Number) as [number, number];
    const idx = y * 12 + (m - 1) + by;
    return `${Math.floor(idx / 12)}-${String((idx % 12) + 1).padStart(2, "0")}`;
  });
  const account = await engine.upsert("accounts", { kind: "bank", institution: "Demo Bank", last4: "1234", display_name: "Demo Bank savings", is_own: 1 });
  const people = new Map<string, string>();
  const who = async (name: string): Promise<string> => {
    const have = people.get(name);
    if (have) return have;
    const id = await engine.upsert("counterparties", { kind: "merchant", name, normalized: name === "NACH debit" ? "NACH DEBIT" : name.toLowerCase() });
    people.set(name, id);
    return id;
  };
  let n = 0;
  const put = async (day: string, payee: string, paise: number, direction: "debit" | "credit", flow: string, category: string | null, status = "auto"): Promise<void> => {
    if (day > today) return;
    n += 1;
    await engine.upsert("transactions", {
      account_id: account,
      occurred_at: at(day),
      amount_paise: paise,
      direction,
      mode: "upi",
      counterparty_id: await who(payee),
      flow_type: flow,
      category_id: category ? `cat:${category}` : null,
      confidence: category ? 0.99 : 0.4,
      rule_id: category ? "demo.seed" : null,
      label_source: category ? "directory" : null,
      status,
      source: "sms",
      source_hash: `demo-${n}`,
    });
  };
  // Everyday spending differs from month to month, so it is never mistaken for a subscription.
  const swing = [0.5, 2.0, 0.7, 1.3];
  for (const [i, ym] of months.entries()) {
    const latest = ym === thisMonth;
    await put(`${ym}-01`, "Salary credit", R(120000), "credit", "income", "income.salary");
    for (const m of MONTHLY) await put(`${ym}-${String(m.day).padStart(2, "0")}`, m.payee, R(latest && m.latest ? m.latest : m.rupees), "debit", m.flow, m.category);
    for (const [payee, day, rupees, flow, category] of VARIABLE) await put(`${ym}-${String(day).padStart(2, "0")}`, payee, R(flow === "transfer_person" ? rupees : Math.round(rupees * (swing[i] ?? 1))), "debit", flow, category);
  }
  if (opts.autopay) for (const ym of months) await put(`${ym}-10`, "NACH debit", R(2200), "debit", "spending", null, "needs_review");
  if (opts.monthEnd) {
    for (const ym of months.slice(-2)) {
      const last = `${ym}-${new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5)), 0)).getUTCDate()}`;
      await put(last, "Studio Client", R(26000), "credit", "income", "income.other_income");
      await put(last, "Garden Nursery", R(1840), "debit", "spending", "spending.shopping");
    }
  }
  // Two payments the agent could not label yet.
  await put(`${thisMonth}-13`, "Unknown payee", R(2100), "debit", "spending", null, "needs_review");
  await put(`${thisMonth}-11`, "Corner Shop", R(340), "debit", "spending", null, "needs_review");
  // Payments reported twice, so the question about duplicates can be seen.
  if (opts.twice) {
    for (const [day, rupees, name, minutes] of [["14", 540, "Corner Cafe", 0], ["14", 540, "Corner Cafe", 3], ["12", 265, "Book Stall", 0], ["12", 265, "Book Stall", 1], ["09", 120, "Tea House", 0], ["09", 120, "Tea House", 0]] as const) {
      n += 1;
      await engine.upsert("transactions", { account_id: account, occurred_at: new Date(Date.parse(at(`${thisMonth}-${day}`)) + minutes * 60_000).toISOString(), amount_paise: R(rupees), direction: "debit", mode: "upi", counterparty_id: await who(name), flow_type: "spending", category_id: "cat:spending.food_and_dining", confidence: 0.99, rule_id: "demo.seed", label_source: "directory", status: "auto", source: "sms", source_hash: `demo-${n}` });
    }
  }
  if (opts.upcoming) {
    for (const back of [3, 2, 1]) await put(addMonths(addDays(today, 2), -back), "Flexi Cap SIP", R(5000), "debit", "investment", "investment.mutual_funds");
    for (const [i, rupees] of [520, 560, 610, 540, 500, 580, 600, 550, 530, 590, 560, 540].entries()) await put(addDays(today, 1 - 7 * (12 - i)), "Fresh Chicken Corner", R(rupees), "debit", "spending", "spending.groceries");
  }
  if (opts.bills) {
    for (const back of [3, 2, 1]) await put(addMonths(addDays(today, -2), -back), "Tuition Fees", R(3200), "debit", "spending", "spending.education");
    await put(addDays(today, -6), "City Gas", R(1150), "debit", "spending", "spending.bills_and_utilities");
    const key = "bill:card|Demo Bank|4321";
    await engine.upsert("settings", { id: key, key, value: JSON.stringify({ kind: "card", bank: "Demo Bank", last4: "4321", dueOn: addDays(today, 1), totalPaise: R(12480), minPaise: R(620), toldOn: addDays(today, -4) }) });
  }
  // The balance the bank last stated.
  const last = db.all<{ id: string }>("SELECT id FROM transactions WHERE deleted = 0 ORDER BY occurred_at DESC, id DESC LIMIT 1")[0];
  if (last) await engine.upsert("transactions", { id: last.id, balance_after_paise: R(184500) });

  const fund = async (name: string, kind: string, rupees: number): Promise<void> => {
    const instrument = await engine.upsert("instruments", { name, kind });
    await engine.upsert("holdings", { instrument_id: instrument, value_paise: R(rupees), as_of: today, source: "cas" });
  };
  await fund("Index fund (direct)", "mutual_fund", 1100000);
  await fund("Flexi cap fund (direct)", "mutual_fund", 600000);
  await fund("Equity shares", "equity", 350000);
  await engine.upsert("other_assets", { kind: "ppf", name: "PPF and EPF", value_paise: R(360000) });
  await engine.upsert("loans", { account_id: account, lender: "Demo Bank home loan", principal_paise: R(570000), emi_paise: R(18500) });

  await detectRecurring(env, opts.now);
  if (opts.upcoming || opts.bills) await raiseDueAlerts(env, opts.now);
}
