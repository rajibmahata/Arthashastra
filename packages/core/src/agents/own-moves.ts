/**
 * own-moves: money moved between two of your own accounts is balance management, not spending or income (CR-025, CR-079).
 *
 * How two legs are matched, strongest proof first:
 *   1. the same reference number (UTR or RRN) and amount within 5 days, also when the app does not know the account of
 *      one of them;
 *   2. the same amount on two own accounts within two days, or four when a weekend lies between. Several equal moves
 *      between the same two accounts are matched in time order. A leg you or your own name marked may wait 5 days;
 *   3. a bank transfer that arrived a small fee short. The fee alone is spending (a row of its own, without an account,
 *      so no balance is touched twice).
 * Without a reference nothing is matched when a leg names a shop or another person: that is a coincidence of amounts,
 * and the debit goes to the review queue so you can say. The same when more than one match is possible. A credit
 * labelled as income or refund is never paired. A label you set by hand is never changed.
 *
 * "Account ending 5678" on a debit is proof of where the money went when 5678 is your account, and of someone else when it
 * is not. A payment known to be a move also takes a credit from a UPI ID the app does not know, when it came within 30
 * minutes and nothing else fits. One credit told by two messages is counted once: the one that is not part of the move is
 * marked as a duplicate, which you can take back (CR-092).
 *
 * Only one bank may tell the app about a move. You can then say which account the other side was: that side is written
 * as a mirror (source "mirror"), so both balances move. The real record takes its place when it arrives (ledger.ts).
 *
 * Unpairing a wrong match writes "-" on both legs, so it is never made again.
 */
import type { SqlDb, SqlValue } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { CARD_BILL_SPENT, LENDING } from "../views/flow";
import { categoryId, setLabel } from "./label";
import { isOwnName, ownNames } from "./own-name";

import { clearLabel, UNLABELLED } from "./label-clear";
import { flagDuplicate, saidBothReal } from "./duplicates";
import { accountTail, isHandle, namesNobody } from "./names";

const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_MS = 2 * DAY_MS;
const WEEKEND_WINDOW_MS = 4 * DAY_MS;
export const REF_WINDOW_MS = 5 * DAY_MS;
/** Two messages about one credit, or the two sides of one move, come this close. */
const SOON_MS = 30 * 60 * 1000;
const SELF = "own_move.self_transfer";
export const PAIR_RULE = "own_move.pair";
export const REF_RULE = "own_move.reference";
export const FEE_PAIR_RULE = "own_move.pair_less_fee";
/** You said what the other side was. */
export const YOU_RULE = "own_move.you";
export const FEE_RULE = "own_move.fee";
/** On a duplicate: another message about the credit of a move. */
export const TOLD_TWICE_RULE = "own_move.told_twice";
export const NOT_OWN = "-";
/** A side of a move that you named and no bank has reported yet. */
export const MIRROR_SOURCE = "mirror";
/** The bank fee inside a move. */
export const FEE_SOURCE = "move_fee";
/** A transfer fee with tax is far below this. A larger difference is not a fee. */
export const MAX_FEE_PAISE = 60_00;
const FEE_SHARE = 50; // at most one part in 50 of the amount
const FEE_MODES = new Set(["imps", "neft", "rtgs", "internal", "cheque"]);

export interface OwnMoveEnv {
  db: SqlDb;
  engine: SyncEngine;
}

export interface OwnMoveReport {
  paired: number;
  /** Debits the app cannot decide about: left for you to look at. */
  ambiguous: number;
}

interface Leg {
  id: string;
  accountId: string | null;
  accountKind: string | null;
  amount: number;
  at: number;
  flow: string | null;
  category: string | null;
  labelSource: string | null;
  status: string;
  mode: string;
  ref: string | null;
  rule: string | null;
  /** Normalised payee or payer, or null. */
  name: string | null;
  balance: number | null;
}

type Row = Record<string, SqlValue>;
const text = (v: SqlValue | undefined): string | null => (typeof v === "string" && v ? v : null);

const LEG = `SELECT t.id, t.account_id, a.kind AS akind, t.amount_paise, t.occurred_at, t.flow_type, t.category_id, t.label_source, t.status, t.mode, t.ref_no, t.rule_id, t.balance_after_paise, c.normalized AS cname
       FROM transactions t LEFT JOIN accounts a ON a.id = t.account_id AND a.deleted = 0
       LEFT JOIN counterparties c ON c.id = t.counterparty_id AND c.deleted = 0
      WHERE t.deleted = 0 AND t.paired_with IS NULL AND t.status != 'excluded' AND (a.id IS NULL OR a.is_own = 1)`;

const toLeg = (r: Row): Leg => ({
  id: String(r["id"]),
  accountId: text(r["akind"]) ? text(r["account_id"]) : null,
  accountKind: text(r["akind"]),
  amount: Number(r["amount_paise"]),
  at: Date.parse(String(r["occurred_at"])),
  flow: text(r["flow_type"]),
  category: text(r["category_id"]),
  labelSource: text(r["label_source"]),
  status: String(r["status"]),
  mode: String(r["mode"] ?? "other"),
  ref: text(r["ref_no"])?.toUpperCase() ?? null,
  rule: text(r["rule_id"]),
  name: text(r["cname"]),
  balance: typeof r["balance_after_paise"] === "number" ? r["balance_after_paise"] : null,
});

function legs(db: SqlDb, direction: "debit" | "credit"): Leg[] {
  return db
    .all<Row>(
      `${LEG} AND t.direction = ? AND (t.label_source IS NOT 'user' OR t.flow_type = 'own_move' OR t.category_id = '${CARD_BILL_SPENT}')
        AND COALESCE(t.flow_type, '') != 'refund' AND COALESCE(t.category_id, '') != '${LENDING}' AND t.source != '${FEE_SOURCE}'
        AND NOT (t.direction = 'credit' AND COALESCE(t.flow_type, '') = 'income' AND NOT (t.label_source = 'ml' AND t.category_id != 'cat:income.salary'))
      ORDER BY datetime(t.occurred_at), t.id`,
      [direction],
    )
    .map(toLeg)
    .filter((l) => !Number.isNaN(l.at));
}

/** A Saturday or Sunday (India time) after the first and up to the second. NEFT and cheques wait for the next working day. */
function weekendBetween(a: number, b: number): boolean {
  const IST = 5.5 * 60 * 60 * 1000;
  const last = Math.floor((Math.max(a, b) + IST) / DAY_MS);
  for (let day = Math.floor((Math.min(a, b) + IST) / DAY_MS); day <= last; day++) if ([0, 6].includes(new Date(day * DAY_MS).getUTCDay())) return true;
  return false;
}

/** Cash that left or came, and a purchase with a debit card: its other side is never a payment on another account. */
const isCash = (l: Leg): boolean => ["atm", "cash"].includes(l.mode) || l.category === "cat:spending.cash" || (l.rule ?? "").startsWith("own_move.cash") || (l.mode === "card" && !isMove(l));
/** A card bill that counts as spending is still one payment with two sides (card-bills.ts countBillsOnce). */
const isMove = (l: Leg): boolean => (l.flow === "own_move" && l.category !== null) || l.category === CARD_BILL_SPENT;

function near(a: Leg, b: Leg): boolean {
  if (a.accountId === null || b.accountId === null || a.accountId === b.accountId) return false;
  const gap = Math.abs(a.at - b.at);
  return gap <= WINDOW_MS || (gap <= WEEKEND_WINDOW_MS && weekendBetween(a.at, b.at)) || (gap <= REF_WINDOW_MS && (isMove(a) || isMove(b)));
}

function byAmount(all: Leg[]): Map<number, Leg[]> {
  const out = new Map<number, Leg[]>();
  for (const l of all) {
    const same = out.get(l.amount);
    if (same) same.push(l);
    else out.set(l.amount, [l]);
  }
  return out;
}

const MYSELF = /\b(SELF|OWN (A\/?C|ACC\w*|BANK))\b/;

/** Your bank accounts that are surely yours: you kept them, or a message showed what only the owner is told (a debit, a
 * balance, who paid). The app also adds an account from "credited to A/c XX4444", which may be the account of a payee. */
export function sureAccounts(db: SqlDb): { id: string; last4: string }[] {
  const all = db.all<{ id: string; last4: string; needs_review: number | null }>("SELECT id, last4, needs_review FROM accounts WHERE deleted = 0 AND is_own = 1 AND last4 IS NOT NULL AND kind != 'card'");
  return all.filter(
    (a) =>
      a.needs_review !== 1 ||
      db
        .all<{ direction: string; b: number | null; name: string | null }>(
          `SELECT t.direction, t.balance_after_paise AS b, c.normalized AS name FROM transactions t LEFT JOIN counterparties c ON c.id = t.counterparty_id
            WHERE t.deleted = 0 AND t.account_id = ? AND t.source != '${MIRROR_SOURCE}'`,
          [a.id],
        )
        .some((t) => t.direction === "debit" || t.b !== null || !namesNobody(t.name)),
  );
}

interface Judge {
  /** May the two legs be one move, judged by the names on them? */
  mayBe: (d: Leg, c: Leg) => boolean;
  /** A shop or a person that is not you is named on it. */
  someoneElse: (l: Leg) => boolean;
  /** An account number on either leg does not fit the account of the other one. */
  otherAccount: (d: Leg, c: Leg) => boolean;
}

function nameJudge(db: SqlDb): Judge {
  const mine = ownNames(db);
  const last4 = new Map(sureAccounts(db).map((a) => [a.id, a.last4]));
  const sameEnd = (a: string, b: string): boolean => a.endsWith(b) || b.endsWith(a);
  const points = (l: Leg, other: Leg): boolean => {
    const tail = accountTail(l.name);
    return tail === null || sameEnd(last4.get(other.accountId ?? "") ?? "-", tail);
  };
  const otherAccount = (d: Leg, c: Leg): boolean => !points(d, c) || !points(c, d);
  const banks = db
    .all<{ institution: string }>("SELECT institution FROM accounts WHERE deleted = 0 AND is_own = 1")
    .map((a) => a.institution.toUpperCase().split(/\s+/)[0] ?? "")
    .filter((w) => w.length >= 3);
  const someoneElse = (l: Leg): boolean =>
    l.name !== null && !isMove(l) && !isOwnName(mine, l.name) && !MYSELF.test(l.name) && accountTail(l.name) === null && !namesNobody(l.name, banks);
  const mayBe = (d: Leg, c: Leg): boolean => {
    if (isCash(d) || isCash(c) || otherAccount(d, c)) return false;
    if (isMove(d) && isMove(c)) return true;
    // A listed shop, a loan, an investment, or a purchase on a card.
    if (!isMove(d) && (d.labelSource === "directory" || d.flow === "emi" || d.flow === "investment" || d.accountKind === "card")) return false;
    if (d.name !== null && d.name === c.name) return true; // your name on both sides, before you told the app your name
    return !someoneElse(d) && !someoneElse(c);
  };
  return { mayBe, someoneElse, otherAccount };
}

/** Link a leg to the other one. A leg already labelled as an own move (card bill, wallet top up) keeps its label,
 * and the other leg takes the same label, so both legs always read the same. */
async function link(env: OwnMoveEnv, leg: Leg, other: Leg, rule: string, confidence: number): Promise<void> {
  if (isMove(leg)) {
    await env.engine.upsert("transactions", { id: leg.id, paired_with: other.id });
    return;
  }
  const you = rule === YOU_RULE;
  // "ownership", not "user": you spoke about the other payment. This one follows it, also on your other devices.
  await env.engine.upsert("transactions", {
    id: leg.id,
    paired_with: other.id,
    flow_type: "own_move",
    category_id: other.category === CARD_BILL_SPENT ? categoryId("own_move.credit_card_bill") : isMove(other) ? other.category : categoryId(SELF),
    rule_id: rule,
    confidence,
    label_source: you ? "ownership" : "rule",
    status: you ? "confirmed" : "auto",
  });
}

/** Debits and credits that may belong together, in groups that touch no other group. */
function groups(debits: Leg[], credits: Leg[], fits: (d: Leg, c: Leg) => boolean): { d: Leg[]; c: Leg[] }[] {
  const edges = new Map<Leg, Leg[]>();
  for (const d of debits) {
    for (const c of credits) {
      if (!fits(d, c)) continue;
      edges.set(d, [...(edges.get(d) ?? []), c]);
      edges.set(c, [...(edges.get(c) ?? []), d]);
    }
  }
  const seen = new Set<Leg>();
  const out: { d: Leg[]; c: Leg[] }[] = [];
  const isDebit = new Set(debits);
  for (const start of debits) {
    if (seen.has(start) || !edges.has(start)) continue;
    const found = [start];
    seen.add(start);
    for (let i = 0; i < found.length; i++) for (const n of edges.get(found[i]!) ?? []) if (!seen.has(n)) seen.add(found[found.push(n) - 1]!);
    out.push({ d: found.filter((l) => isDebit.has(l)), c: found.filter((l) => !isDebit.has(l)) });
  }
  return out;
}

const inOrder = (a: Leg, b: Leg): number => a.at - b.at || (a.id < b.id ? -1 : 1);

/** The pairs of a group, or null when it is not clear which belongs to which. As many out of one account as into one
 * other: whichever way they are matched the totals are the same, so the order in time decides. */
function solve(g: { d: Leg[]; c: Leg[] }): [Leg, Leg][] | null {
  const one = (ls: Leg[]): boolean => new Set(ls.map((l) => l.accountId)).size === 1;
  if (g.d.length !== g.c.length || !one(g.d) || !one(g.c)) return null;
  const c = [...g.c].sort(inOrder);
  const pairs = [...g.d].sort(inOrder).map((d, i): [Leg, Leg] => [d, c[i]!]);
  return pairs.every(([d, x]) => near(d, x)) ? pairs : null;
}

const WAYS = new Set(["upi", "imps", "neft", "rtgs", "cheque"]);
const differ = <T>(a: T | null, b: T | null): boolean => a !== null && b !== null && a !== b;

/** Two messages about one credit: the same account and amount, and either the same balance after it, or close together
 * with a reference number in only one of them. Two different references or balances are two payments. */
function sameCredit(a: Leg, b: Leg): boolean {
  if (a.accountId === null || a.accountId !== b.accountId || a.amount !== b.amount || differ(a.ref, b.ref) || differ(a.balance, b.balance)) return false;
  if (a.mode !== b.mode && WAYS.has(a.mode) && WAYS.has(b.mode)) return false; // an IMPS and a NEFT are two payments
  const gap = Math.abs(a.at - b.at);
  return (a.balance !== null && a.balance === b.balance && gap <= DAY_MS) || ((a.ref === null) !== (b.ref === null) && gap <= SOON_MS);
}

/** More credits than debits because one credit was told twice: the group without the extra ones, or null. */
function withoutEchoes(g: { d: Leg[]; c: Leg[] }): { d: Leg[]; c: Leg[] } | null {
  const kept: Leg[] = [];
  // The one with a reference number stays.
  for (const c of [...g.c].sort((a, b) => Number(a.ref === null) - Number(b.ref === null) || inOrder(a, b))) if (!kept.some((k) => sameCredit(k, c))) kept.push(c);
  return kept.length < g.c.length && kept.length === g.d.length ? { d: g.d, c: kept } : null;
}

async function addFee(env: OwnMoveEnv, d: Leg, paise: number): Promise<void> {
  await env.engine.upsert("transactions", {
    id: `fee:${d.id}`,
    account_id: null,
    counterparty_id: null,
    occurred_at: new Date(d.at).toISOString(),
    amount_paise: paise,
    direction: "debit",
    mode: "other",
    status: "auto",
    source: FEE_SOURCE,
    source_hash: `fee:${d.id}`,
    category_id: categoryId("spending.fees_and_charges"),
    flow_type: "spending",
    rule_id: FEE_RULE,
    confidence: 0.9,
    label_source: "rule",
    notes: "Bank fee inside a move between your accounts",
    paired_with: d.id,
    deleted: 0,
  });
}

/** Pair the clear matches. Safe to run again at any time. */
export async function pairOwnMoves(env: OwnMoveEnv): Promise<OwnMoveReport> {
  const debits = legs(env.db, "debit");
  const credits = legs(env.db, "credit");
  const allCredits = byAmount(credits);
  const judge = nameJudge(env.db);
  const { mayBe } = judge;
  const report: OwnMoveReport = { paired: 0, ambiguous: 0 };
  const done = new Set<string>();
  const free = (l: Leg): boolean => !done.has(l.id);
  const pair = async (d: Leg, c: Leg, rule: string, confidence: number): Promise<void> => {
    await link(env, d, c, rule, confidence);
    await link(env, c, d, rule, confidence);
    done.add(d.id).add(c.id);
    report.paired += 1;
  };

  for (const d of debits) {
    if (d.ref === null) continue;
    const same = (allCredits.get(d.amount) ?? []).filter(
      (c) => free(c) && c.ref === d.ref && (c.accountId !== d.accountId) && Math.abs(c.at - d.at) <= REF_WINDOW_MS,
    );
    if (same.length === 1) await pair(d, same[0]!, REF_RULE, 0.99);
  }

  for (const [amount, ds] of byAmount(debits.filter((d) => !isCash(d)))) {
    const cs = allCredits.get(amount);
    if (!cs) continue;
    // Legs already known to be moves are matched among themselves first, then with the rest.
    for (const pass of ["known", "all"] as const) {
      const fits = (d: Leg, c: Leg): boolean => near(d, c) && mayBe(d, c) && (pass === "all" || isMove(d) || isMove(c));
      for (const g of groups(ds.filter(free), cs.filter(free), fits)) {
        const pairs = solve(g) ?? solve(withoutEchoes(g) ?? g);
        if (pairs) for (const [d, c] of pairs) await pair(d, c, PAIR_RULE, 0.95);
        else if (pass === "all") for (const d of g.d) await ask(env, d, report);
      }
    }
    // The same amount, but someone else is named: ask, unless the payment is plainly something else.
    for (const d of ds.filter(free)) {
      if (d.labelSource === "directory" || d.accountKind === "card" || ["emi", "investment", "own_move"].includes(d.flow ?? "")) continue;
      if (cs.some((c) => free(c) && near(d, c) && !mayBe(d, c))) await ask(env, d, report);
    }
  }

  await pairLessFee(env, debits.filter(free), credits.filter(free), mayBe, pair);
  await pairUnknownUpi(debits.filter(free), credits.filter(free), judge, pair);
  await hideEchoes(env, debits.filter(free), credits.filter(free), judge, pair);
  return report;
}

type Pair = (d: Leg, c: Leg, rule: string, confidence: number) => Promise<void>;

/** A debit known to be a move, and within minutes the same amount from a UPI ID the app does not know: that ID is yours.
 * Not with two different references: both sides of one transfer carry the same one, so that is money from someone else. */
async function pairUnknownUpi(debits: Leg[], credits: Leg[], judge: Judge, pair: Pair): Promise<void> {
  const fits = (d: Leg, c: Leg): boolean => d.amount === c.amount && !differ(d.ref, c.ref) && near(d, c) && Math.abs(d.at - c.at) <= SOON_MS && !judge.otherAccount(d, c);
  const known = debits.filter((d) => isMove(d) && !isCash(d) && d.category === categoryId(SELF));
  for (const g of groups(known, credits.filter((c) => isHandle(c.name) && !isCash(c)), fits)) for (const [d, c] of solve(g) ?? []) await pair(d, c, PAIR_RULE, 0.85);
}

/** A credit that is another message about the credit of a move counts once. When the debit it belongs to turns up after all,
 * it was a move of its own and comes back. */
async function hideEchoes(env: OwnMoveEnv, debits: Leg[], credits: Leg[], judge: Judge, pair: Pair): Promise<void> {
  const moves = byAmount(
    env.db
      .all<Row>(`${LEG.replace("t.paired_with IS NULL", "t.paired_with IS NOT NULL AND t.paired_with != '-'")} AND t.direction = 'credit' AND t.flow_type = 'own_move' AND t.source != '${MIRROR_SOURCE}'`)
      .map(toLeg),
  );
  const HIDDEN = `${LEG.replace("t.status != 'excluded'", "t.status = 'excluded'").replace("SELECT t.id", "SELECT t.duplicate_of, t.id")} AND t.direction = 'credit' AND t.rule_id = '${TOLD_TWICE_RULE}' AND t.duplicate_of IS NOT NULL`;
  const told = new Map<string, Leg[]>(); // what already stands for another message about a credit
  for (const r of env.db.all<Row>(HIDDEN)) told.set(String(r["duplicate_of"]), [...(told.get(String(r["duplicate_of"])) ?? []), toLeg(r)]);
  // One other message per credit. A third only when it gives the same balance.
  const another = (k: Leg, e: Leg): boolean => {
    const all = [k, ...(told.get(k.id) ?? [])];
    return !all.some((o) => differ(o.ref, e.ref) || differ(o.balance, e.balance)) && (all.length === 1 ? sameCredit(k, e) : all.some((o) => o.balance !== null && o.balance === e.balance && sameCredit(o, e)));
  };
  for (const e of credits) {
    if (isCash(e) || e.labelSource === "user" || judge.someoneElse(e)) continue;
    const k = (moves.get(e.amount) ?? []).find((m) => m.id !== e.id && another(m, e) && !saidBothReal(env.db, m.id, e.id));
    if (!k) continue;
    told.set(k.id, [...(told.get(k.id) ?? []), e]);
    await flagDuplicate(env, e.id, k.id);
    await env.engine.upsert("transactions", { id: e.id, ...UNLABELLED, status: "excluded", rule_id: TOLD_TWICE_RULE });
  }
  const hidden = env.db.all<Row>(HIDDEN).map(toLeg);
  if (hidden.length === 0) return;
  for (const g of groups(debits, hidden, (d, c) => d.amount === c.amount && Math.abs(d.at - c.at) <= SOON_MS && near(d, c) && judge.mayBe(d, c))) {
    for (const [d, c] of solve(g) ?? []) {
      await env.engine.upsert("transactions", { id: c.id, duplicate_of: null, ...UNLABELLED });
      await pair(d, { ...c, rule: null }, PAIR_RULE, 0.85);
    }
  }
}

async function ask(env: OwnMoveEnv, d: Leg, report: OwnMoveReport): Promise<void> {
  if (d.labelSource === "user" || isMove(d)) return;
  report.ambiguous += 1;
  if (d.status === "auto") await env.engine.upsert("transactions", { id: d.id, status: "needs_review" });
}

const isFee = (d: Leg, c: Leg): boolean => d.amount > c.amount && d.amount - c.amount <= MAX_FEE_PAISE && (d.amount - c.amount) * FEE_SHARE <= d.amount;

async function pairLessFee(env: OwnMoveEnv, debits: Leg[], credits: Leg[], mayBe: (d: Leg, c: Leg) => boolean, pair: Pair): Promise<void> {
  const bucket = (paise: number): number => Math.floor(paise / MAX_FEE_PAISE);
  const near60 = new Map<number, Leg[]>();
  for (const c of credits) near60.set(bucket(c.amount), [...(near60.get(bucket(c.amount)) ?? []), c]);
  const matches = new Map<Leg, Leg[]>();
  const wanted = new Map<Leg, number>();
  for (const d of debits) {
    // Only a bank transfer has a fee. An unlabelled one, or one already known to be a move.
    if (!(isMove(d) || (d.flow === null && FEE_MODES.has(d.mode)))) continue;
    const found = [bucket(d.amount), bucket(d.amount) - 1].flatMap((b) => near60.get(b) ?? []).filter((c) => isFee(d, c) && near(d, c) && mayBe(d, c));
    matches.set(d, found);
    for (const c of found) wanted.set(c, (wanted.get(c) ?? 0) + 1);
  }
  for (const [d, found] of matches) {
    if (found.length !== 1 || wanted.get(found[0]!) !== 1) continue;
    await pair(d, found[0]!, FEE_PAIR_RULE, 0.85);
    await addFee(env, d, d.amount - found[0]!.amount);
  }
}

/** Rows that exist only because of a move of this payment: its fee, and the side you named. */
async function dropHelpers(env: OwnMoveEnv, ids: string[]): Promise<void> {
  for (const id of ids) {
    for (const r of env.db.all<{ id: string }>("SELECT id FROM transactions WHERE deleted = 0 AND paired_with = ? AND source IN (?, ?)", [id, FEE_SOURCE, MIRROR_SOURCE])) await env.engine.remove("transactions", r.id);
  }
}

/** "This is not a move between my accounts": both legs go back to be labelled again, and are never paired. */
export async function unpairOwnMove(env: OwnMoveEnv, transactionId: string): Promise<void> {
  const t = env.engine.get("transactions", transactionId);
  if (!t) return;
  const other = typeof t["paired_with"] === "string" && t["paired_with"] !== NOT_OWN ? t["paired_with"] : null;
  const both = other ? [transactionId, other] : [transactionId];
  await dropHelpers(env, both);
  for (const id of both) {
    const row = env.engine.get("transactions", id);
    if (!row || row["deleted"] === 1) continue;
    if (row["source"] === MIRROR_SOURCE) await env.engine.remove("transactions", id);
    else await clearLabel(env.engine, id, { paired_with: NOT_OWN });
  }
}

/** Put right what no longer fits: a side left as a move after you said its other side is something else, and a mirror or
 * a fee whose payment is gone. A partner this device has not received yet is waited for. */
export async function repairMoves(env: OwnMoveEnv): Promise<number> {
  const rows = env.db.all<Row>(
    `SELECT t.id, t.source, t.flow_type, t.label_source, p.deleted AS pdeleted, p.status AS pstatus, p.flow_type AS pflow
       FROM transactions t JOIN transactions p ON p.id = t.paired_with
      WHERE t.deleted = 0 AND t.paired_with IS NOT NULL AND (p.deleted = 1 OR p.status = 'excluded' OR p.flow_type IS NOT 'own_move')
        AND NOT (p.deleted = 0 AND p.status != 'excluded' AND p.category_id = '${CARD_BILL_SPENT}' AND t.category_id = 'cat:own_move.credit_card_bill')`,
  );
  let n = 0;
  for (const r of rows) {
    const id = String(r["id"]);
    if (r["source"] === MIRROR_SOURCE || r["source"] === FEE_SOURCE) await env.engine.remove("transactions", id);
    else if (r["pdeleted"] === 1 || r["pstatus"] === "excluded" || r["pflow"] === null || r["flow_type"] !== "own_move") continue;
    else await env.engine.upsert("transactions", { id, paired_with: null, ...(r["label_source"] === "user" ? {} : UNLABELLED) });
    n += 1;
  }
  return n;
}

export interface MoveSide {
  id: string;
  accountId: string | null;
  account: string | null;
  payee: string | null;
  occurredAt: string;
  amountPaise: number;
  /** Someone else is named on it, so the app does not link it by itself. */
  otherName: boolean;
}

/** Payments that could be the other side of this one: the opposite direction on another account, the same amount (or a
 * small fee apart), within 5 days. The closest first. */
export function moveCandidates(db: SqlDb, id: string): MoveSide[] {
  const row = db.all<Row>(`${LEG.replace("t.paired_with IS NULL", "1 = 1")} AND t.id = ?`, [id])[0];
  const dir = db.all<{ direction: string }>("SELECT direction FROM transactions WHERE id = ?", [id])[0]?.direction;
  if (!row || !dir) return [];
  const leg = toLeg(row);
  const debit = dir === "debit";
  const { mayBe } = nameJudge(db);
  const known: Leg = { ...leg, flow: "own_move", category: categoryId(SELF) }; // the person says it is a move
  return db
    .all<Row>(`${LEG} AND t.direction = ? AND t.id != ? AND t.source != '${FEE_SOURCE}' AND t.amount_paise BETWEEN ? AND ? AND (t.label_source IS NOT 'user' OR t.flow_type = 'own_move')`, [
      debit ? "credit" : "debit",
      id,
      debit ? leg.amount - MAX_FEE_PAISE : leg.amount,
      debit ? leg.amount : leg.amount + MAX_FEE_PAISE,
    ])
    .map(toLeg)
    .filter((o) => (o.amount === leg.amount || (debit ? isFee(leg, o) : isFee(o, leg))) && Math.abs(o.at - leg.at) <= REF_WINDOW_MS && (o.accountId === null || o.accountId !== leg.accountId))
    .sort((a, b) => Number(a.amount !== leg.amount) - Number(b.amount !== leg.amount) || Math.abs(a.at - leg.at) - Math.abs(b.at - leg.at))
    .slice(0, 5)
    .map((o) => ({
      id: o.id,
      accountId: o.accountId,
      account: accountName(db, o.accountId),
      payee: o.name,
      occurredAt: new Date(o.at).toISOString(),
      amountPaise: o.amount,
      otherName: !(debit ? mayBe(known, o) : mayBe(o, known)),
    }));
}

export function accountName(db: SqlDb, id: string | null): string | null {
  const a = id === null ? undefined : db.all<{ display_name: string | null; institution: string; last4: string | null }>("SELECT display_name, institution, last4 FROM accounts WHERE id = ? AND deleted = 0", [id])[0];
  return a ? `${a.display_name || a.institution}${a.last4 ? ` xx${a.last4}` : ""}` : null;
}

/** The one payment that is clearly the other side, or null. */
export function clearOtherSide(db: SqlDb, id: string): string | null {
  const all = moveCandidates(db, id).filter((c) => !c.otherName && c.accountId !== null);
  return all.length === 1 ? all[0]!.id : null;
}

function getLeg(db: SqlDb, id: string): { leg: Leg; direction: string } {
  const row = db.all<Row>(`${LEG.replace("t.paired_with IS NULL", "1 = 1")} AND t.id = ?`, [id])[0];
  const direction = db.all<{ direction: string }>("SELECT direction FROM transactions WHERE id = ?", [id])[0]?.direction;
  if (!row || !direction) throw new Error("That payment was not found");
  return { leg: toLeg(row), direction };
}

/** The side this payment was linked with is free again, because you say the other side is something else. */
async function freeOldSide(env: OwnMoveEnv, id: string, keep: string | null): Promise<void> {
  const old = env.engine.get("transactions", id)?.["paired_with"];
  if (typeof old !== "string" || old === NOT_OWN || old === keep) return;
  const row = env.engine.get("transactions", old);
  if (!row || row["deleted"] === 1 || row["source"] === MIRROR_SOURCE || row["paired_with"] !== id) return;
  await env.engine.upsert("transactions", { id: old, paired_with: null, ...(row["label_source"] === "user" ? {} : UNLABELLED) });
}

/** The payment on that account that is clearly the other side of this one, or null. */
export function sideOn(db: SqlDb, id: string, accountId: string): string | null {
  const real = moveCandidates(db, id).filter((c) => c.accountId === accountId && !c.otherName);
  return real.length === 1 ? real[0]!.id : null;
}

/** "These two are one move." Both sides change together. */
export async function linkMove(env: OwnMoveEnv, id: string, otherId: string, rule = YOU_RULE): Promise<void> {
  const a = getLeg(env.db, id);
  const b = getLeg(env.db, otherId);
  if (a.direction === b.direction) throw new Error("A move has one side that went out and one that came in");
  const [d, c] = a.direction === "debit" ? [a.leg, b.leg] : [b.leg, a.leg];
  if (d.amount !== c.amount && !isFee(d, c)) throw new Error("The two amounts are too far apart to be one move");
  await freeOldSide(env, d.id, c.id);
  await freeOldSide(env, c.id, d.id);
  await dropHelpers(env, [d.id, c.id]);
  const sure = rule === YOU_RULE ? 1 : 0.95;
  await link(env, d, c, rule, sure);
  await link(env, c, d, rule, sure);
  if (d.amount !== c.amount) await addFee(env, d, d.amount - c.amount);
}

/** A side you had named is now reported by its bank: the real payment takes its place. When someone else is named on it,
 * it is another payment and both stay. Runs for payments read here and for those that came from another device. */
export async function mergeMirrors(env: OwnMoveEnv): Promise<number> {
  const mirrors = env.db.all<{ id: string; account_id: string; paired_with: string; rule_id: string; at: string; direction: string }>(
    "SELECT id, account_id, paired_with, rule_id, occurred_at AS at, direction FROM transactions WHERE deleted = 0 AND source = ? AND paired_with IS NOT NULL ORDER BY occurred_at, id",
    [MIRROR_SOURCE],
  );
  if (mirrors.length === 0) return 0;
  const { mayBe } = nameJudge(env.db);
  const free = (direction: string): Leg[] =>
    env.db.all<Row>(`${LEG} AND t.direction = ? AND a.id IS NOT NULL AND t.source NOT IN (?, ?) AND (t.label_source IS NOT 'user' OR t.flow_type = 'own_move')`, [direction, FEE_SOURCE, MIRROR_SOURCE]).map(toLeg);
  const open = { debit: free("debit"), credit: free("credit") };
  // Another device joined the real report while this one wrote the mirror: both stand for the same side.
  const joined = new Map(
    env.db
      .all<{ id: string; p: string; a: string }>(
        `SELECT t.id, t.paired_with AS p, t.account_id AS a FROM transactions t JOIN transactions m ON m.source = '${MIRROR_SOURCE}' AND m.deleted = 0 AND m.paired_with = t.paired_with
          WHERE t.deleted = 0 AND t.status != 'excluded' AND t.source NOT IN ('${MIRROR_SOURCE}', '${FEE_SOURCE}')`,
      )
      .map((r) => [`${r.p}|${r.a}`, r.id]),
  );
  const done = new Set<string>();
  let n = 0;
  for (const m of mirrors) {
    const already = joined.get(`${m.paired_with}|${m.account_id}`);
    if (already) {
      await env.engine.remove("transactions", m.id);
      await env.engine.upsert("transactions", { id: m.paired_with, paired_with: already });
      n += 1;
      continue;
    }
    const row = env.db.all<Row>(`${LEG.replace("t.paired_with IS NULL", "1 = 1")} AND t.id = ?`, [m.paired_with])[0];
    if (!row) continue;
    const leg = toLeg(row);
    const known: Leg = { ...leg, flow: "own_move", category: categoryId(SELF) };
    const debit = m.direction === "credit"; // the payment itself went out
    const real = (debit ? open.credit : open.debit)
      .filter((o) => {
        if (done.has(o.id) || o.accountId !== m.account_id || Math.abs(o.at - leg.at) > REF_WINDOW_MS) return false;
        if (o.amount !== leg.amount && !(debit ? isFee(leg, o) : isFee(o, leg))) return false;
        if (o.ref !== null && o.ref === leg.ref) return true; // the same reference is proof, whoever is named
        return (debit ? mayBe(known, o) : mayBe(o, known)) || (isHandle(o.name) && !differ(o.ref, leg.ref) && Math.abs(o.at - leg.at) <= SOON_MS);
      })
      .sort((a, b) => Number(a.ref === null || a.ref !== leg.ref) - Number(b.ref === null || b.ref !== leg.ref) || Number(a.amount !== leg.amount) - Number(b.amount !== leg.amount) || Math.abs(a.at - leg.at) - Math.abs(b.at - leg.at))[0];
    if (!real) continue;
    done.add(real.id);
    await linkMove(env, m.paired_with, real.id, m.rule_id === YOU_RULE ? YOU_RULE : PAIR_RULE);
    n += 1;
  }
  return n;
}

/** "The other side was this account." An unlinked payment there is linked. When there is none, the side is written as a
 * mirror, so the balance of that account moves too, until the bank reports it. Can be said again with another account. */
export async function linkToAccount(env: OwnMoveEnv, id: string, accountId: string): Promise<void> {
  const { leg, direction } = getLeg(env.db, id);
  const account = env.engine.get("accounts", accountId);
  if (!account || account["deleted"] === 1) throw new Error("This account is no longer here");
  if (accountId === leg.accountId) throw new Error("Choose the other account, not the one this payment is on");
  const now = env.engine.get("transactions", id)?.["paired_with"];
  const linked = typeof now === "string" && now !== NOT_OWN;
  if (linked && env.engine.get("transactions", now)?.["account_id"] === accountId) return;
  const real = sideOn(env.db, id, accountId);
  const card = account["kind"] === "card" || leg.accountKind === "card";
  const key = card ? "own_move.credit_card_bill" : account["kind"] === "wallet" && direction === "debit" ? "own_move.wallet_top_up" : SELF;
  // The label came from the account it was linked with before: a card bill is none when the money went to a bank account.
  if (real === null || linked) await setLabel(env, id, key, YOU_RULE, 1, "user", "confirmed");
  if (real !== null) return linkMove(env, id, real);
  await freeOldSide(env, id, null);
  await dropHelpers(env, [id]);
  await writeMirror(env, leg, direction, accountId, categoryId(key), YOU_RULE, 1);
}

/** The side of a move that no bank has reported: its id is the same on every device. */
export async function writeMirror(env: OwnMoveEnv, leg: Pick<Leg, "id" | "at" | "amount" | "mode">, direction: string, accountId: string, category: string, rule: string, confidence: number): Promise<void> {
  const mirror = `mirror:${leg.id}`;
  await env.engine.upsert("transactions", {
    id: mirror,
    account_id: accountId,
    counterparty_id: null,
    occurred_at: new Date(leg.at).toISOString(),
    amount_paise: leg.amount,
    direction: direction === "debit" ? "credit" : "debit",
    mode: leg.mode,
    ref_no: null,
    balance_after_paise: null,
    status: "confirmed",
    source: MIRROR_SOURCE,
    source_hash: mirror,
    category_id: category,
    flow_type: "own_move",
    rule_id: rule,
    confidence,
    label_source: "ownership",
    paired_with: leg.id,
    deleted: 0,
  });
  await env.engine.upsert("transactions", { id: leg.id, paired_with: mirror });
}
