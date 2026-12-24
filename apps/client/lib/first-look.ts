import type { SqlDb } from "@arthashastra/core/src/db/types";
import { monthOf } from "@arthashastra/core/src/views/index";

export interface FirstLook {
  payments: number;
  accounts: number;
  months: number;
  /** Nothing recorded yet, from any source: payments, cash, holdings, other assets or loans. */
  nothing: boolean;
}

const count = (db: SqlDb, table: "transactions" | "accounts" | "holdings" | "loans" | "other_assets"): number => db.all<{ n: number }>(`SELECT count(*) AS n FROM ${table} WHERE deleted = 0`)[0]?.n ?? 0;

/** What the first source brought in. */
export function firstLook(db: SqlDb): FirstLook {
  const payments = count(db, "transactions");
  const days = db.all<{ at: string }>("SELECT DISTINCT occurred_at AS at FROM transactions WHERE deleted = 0");
  return {
    payments,
    accounts: count(db, "accounts"),
    months: new Set(days.map((d) => monthOf(d.at))).size,
    nothing: payments === 0 && count(db, "holdings") === 0 && count(db, "loans") === 0 && count(db, "other_assets") === 0,
  };
}
