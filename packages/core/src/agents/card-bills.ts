/**
 * card-bills: paying your credit card bill, or putting money in your wallet, moves money you already have (CR-079).
 *
 * The purchases on the card are the spending, so the bill must not be counted again. The payment is known by its words
 * ("CREDIT CARD BILL", "CC PAYMENT", CRED), by the last 4 digits of a card of yours, or, in own-moves, by the same
 * amount arriving on the card. This only holds when the card is in the app: with no card there, its purchases are not
 * counted, so the bill stays as spending (also when the card is deleted later). A bare CARD is not enough, because a metro,
 * gift or PAN card is not a credit card: it needs the digits or the bank of a card of yours. A payment that names the digits of a card that is not yours stays as it is.
 *
 * Runs after the general labels and only on payments nothing else could label.
 */
import type { SqlDb } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { setLabel } from "./label";
import { clearLabel } from "./label-clear";

export const CARD_BILL_RULE = "own_move.card_bill_words";
export const WALLET_RULE = "own_move.wallet_words";

const CARD_WORDS = /\bCREDIT ?CARDS?\b|\bCC[ -]*(BILL|PAYMENT|PYMT|PMT|PAY|AUTOPAY|AUTO DEBIT|DUES?|REPAYMENT)\b|\b(BILL|PAYMENT|AUTOPAY|DUES?)( (OF|FOR|TO))? CC\b/;
const BARE_CARD = /\b(CC|CARDS?)[ -]*(BILL|PAYMENT|PYMT|PMT|PAY|AUTOPAY|AUTO DEBIT|DUES?|REPAYMENT)\b|\b(BILL|PAYMENT|AUTOPAY|DUES?)( (OF|FOR|TO))? (CC|CARDS?)\b/;
/** Apps made for paying card bills. */
const CARD_APPS = /^CRED( CLUB)?$|\bCRED (CLUB|APP|CC)\b|\bCRED\.CLUB\b|\bCRED@/;
const WALLET_WORDS = /\bWALLET\b/;

type CardRow = {
  id: string;
  institution: string;
  last4: string | null;
};

const firstWord = (institution: string): string => institution.toUpperCase().split(/\s+/)[0] ?? "";
const cards = (db: SqlDb): CardRow[] => db.all<CardRow>("SELECT id, institution, last4 FROM accounts WHERE deleted = 0 AND is_own = 1 AND kind = 'card' ORDER BY id");

const digitsOf = (name: string): string[] => [...name.matchAll(/(?<![0-9])(?:[X*]+)?([0-9]{4})(?![0-9])/g)].map((m) => m[1]!);

/** The card of yours a bill was paid for: by its digits, by its bank, or because you have only one. Null when unknown. */
export function billedCard(db: SqlDb, name: string | null, all: CardRow[] = cards(db)): string | null {
  const text = (name ?? "").toUpperCase();
  const digits = digitsOf(text);
  if (digits.length > 0) return all.find((c) => c.last4 !== null && digits.includes(c.last4))?.id ?? null;
  const words = text.split(/[^A-Z]+/);
  const bank = all.filter((c) => words.includes(firstWord(c.institution)));
  if (bank.length === 1) return bank[0]!.id;
  return all.length === 1 ? all[0]!.id : null;
}

/** Whether the name says it pays the bill of a card in the app. */
function isBill(name: string, all: CardRow[]): boolean {
  if (all.length === 0) return false;
  const digits = digitsOf(name);
  const byDigits = all.some((c) => c.last4 !== null && digits.includes(c.last4));
  if (digits.length > 0 && !byDigits) return false;
  if (CARD_WORDS.test(name) || CARD_APPS.test(name)) return true;
  const words = name.split(/[^A-Z]+/);
  return BARE_CARD.test(name) && (byDigits || all.some((c) => words.includes(firstWord(c.institution))));
}

export async function labelCardBills(env: { db: SqlDb; engine: SyncEngine }): Promise<number> {
  const all = cards(env.db);
  const wallets = env.db.all("SELECT 1 FROM accounts WHERE deleted = 0 AND is_own = 1 AND kind = 'wallet' AND NOT (institution = 'Cash' AND source = 'manual') LIMIT 1").length > 0;
  // The card or the wallet is gone: what was paid to it is ordinary spending again.
  for (const r of env.db.all<{ id: string; rule_id: string; name: string | null }>("SELECT t.id, t.rule_id, c.normalized AS name FROM transactions t LEFT JOIN counterparties c ON c.id = t.counterparty_id WHERE t.deleted = 0 AND t.rule_id IN (?, ?) AND t.paired_with IS NULL", [CARD_BILL_RULE, WALLET_RULE])) {
    if (r.rule_id === WALLET_RULE ? !wallets : !isBill(r.name ?? "", all)) await clearLabel(env.engine, r.id);
  }
  if (all.length === 0 && !wallets) return 0;
  const rows = env.db.all<{ id: string; name: string }>(
    `SELECT t.id, c.normalized AS name FROM transactions t JOIN counterparties c ON c.id = t.counterparty_id
       LEFT JOIN accounts a ON a.id = t.account_id AND a.deleted = 0
      WHERE t.deleted = 0 AND t.direction = 'debit' AND t.category_id IS NULL AND t.status IN ('auto','needs_review')
        AND t.paired_with IS NULL AND COALESCE(a.kind, 'bank') = 'bank' AND COALESCE(t.mode, '') NOT IN ('card','atm','cash')`,
  );
  let n = 0;
  for (const r of rows) {
    if (isBill(r.name, all)) await setLabel(env, r.id, "own_move.credit_card_bill", CARD_BILL_RULE, !CARD_APPS.test(r.name) ? 0.95 : 0.85, "rule", "auto");
    else if (wallets && WALLET_WORDS.test(r.name)) await setLabel(env, r.id, "own_move.wallet_top_up", WALLET_RULE, 0.85, "rule", "auto");
    else continue;
    n += 1;
  }
  return n;
}

export interface CardOwed {
  /** What is owed now, never below zero. */
  owedPaise: number;
  /** The day you told the app what was owed, or null when it is only worked out from the payments the app knows. */
  setAt: string | null;
}

/**
 * What is owed on one card. From the figure you set, plus purchases after it, less what was paid. Without one it is
 * worked out from the first payment the app knows; a bill that pays for purchases older than that brings it to zero,
 * not below. A bill paid from your bank counts even when the card sent no message about it.
 */
export function cardOwed(db: SqlDb, cardId: string, set: { paise: number; at: string } | null): CardOwed {
  const all = cards(db);
  const own = db.all<{ at: string; n: number }>(
    `SELECT occurred_at AS at, CASE direction WHEN 'debit' THEN amount_paise ELSE -amount_paise END AS n FROM transactions
      WHERE deleted = 0 AND status != 'excluded' AND account_id = ?`,
    [cardId],
  );
  const bills = db
    .all<{ at: string; n: number; name: string | null }>(
      `SELECT t.occurred_at AS at, -t.amount_paise AS n, c.normalized AS name FROM transactions t LEFT JOIN accounts a ON a.id = t.account_id
         LEFT JOIN counterparties c ON c.id = t.counterparty_id
        WHERE t.deleted = 0 AND t.status != 'excluded' AND t.direction = 'debit' AND t.category_id = 'cat:own_move.credit_card_bill'
          AND COALESCE(t.paired_with, '-') = '-' AND COALESCE(a.kind, 'bank') != 'card'`,
    )
    .filter((b) => billedCard(db, b.name, all) === cardId);
  const from = set ? Date.parse(set.at) : -Infinity;
  let owed = set ? set.paise : 0;
  for (const m of [...own, ...bills].map((x) => ({ at: Date.parse(x.at), n: x.n })).sort((a, b) => a.at - b.at)) {
    if (m.at <= from) continue;
    owed = set ? owed + m.n : Math.max(0, owed + m.n);
  }
  return { owedPaise: Math.max(0, owed), setAt: set?.at ?? null };
}
