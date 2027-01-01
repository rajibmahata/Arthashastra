/**
 * set-purpose: say what a repeating payment is for (CR-094). Its payments get the category of that purpose, as your own
 * label, so Recurring, Activity and the totals change together, and later payments follow.
 */
import type { SqlDb } from "../db/types";
import { isNamelessAutopay } from "./autopay-key";
import { categoryId, correctLabel, setLabel, type LabelEnv } from "./label";
import { categoryOfPurpose, isPurpose, kindOfPurpose, purposeOfCategory, type Purpose } from "./purposes";
import { detectRecurring, recurringEdit, recurringSource, saveRecurringEdit } from "./recurring";
import { isShopId, regularShops, SHOP } from "./regular-shops";

interface Linked {
  id: string;
  category_id: string | null;
  [key: string]: string | number | null;
}

/** Daily needs are followed by shop, so the entry must have a payee that is a name. */
export function canBeDaily(db: SqlDb, id: string): boolean {
  if (isShopId(id)) return true;
  if (recurringSource(id, recurringEdit(db, id)) !== "payments") return false;
  const c = db.all<{ normalized: string }>("SELECT c.normalized FROM recurring_series s JOIN counterparties c ON c.id = s.counterparty_id WHERE s.id = ?", [id])[0];
  return c !== undefined && !isNamelessAutopay(c.normalized);
}

/** Label payments, newest first. The newest also makes the rule for later ones, unless the payee has something else too. */
async function labelAll(env: LabelEnv, payments: readonly Linked[], purpose: Purpose, remember: boolean): Promise<void> {
  const category = categoryOfPurpose(purpose);
  const wrong = (c: unknown): boolean => purposeOfCategory(typeof c === "string" ? c : null) !== purpose;
  if (payments[0] && (wrong(payments[0].category_id) || remember)) await correctLabel(env, payments[0].id, wrong(payments[0].category_id) ? category : payments[0].category_id!.replace(/^cat:/, ""), { remember });
  for (const p of payments.slice(1)) {
    if (wrong(env.engine.get("transactions", p.id)?.["category_id"]) && categoryId(category) !== p.category_id) await setLabel(env, p.id, category, "user.manual", 1, "user", "confirmed");
  }
}

/** Returns the id the entry has now: a shop and a commitment are kept in different ways. */
export async function setPurpose(env: LabelEnv, id: string, purpose: Purpose, now: number): Promise<string> {
  const { db } = env;
  if (!isPurpose(db, purpose)) throw new Error("Choose what it is for");
  if (isShopId(id)) {
    const shop = regularShops(db, now, id)[0];
    if (!shop) throw new Error("This entry is no longer here");
    await saveRecurringEdit(env, id, { ...recurringEdit(db, id), manual: true });
    await labelAll(env, rows(db, shop.payments.map((p) => p.id)), purpose, true);
    await detectRecurring(env, now);
    if (regularShops(db, now, id).length > 0) return id;
    return db.all<{ id: string }>("SELECT id FROM recurring_series WHERE deleted = 0 AND active = 1 AND counterparty_id = ? LIMIT 1", [id.slice(SHOP.length)])[0]?.id ?? id;
  }
  const s = env.engine.get("recurring_series", id);
  if (!s || s["deleted"] === 1 || s["kind"] === "income" || s["kind"] === "card") throw new Error("This entry is no longer here");
  if (purpose === "daily" && !canBeDaily(db, id)) throw new Error("Daily needs are found from the shop you pay");
  const payee = typeof s["counterparty_id"] === "string" ? s["counterparty_id"] : null;
  const linked = db.all<Linked>("SELECT id, category_id FROM transactions WHERE deleted = 0 AND status != 'excluded' AND direction = 'debit' AND recurring_id = ? ORDER BY datetime(occurred_at) DESC, id DESC", [id]);
  const name = payee ? String(env.engine.get("counterparties", payee)?.["normalized"] ?? "") : "";
  const shared = payee !== null && !isNamelessAutopay(name) && db.all("SELECT 1 FROM recurring_series WHERE deleted = 0 AND active = 1 AND id != ? AND counterparty_id = ? LIMIT 1", [id, payee]).length > 0;
  await labelAll(env, linked, purpose, payee !== null && !shared);
  const edit = { ...recurringEdit(db, id) };
  if (purpose === "daily") await saveRecurringEdit(env, SHOP + payee!, { manual: true });
  else {
    // Where the labels say it, they are enough and a later label in Activity still counts.
    const byLabel = linked.length > 0 && !shared && recurringSource(id, edit) === "payments";
    const keep = !byLabel || purpose === "other";
    delete edit.purpose;
    delete edit.kind;
    if (keep) Object.assign(edit, { purpose, kind: kindOfPurpose(purpose) });
    await saveRecurringEdit(env, id, edit);
    await env.engine.upsert("recurring_series", { id, kind: kindOfPurpose(purpose) });
  }
  await detectRecurring(env, now);
  return purpose === "daily" ? SHOP + payee! : id;
}

const rows = (db: SqlDb, ids: readonly string[]): Linked[] => ids.flatMap((id) => db.all<Linked>("SELECT id, category_id FROM transactions WHERE id = ?", [id]));

/** One tap on a payment the app could not label: it is spent, or it is invested. A finer purpose can be chosen later. */
export async function setSide(env: LabelEnv, id: string, side: "expense" | "investment", now: number): Promise<string> {
  if (side === "expense") return setPurpose(env, id, "other", now);
  const payee = env.engine.get("recurring_series", id)?.["counterparty_id"];
  const name = typeof payee === "string" ? String(env.engine.get("counterparties", payee)?.["normalized"] ?? "") : "";
  // An automatic debit without a name that is an investment is most often a mutual fund SIP (CR-087).
  return setPurpose(env, id, name === "" || isNamelessAutopay(name) ? "investment.mutual_funds" : "investment.other_investment", now);
}

/** Take a shop out of Recurring, or follow it again. Its payments stay as they are. */
export const setShopStopped = (env: LabelEnv, id: string, stopped: boolean): Promise<void> => saveRecurringEdit(env, id, { ...recurringEdit(env.db, id), stopped });
