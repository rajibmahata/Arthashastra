/**
 * kind: say in one tap what a payment is (CR-060): an expense, an investment, a move between your own accounts,
 * income or a refund. It is your own label (rule user.manual), so nothing changes it later, and it can be undone.
 *
 * The bank direction is never rewritten: a statement of the same payment must still find it. A debit you mark as
 * income counts as income because you said so, and money the app read as received that you mark as an expense counts as
 * spending (CR-081, views/flow.ts). Money that arrived cannot be an investment, so that one is not offered for a credit.
 *
 * A credit card bill is a choice of its own (CR-081): it is spending, or it is not counted when the purchases on the card
 * are (card-bills.ts cardBillCategory). You can say otherwise with countCardBill.
 */
import type { SqlDb, SqlValue } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { listOf, type ListName } from "../views/flow";
import { isNamelessAutopay } from "./autopay-key";
import { cardBillCategory, countBillsOnce } from "./card-bills";
import { categoryId, isCardBill, joinsOtherSide, setLabel, suggestFromMemory } from "./label";
import { clearLabel } from "./label-clear";
import { giveMonth, monthChoice } from "./month-choice";
import { clearOtherSide, FEE_SOURCE, linkMove, linkToAccount, MIRROR_SOURCE, NOT_OWN, repairMoves, sideOn, unpairOwnMove } from "./own-moves";

export interface KindEnv {
  db: SqlDb;
  engine: SyncEngine;
}

/** What you can say a payment is: a list it goes to, or the bill of a credit card. */
export type Kind = ListName | "bill";

/** The category a kind gets when nothing better is known. You can pick a finer one afterwards. */
const PLAIN: Record<ListName, string> = {
  expenses: "spending.other",
  investments: "investment.other_investment",
  own: "own_move.self_transfer",
  income: "income.other_income",
  refund: "refund.refund",
  lent: "transfer_person.lending",
};

export const kindsFor = (direction: string): Kind[] => (direction === "credit" ? ["income", "expenses", "bill", "refund", "own", "lent"] : ["expenses", "bill", "investments", "own", "lent", "income", "refund"]);

/** What a payment is now, from its list and its category key. */
export const kindNow = (t: { list: ListName; categoryKey: string | null }): Kind => (isCardBill(t.categoryKey) ? "bill" : t.list);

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
    return r ? [{ id: x, values: Object.fromEntries([...FIELDS, ...(r["source"] === MIRROR_SOURCE ? ["account_id"] : [])].map((f) => [f, r[f] ?? null])), moved: monthChoice(env.engine, x) !== null }] : [];
  });
}

/** Several taps are undone together: how it was before the first one, and the payments only a later tap touched. A side or
 * a fee that an earlier tap wrote was not there at the start. */
export const beforeAll = (first: Before, next: Before): Before => [...first, ...next.filter((b) => !/^(mirror|fee):/.test(b.id) && !first.some((f) => f.id === b.id))];

export async function putBack(env: KindEnv, before: Before): Promise<void> {
  const were = new Set(before.map((b) => b.id));
  for (const b of before) {
    for (const r of env.db.all<{ id: string }>(`SELECT id FROM transactions WHERE deleted = 0 AND paired_with = ? AND source IN ('${MIRROR_SOURCE}', '${FEE_SOURCE}')`, [b.id])) if (!were.has(r.id)) await env.engine.remove("transactions", r.id);
  }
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
export async function setKind(env: KindEnv, id: string, kind: Kind): Promise<Before> {
  const t = env.engine.get("transactions", id);
  if (!t || t["deleted"] === 1) throw new Error("That payment was not found");
  const direction = String(t["direction"]);
  if (!kindsFor(direction).includes(kind)) throw new Error("Money that came in cannot be an investment");
  const before = remember(env, id);
  const now = listOf(direction, typeof t["flow_type"] === "string" ? t["flow_type"] : null, typeof t["label_source"] === "string" ? t["label_source"] : null, typeof t["category_id"] === "string" ? t["category_id"] : null, typeof t["rule_id"] === "string" ? t["rule_id"] : null);
  if (kindNow({ list: now, categoryKey: typeof t["category_id"] === "string" ? t["category_id"].replace(/^cat:/, "") : null }) === kind && t["category_id"] !== null) return before;
  let category: string;
  if (kind === "bill") category = cardBillCategory(env.db, id);
  else {
    const guess = suggestFromMemory(env.db, id)?.category;
    const known = guess && !isCardBill(guess) && env.db.all("SELECT id FROM categories WHERE id = ? AND deleted = 0", [categoryId(guess)]).length > 0;
    category = known && listOf("debit", guess.split(".")[0]!, "user", categoryId(guess)) === kind ? guess : PLAIN[kind];
    // An automatic debit without a name that you call an investment is most often a mutual fund SIP (CR-087).
    if (category === PLAIN.investments && isNamelessAutopay(String(env.engine.get("counterparties", String(t["counterparty_id"]))?.["normalized"] ?? ""))) category = "investment.mutual_funds";
    // Money read as received is spending only with a spending category, not with an EMI or a transfer.
    if (kind === "expenses" && direction === "credit" && !category.startsWith("spending.")) category = PLAIN.expenses;
  }
  await write(env, id, category, before);
  return before;
}

/** Give the payment a category you chose. A move takes its other side with it, and frees it when it is one no more. */
async function write(env: KindEnv, id: string, category: string, before: Before): Promise<void> {
  const paired = (): boolean => typeof env.engine.get("transactions", id)?.["paired_with"] === "string";
  const move = category.startsWith("own_move.") || isCardBill(category); // a counted bill keeps its other side
  if (!move && env.engine.get("transactions", id)?.["flow_type"] === "own_move" && paired() && env.engine.get("transactions", id)?.["paired_with"] !== NOT_OWN) await unpairOwnMove(env, id);
  await setLabel(env, id, category, "user.manual", 1, "user", "confirmed");
  if (isCardBill(category)) await countBillsOnce(env);
  if (!joinsOtherSide(env.db, category, id) || paired()) return;
  const other = clearOtherSide(env.db, id); // both sides change together
  if (other) {
    before.push(...remember(env, other));
    await linkMove(env, id, other);
  }
}

/** "The other side was this account", or this payment. Said again, it changes. Returns what undoes it. */
export async function setOtherSide(env: KindEnv, id: string, side: { account: string } | { payment: string }): Promise<Before> {
  const before = remember(env, id);
  const real = "payment" in side ? side.payment : sideOn(env.db, id, side.account);
  if (real !== null) before.push(...remember(env, real).filter((r) => !before.some((b) => b.id === r.id)));
  await ("payment" in side ? linkMove(env, id, side.payment) : linkToAccount(env, id, side.account));
  return before;
}

/** One tap on a spending category in the popup. Returns what undoes it. */
export async function setSpendingCategory(env: KindEnv, id: string, key: string): Promise<Before> {
  const t = env.engine.get("transactions", id);
  if (!t || t["deleted"] === 1) throw new Error("That payment was not found");
  if (!key.startsWith("spending.")) throw new Error("Choose what the money was spent on");
  const before = remember(env, id);
  await write(env, id, key, before);
  return before;
}

/** "Count this card bill as spent", or "do not count it": your word over what the app worked out. */
export const countCardBill = async (env: KindEnv, id: string, spent: boolean): Promise<Before> => {
  const before = remember(env, id);
  const other = env.engine.get("transactions", id)?.["paired_with"];
  if (typeof other === "string" && other !== NOT_OWN) {
    // One bill with two sides: it counts on the side of the bank.
    const debit = env.engine.get("transactions", id)?.["direction"] === "debit" ? id : other;
    for (const x of [id, other]) await setLabel(env, x, spent && x === debit ? "spending.credit_card_bill" : "own_move.credit_card_bill", "user.manual", 1, "user", "confirmed");
  } else await write(env, id, spent ? "spending.credit_card_bill" : "own_move.credit_card_bill", before);
  return before;
};
