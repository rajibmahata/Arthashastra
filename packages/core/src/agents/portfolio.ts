/**
 * portfolio: holdings from a CAS, other assets from the Excel tracker, SIP confirmation and net
 * worth (docs/05 agent 7; AC10.x). Ids are built from the content, so importing the same file
 * again changes nothing and two devices importing it end up with the same rows.
 */
import { sha256Hex } from "../crypto/index";
import type { SqlDb, SqlValue } from "../db/types";
import type { SyncEngine } from "../sync/engine";
import { raiseAlert, lastBalance } from "./alerts";
import { addDays, dayDiff } from "./days";
import { istDay } from "./ledger";
import { ProcessHttpError, type CasResult, type ExcelMapping, type ExcelResult, type FileRequest, type ProcessApi } from "./process-api";

export interface PortfolioEnv {
  db: SqlDb;
  engine: SyncEngine;
  api: ProcessApi;
}

type Row = Record<string, SqlValue>;

const instrumentId = (key: string): string => `inst:${key}`;
const MAPPING_KEY = "excel_mapping";
const CAS_PERIOD_KEY = "cas_period";

export interface CasReport {
  instruments: number;
  holdingsUpdated: number;
  holdingsOlder: number;
  newTransactions: number;
  knownTransactions: number;
  warnings: number;
  /** Each total the statement prints against what was read: they must match to the paisa. */
  checks: { label: string; printedPaise: number; readPaise: number; ok: boolean }[];
  /** Value of all holdings read from statements, before and after this one. */
  valueBeforePaise: number;
  valueAfterPaise: number;
  /** Holdings from earlier statements that this one does not list (sold, moved, or another statement). */
  holdingsNotListed: number;
}

const holdingsValue = (env: PortfolioEnv): number =>
  Number(env.db.all<{ v: number | null }>("SELECT SUM(value_paise) AS v FROM holdings WHERE deleted = 0 AND source = 'cas'")[0]?.v ?? 0);

/** Upload a CAS and record it. Holdings only move forward in time: an older statement does not
 * overwrite a newer one. */
export async function importCas(env: PortfolioEnv, req: FileRequest): Promise<CasReport> {
  const cas = await env.api.cas(req);
  return recordCas(env, cas);
}

export async function recordCas(env: PortfolioEnv, cas: CasResult): Promise<CasReport> {
  const report: CasReport = {
    instruments: 0,
    holdingsUpdated: 0,
    holdingsOlder: 0,
    newTransactions: 0,
    knownTransactions: 0,
    warnings: cas.warning_count,
    checks: (cas.checks ?? []).map((c) => ({ label: c.label, printedPaise: c.printed_paise, readPaise: c.read_paise, ok: c.printed_paise === c.read_paise })),
    valueBeforePaise: holdingsValue(env),
    valueAfterPaise: 0,
    holdingsNotListed: 0,
  };
  const listed = new Set(cas.holdings.map((h) => `hold:${h.instrument_key}:${h.folio_last4 ?? ""}`));
  for (const i of cas.instruments) {
    const id = instrumentId(i.key);
    const have = env.engine.get("instruments", id);
    if (have && have["name"] === i.name && have["isin"] === i.isin && have["amfi_code"] === i.amfi) continue;
    await env.engine.upsert("instruments", { id, isin: i.isin, amfi_code: i.amfi, name: i.name, kind: i.kind });
    report.instruments += 1;
  }
  for (const h of cas.holdings) {
    const id = `hold:${h.instrument_key}:${h.folio_last4 ?? ""}`;
    const have = env.engine.get("holdings", id);
    if (have && String(have["as_of"] ?? "") > String(h.as_of ?? "")) {
      report.holdingsOlder += 1;
      continue;
    }
    await env.engine.upsert("holdings", {
      id,
      instrument_id: instrumentId(h.instrument_key),
      folio: h.folio_last4,
      units: h.units,
      nav: h.nav,
      value_paise: h.value_paise,
      as_of: h.as_of,
      source: "cas",
    });
    report.holdingsUpdated += 1;
  }
  const seen = new Map<string, number>();
  for (const t of cas.transactions) {
    const same = [t.instrument_key, t.folio_last4, t.date, t.kind, t.units, t.amount_paise].join("|");
    // Two equal purchases on one day are two: the second and later ones get their number in the id.
    const nth = (seen.get(same) ?? 0) + 1;
    seen.set(same, nth);
    const id = `itx:${(await sha256Hex(nth === 1 ? same : `${same}|${nth}`)).slice(0, 32)}`;
    if (env.engine.get("investment_txns", id)) {
      report.knownTransactions += 1;
      continue;
    }
    await env.engine.upsert("investment_txns", {
      id,
      instrument_id: instrumentId(t.instrument_key),
      date: t.date,
      kind: t.kind,
      units: t.units,
      amount_paise: t.amount_paise,
      matched_transaction_id: null,
    });
    report.newTransactions += 1;
  }
  await rememberCasPeriod(env, cas.period_to);
  report.valueAfterPaise = holdingsValue(env);
  report.holdingsNotListed = env.db.all<{ id: string }>("SELECT id FROM holdings WHERE deleted = 0 AND source = 'cas'").filter((r) => !listed.has(r.id)).length;
  return report;
}

async function rememberCasPeriod(env: PortfolioEnv, to: string): Promise<void> {
  const row = env.db.all<{ id: string; value: string }>("SELECT id, value FROM settings WHERE deleted = 0 AND key = ?", [CAS_PERIOD_KEY])[0];
  if (row && row.value >= to) return;
  await env.engine.upsert("settings", { ...(row ? { id: row.id } : {}), key: CAS_PERIOD_KEY, value: to });
}

// ------------------------------------------------------------------ SIP confirmation (V5, AC10.3)

export const SIP_WINDOW_DAYS = 7;
/** Stamp duty of 0.005 percent is taken from the money before units are bought, so a SIP of 5,000 shows as 4,999.75.
 * Twice that, and a paisa for rounding, is let through. */
export const stampDutyRoom = (paise: number): number => Math.ceil(paise / 10_000) + 1;

export interface SipStatus {
  transactionId: string;
  day: string;
  amountPaise: number;
  confirmed: boolean;
}

/**
 * Every SIP debit (a debit labelled mutual funds) should have a purchase of the same amount (less stamp duty) in
 * a CAS within 7 days after it. A match is recorded on the investment transaction. A debit that
 * a CAS has covered (its period reaches 7 days past the debit) with no purchase raises a
 * "SIP unconfirmed" alert, once.
 */
export async function confirmSips(env: Pick<PortfolioEnv, "db" | "engine">, now: number): Promise<SipStatus[]> {
  const debits = env.db.all<Row>(
    "SELECT * FROM transactions WHERE deleted = 0 AND direction = 'debit' AND category_id = 'cat:investment.mutual_funds' ORDER BY occurred_at, id",
  );
  const covered = env.db.all<{ value: string }>("SELECT value FROM settings WHERE deleted = 0 AND key = ?", [CAS_PERIOD_KEY])[0]?.value ?? null;
  const out: SipStatus[] = [];
  for (const d of debits) {
    const day = istDay(String(d["occurred_at"]));
    const amount = Number(d["amount_paise"]);
    const earlier = env.db.all<{ id: string }>("SELECT id FROM investment_txns WHERE deleted = 0 AND matched_transaction_id = ?", [String(d["id"])])[0];
    let matched = earlier?.id ?? null;
    if (!matched) {
      const candidate = env.db.all<{ id: string; date: string }>(
        `SELECT id, date FROM investment_txns WHERE deleted = 0 AND kind IN ('sip','purchase') AND amount_paise <= ? AND amount_paise >= ?
           AND matched_transaction_id IS NULL AND date >= ? AND date <= ? ORDER BY date, amount_paise DESC, id LIMIT 1`,
        [amount, amount - stampDutyRoom(amount), day, addDays(day, SIP_WINDOW_DAYS)],
      )[0];
      if (candidate) {
        await env.engine.upsert("investment_txns", { id: candidate.id, matched_transaction_id: String(d["id"]) });
        matched = candidate.id;
      }
    }
    out.push({ transactionId: String(d["id"]), day, amountPaise: amount, confirmed: matched !== null });
    if (!matched && covered !== null && covered >= addDays(day, SIP_WINDOW_DAYS) && dayDiff(istDay(new Date(now).toISOString()), day) >= 0) {
      await raiseAlert(env, {
        key: `sip_unconfirmed:${String(d["id"])}`,
        kind: "sip_unconfirmed",
        refTable: "transactions",
        refId: String(d["id"]),
        dueAt: new Date(now).toISOString(),
        payload: { amount_paise: amount, day: Number(day.replace(/-/g, "")) },
      });
    }
  }
  return out;
}

// ------------------------------------------------------------------ Excel tracker (AC10.4)

export class NoMapping extends Error {
  constructor() {
    super("no-mapping");
  }
}

/** First step: the sheets and a mapping the app guesses, for the owner to confirm. */
export async function proposeExcel(env: PortfolioEnv, req: FileRequest): Promise<ExcelResult> {
  return env.api.excel(req);
}

export function savedMapping(db: SqlDb): ExcelMapping | null {
  const row = db.all<{ value: string }>("SELECT value FROM settings WHERE deleted = 0 AND key = ?", [MAPPING_KEY])[0];
  return row ? (JSON.parse(row.value) as ExcelMapping) : null;
}

/** Keep the confirmed mapping; later imports of the same tracker use it. It syncs. */
export async function saveMapping(env: Pick<PortfolioEnv, "db" | "engine">, mapping: ExcelMapping): Promise<void> {
  const row = env.db.all<{ id: string }>("SELECT id FROM settings WHERE deleted = 0 AND key = ?", [MAPPING_KEY])[0];
  await env.engine.upsert("settings", { ...(row ? { id: row.id } : {}), key: MAPPING_KEY, value: JSON.stringify(mapping) });
}

export interface ExcelReport {
  created: number;
  updated: number;
  unchanged: number;
  skipped: number;
  /** Loans in the tracker: money you owe, taken away from net worth. */
  loans: number;
  /** Sheets whose columns could not be matched. */
  unreadSheets: string[];
}

/** "PPF 123456789012" is kept as "PPF xx9012": a full account number is never stored (docs/07). */
const shortNumbers = (name: string): string => name.replace(/\d(?:[ -]?\d){8,}/g, (n) => `xx${n.replace(/\D/g, "").slice(-4)}`);

/** The saved mapping is for another tracker: its columns are not in this file. */
const otherTracker = (e: unknown): boolean => e instanceof ProcessHttpError && e.code === "missing-column";

/** Import the tracker with the saved mapping. Rows are matched by name (and their order, when two have one name), so a
 * changed value updates the asset and the same file again changes nothing. Throws NoMapping when there is none, or
 * when the one saved is for a file with other columns. */
export async function importExcel(env: PortfolioEnv, req: FileRequest): Promise<ExcelReport> {
  const mapping = savedMapping(env.db);
  if (!mapping) throw new NoMapping();
  const out = await env.api.excel({ ...req, mapping }).catch((e: unknown) => {
    throw otherTracker(e) ? new NoMapping() : e;
  });
  const report: ExcelReport = { created: 0, updated: 0, unchanged: 0, skipped: out.skipped, loans: 0, unreadSheets: out.unread_sheets ?? [] };
  const seen = new Map<string, number>();
  for (const a of out.assets ?? []) {
    const name = a.name.toUpperCase().split(/\s+/).join(" ");
    const nth = (seen.get(name) ?? 0) + 1;
    seen.set(name, nth);
    const key = (await sha256Hex(nth === 1 ? name : `${name}|${nth}`)).slice(0, 24);
    const id = `asset:${key}`;
    if (a.kind === "loan") {
      report.loans += 1;
      // Before CR-063 a loan was taken for something you own.
      if (env.engine.get("other_assets", id)?.["deleted"] === 0) await env.engine.remove("other_assets", id);
      const loan = { lender: shortNumbers(a.name), principal_paise: a.value_paise, emi_paise: a.emi_paise ?? null, end_on: a.maturity_on };
      // A loan you typed yourself under the same name is this loan.
      const typed = env.db.all<{ id: string; lender: string }>("SELECT id, lender FROM loans WHERE deleted = 0 ORDER BY id").find((l) => l.lender.trim().toUpperCase().split(/\s+/).join(" ") === name);
      const loanId = nth === 1 && typed ? typed.id : `loan:${key}`;
      const had = env.engine.get("loans", loanId);
      if (had && (Object.keys(loan) as (keyof typeof loan)[]).every((k) => had[k] === loan[k])) report.unchanged += 1;
      else {
        await env.engine.upsert("loans", { id: loanId, ...loan });
        if (had) report.updated += 1;
        else report.created += 1;
      }
      continue;
    }
    const have = env.engine.get("other_assets", id);
    const next = { kind: a.kind, name: shortNumbers(a.name), value_paise: a.value_paise, maturity_on: a.maturity_on, premium_due_on: a.premium_due_on };
    if (have && (Object.keys(next) as (keyof typeof next)[]).every((k) => have[k] === next[k])) {
      report.unchanged += 1;
      continue;
    }
    await env.engine.upsert("other_assets", { id, ...next });
    if (have) report.updated += 1;
    else report.created += 1;
  }
  return report;
}

// ------------------------------------------------------------------ net worth

export interface NetWorth {
  holdingsPaise: number;
  otherAssetsPaise: number;
  cashPaise: number;
  totalPaise: number;
  /** Owed on your credit cards. Not in totalPaise: the Wealth view takes it away, like loans. */
  cardsOwedPaise: number;
}

import { owedOnCard } from "./balances";
import { cashInHand } from "./cash";
import { owedNotOwned } from "./liabilities";

const sum = (db: SqlDb, sql: string): number => db.all<{ n: number | null }>(sql)[0]?.n ?? 0;

/** What you own: holdings, other assets and the last known balance of each bank or wallet
 * account. Loans are not in here: the Wealth view takes them away (wealthView netPaise). */
export function netWorth(db: SqlDb): NetWorth {
  const holdingsPaise = sum(db, "SELECT sum(value_paise) AS n FROM holdings WHERE deleted = 0");
  const otherAssetsPaise = db
    .all<{ kind: string; name: string; n: number }>("SELECT kind, name, value_paise AS n FROM other_assets WHERE deleted = 0 AND value_paise IS NOT NULL")
    .filter((r) => !owedNotOwned(r.kind, r.name))
    .reduce((a, r) => a + r.n, 0);
  let cashPaise = 0;
  for (const a of db.all<{ id: string }>("SELECT id FROM accounts WHERE deleted = 0 AND is_own = 1 AND kind IN ('bank','wallet') AND NOT (institution = 'Cash' AND source = 'manual')")) {
    cashPaise += lastBalance(db, a.id) ?? 0;
  }
  // Cash in hand counts only when you track it, and never below zero.
  const hand = cashInHand(db);
  if (hand.tracking) cashPaise += Math.max(0, hand.inHandPaise);
  const cardsOwedPaise = db.all<{ id: string }>("SELECT id FROM accounts WHERE deleted = 0 AND is_own = 1 AND kind = 'card'").reduce((a, c) => a + owedOnCard(db, c.id).owedPaise, 0);
  return { holdingsPaise, otherAssetsPaise, cashPaise, cardsOwedPaise, totalPaise: holdingsPaise + otherAssetsPaise + cashPaise };
}
