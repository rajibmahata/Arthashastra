/**
 * payment-list: your own list of payments (an expense sheet, a notes export) becomes payments in the app (CR-063).
 *
 * A list and the bank often report the same payment. A listed payment that the app already has (same amount and side, the
 * same day or a day either side) is linked to it and not counted again; it only gives its category when the payment has
 * none. The rest are recorded without an account, because a list does not say it. A bank message or statement line that
 * arrives later takes the place of the listed one (ledger.ts mergeListed).
 */
import { sha256Hex } from "../crypto/index";
import type { SqlDb } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { cardBillCategory } from "./card-bills";
import { ensureCategories, setLabel, isCardBill } from "./label";
import { counterpartyFor, istDay, LIST_SOURCE, onlyListed, samePayments } from "./ledger";
import type { FileRequest, PaymentLineIn, ProcessApi } from "./process-api";

export const LIST_RULE = "import.category";

export interface PaymentListEnv {
  db: SqlDb;
  engine: SyncEngine;
  api: ProcessApi;
}

export interface PaymentListReport {
  lines: number;
  created: number;
  /** Payments the app had from a bank message, a statement or by hand. */
  matched: number;
  /** Lines of a list you imported before. */
  known: number;
  periodFrom: string;
  periodTo: string;
}

const identity = (l: PaymentLineIn): string => JSON.stringify([l.occurred_at.slice(0, 10), l.amount_paise, l.direction, l.narration.toUpperCase().split(/\s+/).join(" ")]);

/** Import a list. Safe to repeat: a longer version of the same list only adds its new lines. */
export async function importPaymentList(env: PaymentListEnv, req: FileRequest): Promise<PaymentListReport> {
  const result = await env.api.payments(req);
  await ensureCategories(env);
  const report: PaymentListReport = { lines: result.lines.length, created: 0, matched: 0, known: 0, periodFrom: result.period_from, periodTo: result.period_to };
  const seen = new Map<string, number>();
  const fresh: { line: PaymentLineIn; hash: string }[] = [];
  const used = new Set<string>(); // each payment stands for one line of the list at most
  for (const line of result.lines) {
    const key = identity(line);
    const nth = (seen.get(key) ?? 0) + 1;
    seen.set(key, nth);
    const hash = await sha256Hex(`list\n${key}\n${nth}`);
    const known = env.db.all<{ id: string }>("SELECT transaction_id AS id FROM transaction_sources WHERE deleted = 0 AND source_hash = ? LIMIT 1", [hash])[0];
    if (known) {
      used.add(known.id);
      report.known += 1;
    } else fresh.push({ line, hash });
  }
  for (const { line, hash } of fresh) {
    const same = samePayments(env, line.amount_paise, line.direction, istDay(line.occurred_at), (s) => !onlyListed(s)).find((t) => !used.has(t.id));
    const id =
      same?.id ??
      (await env.engine.upsert("transactions", {
        account_id: null,
        counterparty_id: await counterpartyFor(env, line.counterparty_raw),
        occurred_at: line.occurred_at,
        amount_paise: line.amount_paise,
        direction: line.direction,
        mode: line.mode,
        ref_no: null,
        balance_after_paise: null,
        status: "auto",
        source: LIST_SOURCE,
        source_hash: hash,
        codes: JSON.stringify(line.codes),
      }));
    used.add(id);
    await env.engine.upsert("transaction_sources", { transaction_id: id, source: LIST_SOURCE, source_hash: hash });
    if (line.category_key !== null && (!same || same["category_id"] === null)) await setLabel(env, id, isCardBill(line.category_key) ? cardBillCategory(env.db, id) : line.category_key, LIST_RULE, 0.9, "rule", "auto");
    if (same) report.matched += 1;
    else report.created += 1;
  }
  return report;
}
