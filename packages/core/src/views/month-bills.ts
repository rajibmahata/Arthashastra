// The payments to keep an eye on this month (CR-099, decision 035): what is late, what is due and what is paid. The same
// figures as the Recurring page, plus card bills, which are in no total there but must be paid all the same. Regular shops
// have no due date and are left out.
import { leastToPay } from "../agents/bill-notices";
import { addDays, addMonths } from "../agents/days";
import { istDay } from "../agents/ledger";
import type { SqlDb } from "../db/types";
import { entriesOf, recurringDetail, upcomingDues } from "./recurring";
import { recurringMonth } from "./recurring-month";

export interface MonthBill {
  id: string;
  name: string;
  /** What it is: emi, bill, card, sip ... */
  kind: string;
  /** "skipped": you said not this time. */
  state: "late" | "due" | "paid" | "skipped";
  /** What is expected, or what was paid. 0 when it is not known. */
  paise: number;
  dueOn: string | null;
  daysUntil: number | null;
  paidOn: string | null;
  /** The least to pay, when the bank named it. */
  leastPaise: number | null;
}

export interface MonthBills {
  month: string;
  /** Late first, then by due date, then what is paid, the newest first. */
  bills: MonthBill[];
  /** Due in the first days of next month. */
  next: MonthBill[];
  paidCount: number;
  /** Without what you skipped. */
  totalCount: number;
  leftPaise: number;
  lateCount: number;
}

const NEXT_DAYS = 7;
const RANK = { late: 0, due: 1, skipped: 2, paid: 3 } as const;

export function monthBills(db: SqlDb, now: number): MonthBills {
  const today = istDay(new Date(now).toISOString());
  const month = today.slice(0, 7);
  const end = addDays(addMonths(`${month}-01`, 1), -1);
  const skipped = new Set(db.all<{ id: string }>("SELECT id FROM alerts WHERE deleted = 0 AND kind = 'due_soon' AND status = 'dismissed'").map((r) => r.id));
  const entries = new Map(entriesOf(db, today).map((e) => [e.id, e]));
  const open = (id: string, name: string, kind: string, paise: number, dueOn: string | null, daysUntil: number | null): MonthBill => ({
    id,
    name,
    kind,
    state: dueOn !== null && skipped.has(`alert:due_soon:${id}:${dueOn}`) ? "skipped" : daysUntil !== null && daysUntil < 0 ? "late" : "due",
    paise,
    dueOn,
    daysUntil,
    paidOn: null,
    leastPaise: dueOn === null ? null : leastToPay(db, dueOn, paise),
  });
  const bills: MonthBill[] = [];
  const r = recurringMonth(db, now);
  for (const l of [...r.expenses.lines, ...r.investments.lines]) {
    if (l.state === "shop" || l.id.startsWith("shop:")) continue;
    const kind = entries.get(l.id)?.kind ?? "bill";
    if (l.state === "paid") bills.push({ id: l.id, name: l.name, kind, state: "paid", paise: l.paidPaise, dueOn: null, daysUntil: null, paidOn: l.last?.day ?? null, leastPaise: null });
    else bills.push(open(l.id, l.name, kind, l.toComePaise, l.dueOn, l.daysUntil));
  }
  for (const e of entries.values()) {
    if ((e.list !== "card" && e.list !== "unsorted") || !e.active) continue;
    if (e.paidThisMonth) {
      const paid = (recurringDetail(db, e.id, now)?.payments ?? []).filter((p) => p.day.startsWith(month)).reduce((a, p) => a + p.amountPaise, 0);
      bills.push({ id: e.id, name: e.name, kind: e.kind, state: "paid", paise: paid || e.amountPaise, dueOn: null, daysUntil: null, paidOn: e.lastPaidOn, leastPaise: null });
    }
    if (e.dueOn !== null && e.dueOn <= end) bills.push(open(e.id, e.name, e.kind, e.amountPaise, e.dueOn, e.daysUntil));
  }
  bills.sort(
    (a, b) => RANK[a.state] - RANK[b.state] || (a.state === "paid" ? ((a.paidOn ?? "") < (b.paidOn ?? "") ? 1 : -1) : (a.dueOn ?? "9999") < (b.dueOn ?? "9999") ? -1 : (a.dueOn ?? "9999") > (b.dueOn ?? "9999") ? 1 : 0) || (a.id < b.id ? -1 : 1),
  );
  const unpaid = bills.filter((b) => b.state === "late" || b.state === "due");
  const paidCount = bills.filter((b) => b.state === "paid").length;
  return {
    month,
    bills,
    next: upcomingDues(db, today, NEXT_DAYS)
      .filter((d) => d.dueOn > end)
      .map((d) => open(d.id, d.name, d.kind, d.amountPaise, d.dueOn, d.daysUntil)),
    paidCount,
    totalCount: paidCount + unpaid.length,
    leftPaise: unpaid.reduce((a, b) => a + b.paise, 0),
    lateCount: unpaid.filter((b) => b.state === "late").length,
  };
}
