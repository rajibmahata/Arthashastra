/**
 * returns: money that came back is not income (CR-079).
 *
 *   - A payment that failed or was returned: the same amount, on the same account, from the same payee (or with the same
 *     reference) within 3 days after it was sent. Banks often do not write the word refund. Each payment is returned once.
 *   - Money you labelled as lent: what the same person sends back, up to what is still out, is the return of it.
 *
 * Only credits without a label are touched, so your own label and every rule come first.
 */
import type { SqlDb, SqlValue } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { LENDING } from "../views/flow";
import { setLabel } from "./label";

export const RETURNED_RULE = "refund.returned";
export const LENT_BACK_RULE = "transfer_person.lent_back";
const RETURN_WINDOW_MS = 3 * 24 * 60 * 60 * 1000;

interface Env {
  db: SqlDb;
  engine: SyncEngine;
}
type Row = Record<string, SqlValue>;

const open = (db: SqlDb): Row[] =>
  db.all<Row>(
    `SELECT id, account_id, counterparty_id, ref_no, amount_paise, occurred_at FROM transactions
      WHERE deleted = 0 AND direction = 'credit' AND category_id IS NULL AND status IN ('auto','needs_review') AND paired_with IS NULL
      ORDER BY datetime(occurred_at), id`,
  );

/** Lent money that came back. Run before labelReturned and before the general labels. */
export async function labelLentBack(env: Env): Promise<number> {
  const lent = env.db.all<Row>(`SELECT counterparty_id, direction, amount_paise, occurred_at FROM transactions WHERE deleted = 0 AND status != 'excluded' AND category_id = '${LENDING}' AND counterparty_id IS NOT NULL`);
  if (lent.length === 0) return 0;
  let n = 0;
  const back = new Map<string, number>();
  for (const r of lent) if (r["direction"] === "credit") back.set(String(r["counterparty_id"]), (back.get(String(r["counterparty_id"])) ?? 0) + Number(r["amount_paise"]));
  for (const c of open(env.db)) {
    if (typeof c["counterparty_id"] !== "string") continue;
    const at = Date.parse(String(c["occurred_at"]));
    const out = lent.filter((l) => l["direction"] === "debit" && l["counterparty_id"] === c["counterparty_id"] && Date.parse(String(l["occurred_at"])) <= at).reduce((a, l) => a + Number(l["amount_paise"]), 0);
    const got = back.get(c["counterparty_id"]) ?? 0;
    if (Number(c["amount_paise"]) > out - got) continue;
    await setLabel(env, String(c["id"]), "transfer_person.lending", LENT_BACK_RULE, 0.9, "rule", "auto");
    back.set(c["counterparty_id"], got + Number(c["amount_paise"]));
    n += 1;
  }
  return n;
}

/** Payments that came back without the word refund. */
export async function labelReturned(env: Env): Promise<number> {
  let n = 0;
  const used = new Set<string>();
  // A return found on an earlier run still uses up its payment.
  const earlier = env.db.all<Row>("SELECT id, account_id, counterparty_id, ref_no, amount_paise, occurred_at FROM transactions WHERE deleted = 0 AND rule_id = ? ORDER BY datetime(occurred_at), id", [RETURNED_RULE]);
  const debits = new Map<string, Row[]>(); // by account and amount, the latest first
  const key = (r: Row): string => `${String(r["account_id"])}|${String(r["amount_paise"])}`;
  for (const d of env.db.all<Row>("SELECT id, account_id, counterparty_id, ref_no, amount_paise, occurred_at FROM transactions WHERE deleted = 0 AND direction = 'debit' AND status != 'excluded' AND account_id IS NOT NULL AND COALESCE(flow_type, '') != 'own_move' ORDER BY datetime(occurred_at) DESC, id")) {
    const same = debits.get(key(d));
    if (same) same.push(d);
    else debits.set(key(d), [d]);
  }
  const fresh = new Set(open(env.db).map((r) => r["id"]));
  for (const c of [...earlier, ...open(env.db)]) {
    if (c["account_id"] === null || (c["counterparty_id"] === null && c["ref_no"] === null)) continue;
    const at = Date.parse(String(c["occurred_at"]));
    const sent = (debits.get(key(c)) ?? [])
      .filter((d) => (c["counterparty_id"] !== null && d["counterparty_id"] === c["counterparty_id"]) || (c["ref_no"] !== null && d["ref_no"] === c["ref_no"]))
      .find((d) => {
        const gap = at - Date.parse(String(d["occurred_at"]));
        return !used.has(String(d["id"])) && gap >= 0 && gap <= RETURN_WINDOW_MS;
      });
    if (!sent) continue;
    used.add(String(sent["id"]));
    if (!fresh.has(c["id"] ?? null)) continue;
    await setLabel(env, String(c["id"]), "refund.reversal", RETURNED_RULE, 0.85, "rule", "auto");
    n += 1;
  }
  return n;
}
