/**
 * validate: checks that the numbers add up and raises alerts, never changes data
 * (docs/06 V1, V6, V7, V8; docs/05 agent 4; AC8.1).
 */
import type { SqlDb, SqlValue } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { raiseAlert } from "./alerts";
import { dayDiff, median } from "./days";
import { istDay } from "./ledger";

export interface ValidateEnv {
  db: SqlDb;
  engine: SyncEngine;
}

type Row = Record<string, SqlValue>;

const signed = (t: Row): number => (t["direction"] === "credit" ? 1 : -1) * Number(t["amount_paise"]);

/**
 * V1: per account, in time order, the balance after a payment is the balance before it plus
 * the amounts in between. Payments at the same instant cannot be ordered, so they are checked as
 * one group. A break raises a "transaction may be missing" alert on the first payment after it.
 */
export async function checkBalances(env: ValidateEnv, now: number): Promise<number> {
  let raised = 0;
  const accounts = env.db.all<{ account_id: string }>(
    "SELECT DISTINCT account_id FROM transactions WHERE deleted = 0 AND account_id IS NOT NULL AND balance_after_paise IS NOT NULL",
  );
  for (const { account_id: account } of accounts) {
    const rows = env.db.all<Row>(
      "SELECT * FROM transactions WHERE deleted = 0 AND account_id = ? AND status != 'excluded' ORDER BY datetime(occurred_at), id",
      [account],
    );
    const groups: Row[][] = [];
    for (const r of rows) {
      const g = groups[groups.length - 1];
      if (g && Date.parse(String(g[0]!["occurred_at"])) === Date.parse(String(r["occurred_at"]))) g.push(r);
      else groups.push([r]);
    }
    let anchor: number | null = null;
    let carried = 0; // net of payments since the anchor that state no balance
    for (const g of groups) {
      const net = g.reduce((sum, t) => sum + signed(t), 0);
      const stated = g.filter((t) => t["balance_after_paise"] !== null).map((t) => Number(t["balance_after_paise"]));
      if (stated.length === 0) {
        carried += net;
        continue;
      }
      const expected: number | null = anchor === null ? null : anchor + carried + net;
      if (expected !== null && !stated.includes(expected)) {
        const found = stated[stated.length - 1]!;
        const first = g.find((t) => t["balance_after_paise"] !== null)!;
        const ok = await raiseAlert(env, {
          key: `balance_gap:${String(first["id"])}`,
          kind: "balance_gap",
          refTable: "transactions",
          refId: String(first["id"]),
          dueAt: new Date(now).toISOString(),
          payload: { account_id: account, expected_paise: expected, found_paise: found, gap_paise: found - expected },
        });
        if (ok) raised += 1;
      }
      anchor = expected !== null && stated.includes(expected) ? expected : stated[stated.length - 1]!;
      carried = 0;
    }
  }
  return raised;
}

const WINDOW_DAYS = 90;
const RECENT_DAYS = 7;
export const UNUSUAL_FACTOR = 3;
export const MIN_HISTORY = 5;

/** V7: a payment of more than three times the usual of its category, in the last week. */
export async function checkUnusualSpend(env: ValidateEnv, now: number): Promise<number> {
  const today = istDay(new Date(now).toISOString());
  let raised = 0;
  const recent = env.db.all<Row>(
    "SELECT * FROM transactions WHERE deleted = 0 AND direction = 'debit' AND flow_type = 'spending' AND category_id IS NOT NULL AND status NOT IN ('excluded','needs_review')",
  );
  for (const t of recent) {
    const day = istDay(String(t["occurred_at"]));
    if (dayDiff(today, day) > RECENT_DAYS || dayDiff(today, day) < 0) continue;
    const history = recent
      .filter((o) => o["category_id"] === t["category_id"] && o["id"] !== t["id"])
      .filter((o) => {
        const gap = dayDiff(day, istDay(String(o["occurred_at"])));
        return gap > 0 && gap <= WINDOW_DAYS;
      })
      .map((o) => Number(o["amount_paise"]));
    if (history.length < MIN_HISTORY) continue;
    if (Number(t["amount_paise"]) > UNUSUAL_FACTOR * median(history)) {
      const ok = await raiseAlert(env, {
        key: `unusual:${String(t["id"])}`,
        kind: "unusual_spend",
        refTable: "transactions",
        refId: String(t["id"]),
        dueAt: new Date(now).toISOString(),
        payload: { amount_paise: Number(t["amount_paise"]), usual_paise: Math.round(median(history)), category_id: String(t["category_id"]) },
      });
      if (ok) raised += 1;
    }
  }
  return raised;
}

/** V6: an EMI paid to a lender differs from the loan record by more than one rupee. */
export async function checkEmis(env: ValidateEnv, now: number): Promise<number> {
  let raised = 0;
  const loans = env.db.all<Row>("SELECT * FROM loans WHERE deleted = 0 AND emi_paise IS NOT NULL");
  const emis = env.db.all<Row>(
    "SELECT t.*, c.normalized AS payee FROM transactions t JOIN counterparties c ON c.id = t.counterparty_id WHERE t.deleted = 0 AND t.flow_type = 'emi' AND t.direction = 'debit'",
  );
  for (const t of emis) {
    const loan = loans.find((l) => String(t["payee"]).includes(String(l["lender"]).toUpperCase()));
    if (!loan) continue;
    const paid = Number(t["amount_paise"]);
    const expected = Number(loan["emi_paise"]);
    if (Math.abs(paid - expected) <= 100) continue;
    const ok = await raiseAlert(env, {
      key: `emi_mismatch:${String(t["id"])}`,
      kind: "emi_mismatch",
      refTable: "transactions",
      refId: String(t["id"]),
      dueAt: new Date(now).toISOString(),
      payload: { loan_id: String(loan["id"]), paid_paise: paid, expected_paise: expected },
    });
    if (ok) raised += 1;
  }
  return raised;
}

/** V8: no salary credit by the usual day of the month plus three. The usual day is the median
 * of earlier salary credits (at least two months of them). */
export async function checkSalary(env: ValidateEnv, now: number): Promise<number> {
  const today = istDay(new Date(now).toISOString());
  const month = today.slice(0, 7);
  const credits = env.db
    .all<Row>("SELECT occurred_at FROM transactions WHERE deleted = 0 AND direction = 'credit' AND category_id = 'cat:income.salary'")
    .map((t) => istDay(String(t["occurred_at"])));
  const earlier = credits.filter((d) => d.slice(0, 7) < month);
  if (new Set(earlier.map((d) => d.slice(0, 7))).size < 2) return 0;
  if (credits.some((d) => d.slice(0, 7) === month)) return 0;
  const usual = median(earlier.map((d) => Number(d.slice(8, 10))));
  if (Number(today.slice(8, 10)) <= usual + 3) return 0;
  const ok = await raiseAlert(env, {
    key: `salary_missing:${month}`,
    kind: "salary_missing",
    dueAt: new Date(now).toISOString(),
    payload: { month: Number(month.replace("-", "")), usual_day: Math.round(usual) },
  });
  return ok ? 1 : 0;
}

/** All validation rules. Returns how many new alerts were raised. */
export async function validate(env: ValidateEnv, now: number): Promise<number> {
  return (await checkBalances(env, now)) + (await checkUnusualSpend(env, now)) + (await checkEmis(env, now)) + (await checkSalary(env, now));
}
