/**
 * One demo dataset for every screen, so the numbers agree (docs/11 finding 4). Invented people and
 * merchants only: no real names, e-mails or phone numbers. Money is integer paise.
 */
import { splitPercent } from "../lib/split";
import type { Segment } from "../components/Surfaces";

const R = (rupees: number): number => rupees * 100;

export const DEMO_MONTH = "2026-12";
export const DEMO_TODAY = "2026-12-16";

export const INCOME = R(120000);

export const COMMITMENTS = {
  emis: { count: 2, paise: R(27500) },
  subscriptions: { count: 5, paise: R(2750) },
  bills: { count: 4, paise: R(8000) },
} as const;
export const FIXED_COSTS = COMMITMENTS.emis.paise + COMMITMENTS.subscriptions.paise + COMMITMENTS.bills.paise;
export const SIPS = R(15000);

const OUTFLOWS = [
  { flow: "Fixed costs", paise: FIXED_COSTS, tone: "primary" },
  { flow: "Investments", paise: SIPS, tone: "tertiary" },
  { flow: "Food and daily", paise: R(19000), tone: "secondary" },
  { flow: "Shopping and fun", paise: R(12000), tone: "warning" },
  { flow: "Transfers", paise: R(10800), tone: "outline" },
] as const;
export const SPENT = OUTFLOWS.reduce((a, o) => a + o.paise, 0);
export const LEFT = INCOME - SPENT;

export function flowSegments(): Segment[] {
  const parts = [...OUTFLOWS.map((o) => o.paise), LEFT];
  const pct = splitPercent(parts);
  return [
    ...OUTFLOWS.map((o, i) => ({ flow: o.flow, paise: o.paise, pct: pct[i] ?? 0, tone: o.tone })),
    { flow: "Left over", paise: LEFT, pct: pct[OUTFLOWS.length] ?? 0, tone: "success" },
  ];
}

export const HOLDINGS = [
  { id: "h1", name: "Index fund (direct)", source: "CAS statement", asOf: "2026-12-15", paise: R(1100000) },
  { id: "h2", name: "Flexi cap fund (direct)", source: "CAS statement", asOf: "2026-12-15", paise: R(600000) },
  { id: "h3", name: "Equity shares", source: "Demat statement", asOf: "2026-12-15", paise: R(350000) },
  { id: "h4", name: "PPF and EPF", source: "Excel tracker", asOf: "2026-12-10", paise: R(360000) },
] as const;
export const ASSETS = HOLDINGS.reduce((a, h) => a + h.paise, 0);
export const LOANS = R(570000);
export const NET_WORTH = ASSETS - LOANS;

export const TXNS = [
  { id: "t1", payee: "Aarav Stores", categoryLabel: "Groceries", day: "2026-12-15", amountPaise: 124050, direction: "debit" as const, accountLast4: "1234", icon: "receipt_long" as const },
  { id: "t2", payee: "Salary credit", categoryLabel: "Income", day: "2026-12-01", amountPaise: INCOME, direction: "credit" as const, accountLast4: "1234", icon: "payments" as const },
  { id: "t3", payee: "Cafe Mira", categoryLabel: "Eating out", day: "2026-12-14", amountPaise: R(480), direction: "debit" as const, accountLast4: "1234", icon: "restaurant" as const },
  { id: "t4", payee: "Unknown payee", categoryLabel: "Needs a label", day: "2026-12-13", amountPaise: R(2100), direction: "debit" as const, accountLast4: "1234", icon: "receipt_long" as const, needsReview: true },
];

export const DUES = [
  { id: "d1", name: "Home loan EMI", sub: "xx1234", paise: R(18500), days: 3, icon: "real_estate_agent" as const },
  { id: "d2", name: "Electricity bill", sub: "Bill", paise: R(2400), days: 6, icon: "bolt" as const },
  { id: "d3", name: "Video streaming", sub: "Subscription", paise: R(649), days: -1, icon: "subscriptions" as const },
];

export const TABS = [
  { id: "home", label: "Home", icon: "home" },
  { id: "activity", label: "Activity", icon: "receipt_long" },
  { id: "recurring", label: "Recurring", icon: "event_repeat" },
  { id: "wealth", label: "Wealth", icon: "trending_up" },
  { id: "alerts", label: "Alerts", icon: "notifications" },
] as const;
