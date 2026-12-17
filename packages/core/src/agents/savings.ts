/**
 * savings: where you could spend less, and how the month splits into needs, wants and investing (CR-024).
 *
 * Budgeting and cash flow only (hard rule 8): nothing here says what to invest in. Everything is worked out on the
 * device from your own labelled payments; nothing is sent anywhere. A suggestion is a rule over your numbers with
 * the count it is based on, and "I need this, hide it" hides it for good. Rent, bills, EMIs, insurance, groceries,
 * health, tax and school costs are needs and are never suggested for cutting.
 */
import type { SqlDb } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { categorySpend, lines, NOT_LABELLED } from "../views/spend";
import { monthRange, shiftMonth } from "../views/index";

export interface SavingsEnv {
  db: SqlDb;
  engine: SyncEngine;
}

const NEED_KEYS = new Set([
  "spending.rent_and_housing",
  "spending.bills_and_utilities",
  "spending.insurance",
  "spending.groceries",
  "spending.transport_and_fuel",
  "spending.health",
  "spending.education",
  "spending.tax",
]);
const CHOICE_KEYS = new Set(["spending.food_and_dining", "spending.shopping", "spending.entertainment", "spending.travel", "spending.personal_care", "spending.gifts_and_donations"]);
// What counts against the limit for wants: the choices above and subscriptions. Money sent to people, cash, charges,
// "other" and anything not yet labelled are shown on their own, so the limit is never pushed up by money that is not a want.
const WANT_KEYS = new Set([...CHOICE_KEYS, "spending.subscriptions"]);
const key = (id: string | null): string => (id ?? "").replace(/^cat:/, "");

const REPEAT_MIN = 6;
const SMALL_PAISE = 100_000; // a payment under 1,000 rupees
const JUMP_PCT = 30;
const JUMP_MIN_PAISE = 100_000;
const SAVE_SHARE = 0.3;
const MAX_SHOWN = 5;
const DISMISSED = "suggestions.dismissed";
const TARGET = "wants.target_paise";

export type SuggestionKind = "repeat" | "jump" | "fees" | "subscriptions";

export interface Suggestion {
  id: string;
  kind: SuggestionKind;
  title: string;
  detail: string;
  spentPaise: number;
  /** About how much a month you could keep. Never a promise. */
  savingPaise: number;
  /** How many payments the suggestion is worked out from. */
  basedOn: number;
}

function setting(db: SqlDb, name: string): { id: string; value: string } | undefined {
  return db.all<{ id: string; value: string }>("SELECT id, value FROM settings WHERE deleted = 0 AND key = ?", [name])[0];
}

function dismissed(db: SqlDb): Set<string> {
  const row = setting(db, DISMISSED);
  try {
    return new Set(row ? (JSON.parse(row.value) as string[]) : []);
  } catch {
    return new Set();
  }
}

export async function dismissSuggestion(env: SavingsEnv, id: string): Promise<void> {
  const row = setting(env.db, DISMISSED);
  const next = dismissed(env.db).add(id);
  await env.engine.upsert("settings", { ...(row ? { id: row.id } : {}), key: DISMISSED, value: JSON.stringify([...next].sort()) });
}

const rupees = (paise: number): string => `Rs ${Math.round(paise / 100).toLocaleString("en-IN")}`;

/** What you could look at, biggest saving first. Rules only, over this month and last month. */
export function suggestionsFor(db: SqlDb, month: string, _now: number): Suggestion[] {
  void _now;
  const { from, to } = monthRange(month);
  const all = lines(db, from, to).filter((l) => l.categoryId !== null && l.flow === "spending");
  const out: Suggestion[] = [];

  // 1. A small payment you make again and again.
  const byPayee = new Map<string, { name: string; cat: string; paise: number; count: number; biggest: number }>();
  for (const l of all) {
    if (l.counterpartyId === null || !CHOICE_KEYS.has(key(l.categoryId))) continue;
    const e = byPayee.get(l.counterpartyId) ?? { name: l.payee, cat: key(l.categoryId), paise: 0, count: 0, biggest: 0 };
    e.paise += l.paise;
    e.count += 1;
    e.biggest = Math.max(e.biggest, l.paise);
    byPayee.set(l.counterpartyId, e);
  }
  for (const [id, e] of byPayee) {
    if (e.count < REPEAT_MIN || e.biggest >= SMALL_PAISE) continue;
    out.push({
      id: `repeat:${id}`,
      kind: "repeat",
      title: `${e.name}: ${e.count} payments`,
      detail: `${rupees(e.paise)} this month in small payments. Cutting about 3 in 10 would keep around ${rupees(Math.floor(e.paise * SAVE_SHARE))}`,
      spentPaise: e.paise,
      savingPaise: Math.floor(e.paise * SAVE_SHARE),
      basedOn: e.count,
    });
  }

  // 2. A choice category that jumped since last month.
  const before = new Map(categorySpend(db, shiftMonth(month, -1)).map((c) => [c.key, c.paise] as const));
  for (const c of categorySpend(db, month)) {
    if (c.key === null || !CHOICE_KEYS.has(c.key) || c.name === NOT_LABELLED) continue;
    const prev = before.get(c.key) ?? 0;
    const up = c.paise - prev;
    if (prev > 0 && up >= JUMP_MIN_PAISE && (up * 100) / prev >= JUMP_PCT) {
      out.push({
        id: `jump:${c.key}`,
        kind: "jump",
        title: `${c.name} is up ${Math.round((up * 100) / prev)}% on last month`,
        detail: `${rupees(c.paise)} against ${rupees(prev)}. Bringing it back would keep ${rupees(up)}`,
        spentPaise: c.paise,
        savingPaise: up,
        basedOn: c.count,
      });
    }
  }

  // 3. Bank and card charges: money for nothing.
  const fees = all.filter((l) => key(l.categoryId) === "spending.fees_and_charges");
  if (fees.length > 0) {
    const sum = fees.reduce((a, l) => a + l.paise, 0);
    out.push({
      id: "fees",
      kind: "fees",
      title: `Bank and card charges: ${rupees(sum)}`,
      detail: "Fees, penalties and interest are worth a look: many can be waived or avoided",
      spentPaise: sum,
      savingPaise: sum,
      basedOn: fees.length,
    });
  }

  // 4. Several subscriptions together.
  const subs = all.filter((l) => key(l.categoryId) === "spending.subscriptions");
  const names = new Set(subs.map((l) => l.counterpartyId ?? l.payee));
  if (names.size >= 2) {
    const sum = subs.reduce((a, l) => a + l.paise, 0);
    out.push({
      id: "subscriptions",
      kind: "subscriptions",
      title: `${names.size} subscriptions: ${rupees(sum)} a month`,
      detail: "Keep the ones you use. Up to this much could be kept by stopping the rest",
      spentPaise: sum,
      savingPaise: sum,
      basedOn: subs.length,
    });
  }

  const hidden = dismissed(db);
  return out
    .filter((s) => !hidden.has(s.id))
    .sort((a, b) => b.savingPaise - a.savingPaise || a.id.localeCompare(b.id))
    .slice(0, MAX_SHOWN);
}

export interface NeedsAndWants {
  month: string;
  incomePaise: number;
  needsPaise: number;
  wantsPaise: number;
  /** Money sent to people (family, friends). Not a need and not a want, so it has its own share. */
  peoplePaise: number;
  /** Cash, charges, other and anything not labelled yet. */
  otherPaise: number;
  investingPaise: number;
  leftPaise: number;
  /** True when more went out than came in. */
  overspent: boolean;
  needsPct: number;
  wantsPct: number;
  peoplePct: number;
  otherPct: number;
  investingPct: number;
  leftPct: number;
  /** Your monthly limit for wants, or null when you have not set one. */
  targetPaise: number | null;
  targetUsedPct: number | null;
  overTargetPaise: number;
}

const pct = (part: number, whole: number): number => (whole > 0 ? Math.round((Math.max(0, part) * 100) / whole) : 0);

export function needsAndWants(db: SqlDb, month: string): NeedsAndWants {
  const { from, to } = monthRange(month);
  let needs = 0;
  let wants = 0;
  let people = 0;
  let other = 0;
  let investing = 0;
  for (const l of lines(db, from, to)) {
    if (l.flow === "investment") investing += l.paise;
    else if (l.flow === "emi") needs += l.paise;
    else if (l.flow === "spending" && l.categoryId !== null && NEED_KEYS.has(key(l.categoryId))) needs += l.paise;
    else if (l.flow === "spending" && l.categoryId !== null && WANT_KEYS.has(key(l.categoryId))) wants += l.paise;
    else if (l.flow === "transfer_person") people += l.paise;
    else other += l.paise;
  }
  const income = db
    .all<{ n: number }>(
      "SELECT amount_paise AS n FROM transactions WHERE deleted = 0 AND status != 'excluded' AND direction = 'credit' AND flow_type = 'income' AND datetime(occurred_at) >= datetime(?) AND datetime(occurred_at) < datetime(?)",
      [from, to],
    )
    .reduce((a, r) => a + r.n, 0);
  const left = income - needs - wants - people - other - investing;
  const raw = setting(db, TARGET);
  const target = raw && Number.isInteger(Number(raw.value)) && Number(raw.value) > 0 ? Number(raw.value) : null;
  return {
    month,
    incomePaise: income,
    needsPaise: needs,
    wantsPaise: wants,
    peoplePaise: people,
    otherPaise: other,
    investingPaise: investing,
    leftPaise: left,
    overspent: left < 0,
    needsPct: pct(needs, income),
    wantsPct: pct(wants, income),
    peoplePct: pct(people, income),
    otherPct: pct(other, income),
    investingPct: pct(investing, income),
    leftPct: pct(left, income),
    targetPaise: target,
    targetUsedPct: target ? Math.round((wants * 100) / target) : null,
    overTargetPaise: target ? Math.max(0, wants - target) : 0,
  };
}

/** Set your monthly limit for wants, in paise, or null to remove it. */
export async function setWantsTarget(env: SavingsEnv, paise: number | null): Promise<void> {
  if (paise !== null && (!Number.isInteger(paise) || paise <= 0)) throw new Error("Enter an amount in whole rupees above zero");
  const row = setting(env.db, TARGET);
  if (paise === null) {
    if (row) await env.engine.remove("settings", row.id);
    return;
  }
  await env.engine.upsert("settings", { ...(row ? { id: row.id } : {}), key: TARGET, value: String(paise) });
}
