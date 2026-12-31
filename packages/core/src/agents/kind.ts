/**
 * kind: say in one tap what a payment is (CR-060): an expense, an investment, a move between your own accounts,
 * income or a refund. It is your own label (rule user.manual), so nothing changes it later, and it can be undone.
 *
 * The bank direction is never rewritten: a statement of the same payment must still find it. A debit you mark as
 * income counts as income because you said so (views/flow.ts). Money that arrived cannot be an expense or an
 * investment, so those two are not offered for a credit.
 */
import type { SqlDb, SqlValue } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { listOf, type ListName } from "../views/flow";
import { categoryId, setLabel, suggestFromMemory } from "./label";
import { clearLabel } from "./label-clear";
import { giveMonth, monthChoice } from "./month-choice";
import { clearOtherSide, FEE_SOURCE, linkMove, NOT_OWN, repairMoves, unpairOwnMove } from "./own-moves";

export interface KindEnv {
  db: SqlDb;
  engine: SyncEngine;
}

/** The category a kind gets when nothing better is known. You can pick a finer one afterwards. */
const PLAIN: Record<ListName, string> = {
  expenses: "spending.other",
  investments: "investment.other_investment",
  own: "own_move.self_transfer",
  income: "income.other_income",
  refund: "refund.refund",
  lent: "transfer_person.lending",
};

export const kindsFor = (direction: string): ListName[] => (direction === "credit" ? ["income", "refund", "own", "lent"] : ["expenses", "investments", "own", "lent", "income", "refund"]);

const FIELDS = ["flow_type", "category_id", "subcategory_id", "rule_id", "confidence", "label_source", "status", "paired_with", "duplicate_of"] as const;
export type Before = { id: string; values: Record<string, SqlValue>; /** It had a chosen month (agents/month.ts). */ moved: boolean }[];

/** What to write back to undo a tap on this payment: itself, the other leg of a move, and copies that point at it. */
export function remember(env: KindEnv, id: string): Before {
  const t = env.engine.get("transactions", id);
  if (!t) return [];
  const other = typeof t["paired_with"] === "string" && t["paired_with"] !== NOT_OWN ? [t["paired_with"]] : [];
  const copies = env.db.all<{ id: string }>("SELECT id FROM transactions WHERE deleted = 0 AND duplicate_of = ?", [id]).map((r) => r.id);
  const fees = env.db.all<{ id: string }>(`SELECT id FROM transactions WHERE deleted = 0 AND source = '${FEE_SOURCE}' AND paired_with IN (?, ?)`, [id, other[0] ?? id]).map((r) => r.id);
  return [id, ...other, ...copies, ...fees].flatMap((x) => {
    const r = env.engine.get("transactions", x);
    return r ? [{ id: x, values: Object.fromEntries(FIELDS.map((f) => [f, r[f] ?? null])), moved: monthChoice(env.engine, x) !== null }] : [];
  });
}

export async function putBack(env: KindEnv, before: Before): Promise<void> {
  for (const b of before) {
    // Marking a duplicate gave its chosen month to the payment it copies: take it back.
    const keeper = env.engine.get("transactions", b.id)?.["duplicate_of"];
    if (b.moved && b.values["duplicate_of"] === null && typeof keeper === "string" && monthChoice(env.engine, b.id) === null) await giveMonth(env.engine, keeper, b.id);
    if (b.values["label_source"] === "user") await env.engine.upsert("transactions", { id: b.id, ...b.values });
    else await clearLabel(env.engine, b.id, b.values);
  }
  await repairMoves(env); // a fee row made with the link goes with it
}

/** Make this payment a `kind`. Returns what undoes it. */
export async function setKind(env: KindEnv, id: string, kind: ListName): Promise<Before> {
  const t = env.engine.get("transactions", id);
  if (!t || t["deleted"] === 1) throw new Error("That payment was not found");
  const direction = String(t["direction"]);
  if (!kindsFor(direction).includes(kind)) throw new Error("Money that came in cannot be an expense or an investment");
  const before = remember(env, id);
  const now = listOf(direction, typeof t["flow_type"] === "string" ? t["flow_type"] : null, typeof t["label_source"] === "string" ? t["label_source"] : null, typeof t["category_id"] === "string" ? t["category_id"] : null);
  if (now === kind && t["category_id"] !== null) return before;
  const guess = suggestFromMemory(env.db, id)?.category;
  const known = guess && env.db.all("SELECT id FROM categories WHERE id = ? AND deleted = 0", [categoryId(guess)]).length > 0;
  const fits = known && listOf("debit", guess.split(".")[0]!, "user", categoryId(guess)) === kind;
  // A move has two legs. When this one is not a move after all, the other is an ordinary payment again.
  if (now === "own" && kind !== "own" && typeof t["paired_with"] === "string" && t["paired_with"] !== NOT_OWN) await unpairOwnMove(env, id);
  await setLabel(env, id, fits ? guess : PLAIN[kind], "user.manual", 1, "user", "confirmed");
  if (kind === "own" && typeof env.engine.get("transactions", id)?.["paired_with"] !== "string") {
    const other = clearOtherSide(env.db, id); // both sides change together
    if (other) {
      before.push(...remember(env, other));
      await linkMove(env, id, other);
    }
  }
  return before;
}
