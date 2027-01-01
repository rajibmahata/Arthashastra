/**
 * regular shops: where you buy daily needs every month, such as the chicken shop, milk or groceries (CR-094, decision 032).
 *
 * They are not commitments (recurring.ts leaves them out): they have no due date and give no reminder. Recurring shows what
 * a month there usually costs. A shop is regular when you paid it in each of the last 3 full months, or when you said that
 * a repeating payment is for daily needs. Reads only; your choice is the settings row recurring:shop:<payee id>.
 */
import type { SqlDb } from "../db/types";
import { CARD_BILL_SPENT, MONEY_OUT } from "../views/flow";
import { isNamelessAutopay } from "./autopay-key";
import { addMonths } from "./days";
import { istDay } from "./ledger";
import { DAILY_CATEGORIES, purposeOfCategory, sideOf, type Purpose, type Side } from "./purposes";
import { allRecurringEdits } from "./recurring";

const MONTHS_BACK = 3;
export const SHOP = "shop:";
export const isShopId = (id: string): boolean => id.startsWith(SHOP);

export interface ShopMonth {
  /** "2026-11" */
  month: string;
  paise: number;
  /** Days you paid there. */
  visits: number;
}

export interface RegularShop {
  /** "shop:<payee id>" */
  id: string;
  name: string;
  purpose: Purpose;
  side: Side;
  /** The average of the full months, in round tens. */
  monthlyPaise: number;
  /** Visits in a usual month. */
  visits: number;
  /** The last full months, newest first. */
  months: ShopMonth[];
  thisMonth: ShopMonth;
  /** The payments of these months, newest first. */
  payments: { id: string; day: string; amountPaise: number }[];
  stopped: boolean;
}

/** In round tens, as the note about a weekly shop says it. */
const toTen = (paise: number): number => (paise < 10_000 ? Math.round(paise) : Math.round(paise / 1000) * 1000);

interface ShopRow {
  id: string;
  payee: string;
  name: string;
  alias: string | null;
  normalized: string;
  occurred_at: string;
  amount_paise: number;
  category_id: string | null;
  [key: string]: string | number | null;
}

/** Every regular shop, the largest first, the ones you stopped included. */
export function regularShops(db: SqlDb, now: number, only?: string): RegularShop[] {
  const today = istDay(new Date(now).toISOString());
  const thisMonth = today.slice(0, 7);
  const back = (n: number): string => addMonths(`${thisMonth}-01`, -n).slice(0, 7);
  const rows = db.all<ShopRow>(
    `SELECT t.id, t.counterparty_id AS payee, c.name, c.alias, c.normalized, t.occurred_at, t.amount_paise, t.category_id
       FROM transactions t JOIN counterparties c ON c.id = t.counterparty_id
      WHERE ${MONEY_OUT} AND t.direction = 'debit' AND t.recurring_id IS NULL AND COALESCE(t.flow_type, '') != 'emi' AND t.source != 'move_fee'
        AND COALESCE(t.category_id, '') != '${CARD_BILL_SPENT}' AND datetime(t.occurred_at) >= datetime(?) ${only === undefined ? "" : "AND t.counterparty_id = ?"}
      ORDER BY datetime(t.occurred_at) DESC, t.id DESC`,
    [`${back(MONTHS_BACK)}-01T00:00:00+05:30`, ...(only === undefined ? [] : [only.slice(SHOP.length)])],
  );
  const byPayee = new Map<string, ShopRow[]>();
  for (const r of rows) {
    if (isNamelessAutopay(r.normalized) || istDay(r.occurred_at) > today) continue;
    const list = byPayee.get(r.payee);
    if (list) list.push(r);
    else byPayee.set(r.payee, [r]);
  }
  const edits = allRecurringEdits(db);
  const out: RegularShop[] = [];
  for (const [payee, list] of byPayee) {
    const id = SHOP + payee;
    const edit = edits.get(id);
    const category = list.find((r) => r.category_id !== null)?.category_id ?? null;
    const payments = list.map((r) => ({ id: r.id, day: istDay(r.occurred_at), amountPaise: r.amount_paise }));
    const cost = (month: string): ShopMonth => {
      const mine = payments.filter((p) => p.day.slice(0, 7) === month);
      return { month, paise: mine.reduce((a, p) => a + p.amountPaise, 0), visits: new Set(mine.map((p) => p.day)).size };
    };
    const full = [1, 2, 3].map((n) => cost(back(n)));
    const daily = category !== null && (DAILY_CATEGORIES as readonly string[]).includes(category);
    if (!edit?.manual && !edit?.stopped && !(daily && full.every((m) => m.visits > 0))) continue;
    // A month counts when it was seen from its first week, or the average would be too low.
    const first = payments[payments.length - 1]!.day;
    const seen = full.filter((m) => first <= `${m.month}-07`);
    const usual = seen.length > 0 ? seen : [...full, cost(thisMonth)].filter((m) => m.visits > 0);
    const average = (of: (m: ShopMonth) => number): number => usual.reduce((a, m) => a + of(m), 0) / usual.length;
    const purpose = purposeOfCategory(category) ?? "daily";
    out.push({
      id,
      name: list[0]!.alias || list[0]!.name,
      purpose,
      side: sideOf(purpose),
      monthlyPaise: toTen(average((m) => m.paise)),
      visits: Math.max(1, Math.round(average((m) => m.visits))),
      months: full,
      thisMonth: cost(thisMonth),
      payments,
      stopped: edit?.stopped === true,
    });
  }
  return out.sort((a, b) => b.monthlyPaise - a.monthlyPaise || (a.id < b.id ? -1 : 1));
}
