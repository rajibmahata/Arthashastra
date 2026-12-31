// memory: the on-phone learner that remembers your own corrections and notes (CR-050).
//
// Everything here runs on the device over the device database. Payee names and notes never leave the phone.
// It learns from the payments you labelled by hand (rule_id user.manual), and only from those, so it never
// learns from its own guesses.
//
// Two steps, the first clear answer wins:
// 1. Exact note: a payment whose note matches a note you wrote before (same direction) gets the category
//    you gave that note, when every payment with that note agrees. With the same payee too, that payee wins.
// 2. Nearest match (k-nearest neighbours): the payee words, note words, payment mode and bank codes become a
//    TF-IDF vector; the K closest hand-labelled payments by cosine similarity vote, each vote weighted by its
//    similarity. A guess needs at least two agreeing neighbours, so one label alone never spreads.
//
// An automatic debit for which the bank names no one (agents/autopay-key.ts) looks like every other one, so it never
// takes part in step 2. Two labels that agree on the same account and the same amount decide instead.
//
// Why k-nearest and not a linear model first: it learns from the very first labels, a correction counts
// the moment it is saved (nothing to train), and it can say which earlier payments it copied. The linear
// model (ml/index.ts) stays as the backup for common patterns once there are enough labels.
import { isNamelessAutopay, payeeKey } from "../agents/autopay-key";
import type { SqlDb, SqlValue } from "../db/types";

export const K = 5;
/** Neighbours less similar than this do not vote. */
export const MIN_SIMILARITY = 0.35;

export interface MemoryInput {
  /** Normalised payee name, or "". */
  payee: string;
  note: string;
  mode: string;
  direction: "debit" | "credit";
  codes: readonly string[];
  /** Set for an automatic debit without a name: its account and amount (payeeKey). */
  autopay?: string | null;
}

export interface MemoryGuess {
  /** Category key, such as investment.mutual_funds. */
  category: string;
  /** 0 to 1: the share of the vote times how close the closest agreeing payment is. 1 for an exact note. */
  confidence: number;
  how: "note" | "nearest";
  /** How many of your own labels agree. */
  support: number;
}

interface Example {
  payee: string;
  note: string;
  direction: string;
  category: string;
  autopay: string | null;
  vector: Map<string, number>;
}

/** Upper case words of two or more letters or digits. Long digit runs (account or reference numbers) are dropped. */
export function words(text: string): string[] {
  return (text.toUpperCase().match(/[A-Z0-9]+/g) ?? []).filter((w) => w.length >= 2 && !/^\d{5,}$/.test(w));
}

export const normaliseNote = (note: string | null | undefined): string => words(note ?? "").join(" ");

function terms(i: MemoryInput): string[] {
  return [...words(i.payee), ...words(i.note), `M_${i.mode}`, ...i.codes.map((c) => `C_${c.toUpperCase().replace(/\s+/g, "_")}`)];
}

function counts(ts: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const t of ts) m.set(t, (m.get(t) ?? 0) + 1);
  return m;
}

function weigh(tf: Map<string, number>, idf: (t: string) => number): Map<string, number> {
  const v = new Map<string, number>();
  let sq = 0;
  for (const [t, c] of tf) {
    const x = c * idf(t);
    v.set(t, x);
    sq += x * x;
  }
  const norm = Math.sqrt(sq) || 1;
  for (const [t, x] of v) v.set(t, x / norm);
  return v;
}

export class LabelMemory {
  private readonly examples: Example[] = [];
  private readonly index = new Map<string, number[]>();
  private readonly idfOf: (t: string) => number;

  constructor(items: (MemoryInput & { category: string })[]) {
    const tfs = items.map((i) => counts(i.autopay ? [] : terms(i)));
    const df = new Map<string, number>();
    for (const tf of tfs) for (const t of tf.keys()) df.set(t, (df.get(t) ?? 0) + 1);
    const n = items.length;
    // Smoothed idf, as scikit-learn computes it; an unseen term gets the highest weight.
    this.idfOf = (t) => Math.log((1 + n) / (1 + (df.get(t) ?? 0))) + 1;
    items.forEach((i, k) => {
      const vector = weigh(tfs[k]!, this.idfOf);
      this.examples.push({ payee: i.payee.toUpperCase(), note: normaliseNote(i.note), direction: i.direction, category: i.category, autopay: i.autopay ?? null, vector });
      for (const t of vector.keys()) {
        const list = this.index.get(t);
        if (list) list.push(k);
        else this.index.set(t, [k]);
      }
    });
  }

  get size(): number {
    return this.examples.length;
  }

  /** Every payment you labelled by hand, with its payee and note. Reads the device database only. */
  static fromDb(db: SqlDb): LabelMemory {
    const rows = db.all<Record<string, SqlValue>>(
      `SELECT t.direction, t.mode, t.codes, t.notes, t.category_id, t.account_id, t.amount_paise, c.normalized
         FROM transactions t LEFT JOIN counterparties c ON c.id = t.counterparty_id
        WHERE t.deleted = 0 AND t.rule_id = 'user.manual' AND t.category_id IS NOT NULL`,
    );
    return new LabelMemory(
      rows.map((r) => ({
        payee: typeof r["normalized"] === "string" ? r["normalized"] : "",
        note: typeof r["notes"] === "string" ? r["notes"] : "",
        mode: typeof r["mode"] === "string" ? r["mode"] : "other",
        direction: r["direction"] === "credit" ? "credit" : "debit",
        codes: typeof r["codes"] === "string" ? (JSON.parse(r["codes"]) as string[]) : [],
        autopay: isNamelessAutopay(String(r["normalized"] ?? "")) ? payeeKey(String(r["normalized"]), r["account_id"], r["amount_paise"]) : null,
        category: String(r["category_id"]).replace(/^cat:/, ""),
      })),
    );
  }

  guess(i: MemoryInput): MemoryGuess | null {
    return this.byNote(i) ?? (i.autopay ? this.sameAutopay(i.autopay) : this.nearest(i));
  }

  private sameAutopay(key: string): MemoryGuess | null {
    const same = this.examples.filter((e) => e.autopay === key);
    if (same.length < 2 || same.some((e) => e.category !== same[0]!.category)) return null;
    return { category: same[0]!.category, confidence: 1, how: "nearest", support: same.length };
  }

  private byNote(i: MemoryInput): MemoryGuess | null {
    const note = normaliseNote(i.note);
    if (!note) return null;
    const same = this.examples.filter((e) => e.direction === i.direction && e.note === note);
    const payee = i.payee.toUpperCase();
    const samePayee = payee ? same.filter((e) => e.payee === payee) : [];
    const pool = samePayee.length > 0 ? samePayee : same;
    const cats = new Set(pool.map((e) => e.category));
    if (cats.size !== 1) return null;
    return { category: pool[0]!.category, confidence: 1, how: "note", support: pool.length };
  }

  private nearest(i: MemoryInput): MemoryGuess | null {
    const q = weigh(counts(terms(i)), this.idfOf);
    const sims = new Map<number, number>();
    for (const [t, x] of q) {
      for (const k of this.index.get(t) ?? []) {
        if (this.examples[k]!.direction !== i.direction) continue;
        sims.set(k, (sims.get(k) ?? 0) + x * this.examples[k]!.vector.get(t)!);
      }
    }
    const top = [...sims.entries()].filter(([, s]) => s >= MIN_SIMILARITY).sort((a, b) => b[1] - a[1] || a[0] - b[0]).slice(0, K);
    if (top.length === 0) return null;
    const votes = new Map<string, { weight: number; count: number; best: number }>();
    let total = 0;
    for (const [k, s] of top) {
      const c = this.examples[k]!.category;
      const v = votes.get(c) ?? { weight: 0, count: 0, best: 0 };
      v.weight += s;
      v.count += 1;
      v.best = Math.max(v.best, s);
      votes.set(c, v);
      total += s;
    }
    const [category, win] = [...votes.entries()].sort((a, b) => b[1].weight - a[1].weight || a[0].localeCompare(b[0]))[0]!;
    if (win.count < 2) return null;
    return { category, confidence: Math.min(1, (win.weight / total) * win.best), how: "nearest", support: win.count };
  }
}
