/**
 * own-name: money from or to your own name is a move between your own accounts, not income or spending (CR-045).
 *
 * "Received INR 2,200 in A/c xx9643 For IMPS -RAJIB MAHATA-" with your name on the other side means you sent it
 * from another of your accounts, even when that account is not in the app (so own-moves cannot pair it). You
 * write your name as banks print it (one or more spellings) on the Accounts screen. The names stay on your
 * devices, kept in settings like everything else (encrypted when synced).
 *
 * A name matches when it has the same words in any order, or the bank cut the words short ("RAJIB MAHAT").
 * Every word must be at least 3 letters, and there must be two words, so a bare first name never matches.
 * Your own label is never changed, nor a payment you said is not a move between your accounts.
 */
import type { SqlDb } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { categoryId } from "./label";
import { NOT_OWN } from "./own-moves";

export const OWN_NAMES_KEY = "own_names";
export const OWN_NAME_RULE = "own_move.own_name";
const SELF = "own_move.self_transfer";

export interface OwnNameEnv {
  db: SqlDb;
  engine: SyncEngine;
}

const words = (name: string): string[] =>
  name
    .toUpperCase()
    .replace(/[^A-Z ]+/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 0 && !["MR", "MRS", "MS", "SHRI", "SMT", "DR"].includes(w));

function setting(db: SqlDb): { id: string; value: string } | undefined {
  return db.all<{ id: string; value: string }>("SELECT id, value FROM settings WHERE deleted = 0 AND key = ? ORDER BY hlc DESC LIMIT 1", [OWN_NAMES_KEY])[0];
}

/** Your names as banks print them. */
export function ownNames(db: SqlDb): string[] {
  const row = setting(db);
  if (!row) return [];
  try {
    const v = JSON.parse(row.value) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Checks one name as typed. Returns the problem in plain words, or null when it is fine. */
export function ownNameProblem(name: string): string | null {
  if (/\d/.test(name)) return "Use letters only. Never an account number";
  const w = words(name);
  if (w.length < 2) return "Enter your first and last name, as your bank writes it";
  if (w.some((x) => x.length < 2)) return "Write each name in full, not only the initial";
  return null;
}

/** True when the payee or payer of a payment is you. */
export function isOwnName(names: string[], counterparty: string | null): boolean {
  if (!counterparty) return false;
  const theirs = words(counterparty);
  if (theirs.length < 2 || theirs.some((w) => w.length < 3)) return false;
  return names.some((n) => {
    const mine = words(n);
    if (mine.length < 2 || theirs.length > mine.length) return false;
    // Each word of theirs is a whole word of yours, or the start of one (the bank cut it), each used once.
    const left = [...mine];
    for (const w of theirs) {
      const i = left.findIndex((m) => m === w || (w.length >= 4 && m.startsWith(w)));
      if (i < 0) return false;
      left.splice(i, 1);
    }
    return true;
  });
}

type Candidate = {
  id: string;
  name: string | null;
  rule_id: string | null;
  label_source: string | null;
  flow_type: string | null;
  paired_with: string | null;
};

const candidates = (db: SqlDb): Candidate[] =>
  db.all<Candidate>(
    `SELECT t.id, c.name, t.rule_id, t.label_source, t.flow_type, t.paired_with FROM transactions t
       LEFT JOIN counterparties c ON c.id = t.counterparty_id AND c.deleted = 0
      WHERE t.deleted = 0 AND t.status != 'excluded'`,
  );

const unlabelled = {
  flow_type: null,
  category_id: null,
  subcategory_id: null,
  rule_id: null,
  confidence: null,
  label_source: null,
  status: "auto",
};

/** Label the payments to or from your own name as a move between your accounts. Safe to run again. */
export async function labelOwnNameMoves(env: OwnNameEnv): Promise<number> {
  const names = ownNames(env.db);
  if (names.length === 0) return 0;
  let n = 0;
  for (const t of candidates(env.db)) {
    if (t.label_source === "user" || t.paired_with === NOT_OWN || t.flow_type === "own_move") continue;
    if (!isOwnName(names, t.name)) continue;
    await env.engine.upsert("transactions", {
      id: t.id,
      flow_type: "own_move",
      category_id: categoryId(SELF),
      subcategory_id: null,
      rule_id: OWN_NAME_RULE,
      confidence: 0.95,
      label_source: "rule",
      status: "auto",
    });
    n += 1;
  }
  return n;
}

/** Save your names. Payments labelled only because of a name you removed go back to be labelled again. */
export async function setOwnNames(env: OwnNameEnv, names: string[]): Promise<number> {
  const clean = [...new Set(names.map((n) => words(n).join(" ")).filter((n) => n.length > 0))];
  for (const n of clean) {
    const problem = ownNameProblem(n);
    if (problem) throw new Error(problem);
  }
  const row = setting(env.db);
  await env.engine.upsert("settings", { ...(row ? { id: row.id } : {}), key: OWN_NAMES_KEY, value: JSON.stringify(clean) });
  for (const t of candidates(env.db)) {
    if (t.rule_id === OWN_NAME_RULE && t.paired_with === null && !isOwnName(clean, t.name)) {
      await env.engine.upsert("transactions", { id: t.id, ...unlabelled });
    }
  }
  return labelOwnNameMoves(env);
}
