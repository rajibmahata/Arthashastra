/**
 * payee-name: the name of the payee is yours to change (CR-084, decision 025).
 *
 * - For every payment to this payee: the name you type is its alias. The name the bank uses stays underneath, so new
 *   messages, rules and duplicates still find the payee.
 * - For one payment, or when the bank named no one: the payment gets the payee you typed. If the app gave the label, it
 *   is worked out again from the new name. Your own label stays.
 */
import { clearLabel } from "./label-clear";
import { counterpartyFor, type Ctx } from "./ledger";
import { keepPayee } from "./payee-choice";

export const MAX_PAYEE_NAME = 60;

export const tidyPayee = (typed: string): string => typed.replace(/\s+/g, " ").trim().slice(0, MAX_PAYEE_NAME).trim();

/** How many payments go to the payee of this one, itself included. 0 when it has none. */
export function paymentsToPayee(ctx: Pick<Ctx, "db">, id: string): number {
  return ctx.db.all<{ n: number }>("SELECT count(*) AS n FROM transactions WHERE deleted = 0 AND counterparty_id = (SELECT counterparty_id FROM transactions WHERE id = ?)", [id])[0]?.n ?? 0;
}

export async function renamePayee(ctx: Ctx, id: string, typed: string, everyPayment: boolean): Promise<void> {
  const name = tidyPayee(typed);
  if (!name) throw new Error("Type the name of the payee");
  const t = ctx.engine.get("transactions", id);
  if (!t || t["deleted"] === 1) throw new Error("That payment was not found");
  const now = typeof t["counterparty_id"] === "string" ? t["counterparty_id"] : null;
  if (everyPayment && now !== null) {
    const bank = ctx.engine.get("counterparties", now)?.["name"];
    await ctx.engine.upsert("counterparties", { id: now, alias: bank === name ? null : name });
    return;
  }
  const payee = await counterpartyFor(ctx, name);
  await keepPayee(ctx.engine, id);
  if (payee === now) return;
  const paired = typeof t["paired_with"] === "string";
  if (t["label_source"] === "user" || paired || t["status"] === "excluded") await ctx.engine.upsert("transactions", { id, counterparty_id: payee });
  else await clearLabel(ctx.engine, id, { counterparty_id: payee });
}
