/**
 * bill-notices: what the bank said about bills that are still to be paid (CR-099, decision 035).
 *
 * Only the latest bill of each card or loan is kept, as a settings row with the fixed id `bill:<key>`: the amount, the due
 * date, the last 4 digits and the name of the bank. The text of the message is not kept. It is never a payment and counts
 * in no total. recurring.ts asks BillTold which due date and amount an entry has, and whether the bill is paid.
 */
import type { SqlDb } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { readBill } from "../sms/bill";
import { billedCard } from "./card-bills";
import { dayDiff } from "./days";
import { istDay } from "./ledger";
import type { Payment, RecurringEdit } from "./recurring";
import { institutionName } from "./sms-headers";
import { nearAmount, nextDue, type Interval } from "./streams";

const ROW = "bill:";

interface Kept {
  kind: "card" | "emi";
  bank: string;
  last4: string | null;
  dueOn: string;
  totalPaise: number;
  minPaise: number | null;
  /** The day the bank first wrote about this due date: a payment from then on pays it. */
  toldOn: string;
}

export interface BillNotice extends Kept {
  key: string;
  name: string;
  /** The card of yours it is about, when the app knows that card. */
  cardId: string | null;
}

export async function noteBill(env: { db: SqlDb; engine: SyncEngine }, m: { body: string; receivedAt: string }, header: string): Promise<boolean> {
  const at = new Date(m.receivedAt).toISOString();
  const b = readBill(m.body, at);
  if (b === null || (b.kind === "card" && b.last4 === null)) return false;
  const bank = institutionName(header) ?? "Bank";
  if (b.kind === "card" && env.db.all("SELECT 1 FROM ignored_accounts WHERE deleted = 0 AND last4 = ? AND kind = 'card' AND institution = ?", [b.last4, bank]).length > 0) return false;
  const key = b.kind === "card" ? `card|${bank}|${b.last4}` : `emi|${bank}|${b.last4 ?? ""}|${Math.round(b.totalPaise / 100)}`;
  const row = env.engine.get("settings", ROW + key);
  const have = row && row["deleted"] === 0 ? parse(String(row["value"])) : null;
  const toldOn = istDay(at);
  const same = have?.dueOn === b.dueOn;
  if (have && !same && have.dueOn > b.dueOn) return false; // an older bill, read late
  const next: Kept = {
    kind: b.kind,
    bank,
    last4: b.last4,
    dueOn: b.dueOn,
    // A reminder may name only the least to pay: the larger figure is the bill.
    totalPaise: same ? Math.max(have.totalPaise, b.totalPaise) : b.totalPaise,
    minPaise: b.minPaise ?? (same ? have.minPaise : null),
    toldOn: same && have.toldOn < toldOn ? have.toldOn : toldOn,
  };
  const value = JSON.stringify(next);
  if (have && JSON.stringify(have) === value) return false;
  await env.engine.upsert("settings", { id: ROW + key, key: ROW + key, value });
  return true;
}

function parse(value: string): Kept | null {
  try {
    const v = JSON.parse(value) as Kept;
    return typeof v.dueOn === "string" && typeof v.totalPaise === "number" && typeof v.toldOn === "string" ? v : null;
  } catch {
    return null;
  }
}

const word = (s: string): string => s.toUpperCase().split(/\s+/)[0] ?? "";

/** The latest bill of each card and loan. */
export function billNotices(db: SqlDb): BillNotice[] {
  const rows = db.all<{ key: string; value: string }>("SELECT key, value FROM settings WHERE deleted = 0 AND key LIKE 'bill:%' ORDER BY key");
  if (rows.length === 0) return [];
  const cards = db.all<{ id: string; institution: string; last4: string | null }>("SELECT id, institution, last4 FROM accounts WHERE deleted = 0 AND is_own = 1 AND kind = 'card' ORDER BY id");
  return rows.flatMap((r) => {
    const k = parse(r.value);
    if (!k) return [];
    const mine = k.kind === "card" ? cards.filter((c) => c.last4 === k.last4) : [];
    const card = mine.find((c) => word(c.institution) === word(k.bank)) ?? (mine.length === 1 ? mine[0] : undefined);
    return [{ ...k, key: r.key.slice(ROW.length), cardId: card?.id ?? null, name: k.kind === "card" ? `${k.bank} card xx${k.last4} bill` : `${k.bank} loan EMI` }];
  });
}

/** The least to pay for a bill the bank wrote about, or null. */
export function leastToPay(db: SqlDb, dueOn: string, amountPaise: number): number | null {
  return billNotices(db).find((n) => n.dueOn === dueOn && n.totalPaise === amountPaise)?.minPaise ?? null;
}

/** An entry that a bill may belong to. */
export interface BillEntry {
  id: string;
  kind: string;
  name: string;
  amount: number;
  /** The card its payments were for. */
  card: string | null;
  edit: RecurringEdit;
  /** The due date without the bank. */
  due: string | null;
  iv: Interval;
  day: number | null;
}

export interface BillStand {
  due: string;
  /** The amount of the bill, while it is open. */
  amount: number | null;
  paidOn: string | null;
  open: boolean;
  /** Never paid, as far as the app can see, and too long ago to remind about. */
  old: boolean;
}

/** A bill not seen paid for this long is no longer followed. */
const GIVE_UP_DAYS = 45;
/** The bank writes every month there is something to pay. Without a word by then, there was nothing to pay. */
const NO_BILL_DAYS = 3;

/** The bills of one run of detectRecurring: each belongs to one entry. */
export class BillTold {
  private readonly notices: BillNotice[];
  private readonly taken = new Set<string>();

  constructor(
    private readonly db: SqlDb,
    private readonly payments: readonly Payment[],
    private readonly edits: Map<string, RecurringEdit>,
    private readonly today: string,
  ) {
    this.notices = billNotices(db);
  }

  /** Is this the entry of a card the bank wrote about, without a chain of payments yet? */
  isCardEntry(id: string): boolean {
    return this.notices.some((n) => n.cardId !== null && id === `card-bill:${n.cardId}`);
  }

  /** The bills that no entry took. */
  left(): BillNotice[] {
    return this.notices.filter((n) => !this.taken.has(n.key));
  }

  take(e: BillEntry): BillStand | null {
    const n = this.notices.find((x) => !this.taken.has(x.key) && this.fits(x, e));
    if (!n) return null;
    this.taken.add(n.key);
    return this.stand(n, e.edit, e.due, e.iv, e.day);
  }

  private fits(n: BillNotice, e: BillEntry): boolean {
    if (e.kind !== n.kind) return false;
    if (n.kind === "emi") return nearAmount(n.totalPaise, e.amount, 2);
    if (e.card !== null) return e.card === n.cardId;
    const digits: string[] = e.name.match(/(?<!\d)\d{4}(?!\d)/g) ?? [];
    return digits.length > 0 ? digits.includes(n.last4 ?? "") : e.name.toUpperCase().split(/[^A-Z]+/).includes(word(n.bank));
  }

  /** Where the bill stands: open until enough of it was paid, then the next one a month later. */
  stand(n: BillNotice, edit: RecurringEdit, due: string | null, iv: Interval, day: number | null): BillStand {
    const paidOn = this.paidOn(n, edit);
    if (paidOn === null) {
      // A due date you typed after the last payment stays yours.
      const yours = edit.dueOn !== undefined && edit.dueOn === due && dayDiff(edit.dueOn, n.toldOn) >= 0 ? edit.dueOn : null;
      const on = yours ?? (due !== null && due > n.dueOn && dayDiff(this.today, n.dueOn) > GIVE_UP_DAYS ? due : n.dueOn);
      const old = dayDiff(this.today, on) > GIVE_UP_DAYS;
      return { due: on, amount: old ? null : n.totalPaise, paidOn: null, open: !old, old };
    }
    let next = due !== null && dayDiff(due, n.dueOn) > iv.length / 2 ? due : nextDue(iv, n.dueOn, day);
    if (n.kind === "card") while (dayDiff(this.today, next) > NO_BILL_DAYS) next = nextDue(iv, next, day);
    return { due: next, amount: null, paidOn, open: false, old: false };
  }

  /** The day the bill was paid: enough money since the bank wrote about it, or your word. */
  private paidOn(n: BillNotice, edit: RecurringEdit): string | null {
    const ids = [`bill-notice:${n.key}`, ...(n.cardId ? [`card-bill:${n.cardId}`] : [])];
    const said = [edit, ...ids.map((id) => this.edits.get(id))].flatMap((e) => (e?.paidOn && e.paidOn >= n.toldOn ? [e.paidOn] : [])).sort()[0];
    if (said) return said;
    const need = n.minPaise ?? n.totalPaise;
    let sum = 0;
    for (const p of this.paidFor(n)) {
      sum += p.amount;
      // Banks round: a rupee short is paid.
      if (sum >= need - 100) return p.day;
    }
    return null;
  }

  private paidFor(n: BillNotice): { day: string; amount: number }[] {
    const since = this.payments.filter((p) => p.day >= n.toldOn);
    if (n.kind === "emi") return since.filter((p) => p.kind !== "income" && (p.kind === "emi" || p.kind === null) && nearAmount(p.amount, n.totalPaise, 2));
    const onlyCard = this.notices.filter((x) => x.kind === "card").length === 1 && this.db.all<{ n: number }>("SELECT count(*) AS n FROM accounts WHERE deleted = 0 AND is_own = 1 AND kind = 'card'")[0]!.n <= 1;
    const bank = since.filter((p) => {
      if (p.kind !== "card") return false;
      const digits: string[] = p.name.match(/(?<!\d)\d{4}(?!\d)/g) ?? [];
      if (digits.length > 0) return digits.includes(n.last4 ?? "");
      if (n.cardId !== null && billedCard(this.db, p.name) === n.cardId) return true;
      return onlyCard || p.amount === n.totalPaise || p.amount === n.minPaise;
    });
    if (bank.length > 0 || n.cardId === null) return bank;
    // Only the card itself reported the payment.
    return this.db
      .all<{ at: string; amount: number }>(
        `SELECT occurred_at AS at, amount_paise AS amount FROM transactions WHERE deleted = 0 AND status != 'excluded' AND direction = 'credit' AND account_id = ?
           AND category_id IN ('cat:own_move.credit_card_bill', 'cat:spending.credit_card_bill') AND datetime(occurred_at) >= datetime(?) ORDER BY datetime(occurred_at)`,
        [n.cardId, `${n.toldOn}T00:00:00+05:30`],
      )
      .map((r) => ({ day: istDay(r.at), amount: r.amount }));
  }
}
