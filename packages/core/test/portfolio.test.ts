import { beforeEach, describe, expect, it } from "vitest";
import {
  confirmSips,
  importCas,
  importExcel,
  NoMapping,
  netWorth,
  proposeExcel,
  recordCas,
  saveMapping,
  type CasResult,
  type ExcelAsset,
  type ExcelResult,
  type PortfolioEnv,
  type ProcessApi,
} from "../src/agents/index";
import { FakeServer, device, newKey } from "./helpers";

const NOW = Date.parse("2026-12-20T10:00:00+05:30");
const FUND = "Secret Growth Fund Direct";

function cas(over: Partial<CasResult> = {}): CasResult {
  return {
    source: "CAMS",
    cas_type: "DETAILED",
    period_from: "2026-01-01",
    period_to: "2026-12-15",
    instruments: [{ key: "INF000A01AB1", isin: "INF000A01AB1", amfi: "119551", name: FUND, kind: "mutual_fund" }],
    holdings: [{ instrument_key: "INF000A01AB1", folio_last4: "7890", units: "152.456", nav: "98.1234", value_paise: 1495935, as_of: "2026-12-15" }],
    transactions: [
      { instrument_key: "INF000A01AB1", folio_last4: "7890", date: "2026-11-06", kind: "sip", units: "51.2345", amount_paise: 500000, nav: "97.59" },
      { instrument_key: "INF000A01AB1", folio_last4: "7890", date: "2026-12-06", kind: "sip", units: "50.9", amount_paise: 500000, nav: "98.23" },
    ],
    warning_count: 0,
    ...over,
  };
}

const ASSETS: ExcelAsset[] = [
  { name: "HDFC FD 2028", kind: "fd", value_paise: 25000000, maturity_on: "2028-03-15", premium_due_on: null },
  { name: "PPF Account", kind: "ppf", value_paise: 14500050, maturity_on: null, premium_due_on: null },
];

class Fake implements ProcessApi {
  casResult: CasResult = cas();
  excelAssets: ExcelAsset[] = ASSETS;
  lastMapping: unknown = undefined;
  async cas() {
    return this.casResult;
  }
  async excel(req: { mapping?: unknown }): Promise<ExcelResult> {
    this.lastMapping = req.mapping;
    if (!req.mapping) {
      return { sheets: [{ name: "Assets", header_row: 2, columns: ["Particulars", "Current Value"] }], proposed: { sheet: "Assets", header_row: 2, columns: { name: "Particulars", value: "Current Value" } }, assets: null, skipped: 0 };
    }
    return { sheets: null, proposed: null, assets: this.excelAssets, skipped: 1 };
  }
  async classify(): Promise<never> {
    throw new Error("unused");
  }
  async train(): Promise<never> {
    throw new Error("unused");
  }
  async sms(): Promise<never> {
    throw new Error("unused");
  }
  async payments(): Promise<never> {
    throw new Error("unused");
  }
  async detect(): Promise<never> {
    throw new Error("unused");
  }
  async statement(): Promise<never> {
    throw new Error("unused");
  }
}

const FILE = { file: new Blob(["x"]), filename: "a.pdf", passwordProtected: false };
let env: PortfolioEnv;
let api: Fake;
let server: FakeServer;
let dk: Uint8Array;

beforeEach(async () => {
  server = new FakeServer();
  dk = await newKey();
  const d = await device(server, dk, "dev-a", () => NOW);
  api = new Fake();
  env = { db: d.db, engine: d.engine, api };
});

const count = (table: string): number => env.db.all(`SELECT 1 FROM ${table} WHERE deleted = 0`).length;

describe("CAS import (AC10.1, AC10.2)", () => {
  it("records instruments, holdings and investment transactions; again changes nothing", async () => {
    const first = await importCas(env, FILE);
    expect(first).toMatchObject({ instruments: 1, holdingsUpdated: 1, newTransactions: 2, knownTransactions: 0 });
    expect(env.db.all("SELECT name, isin, amfi_code, kind FROM instruments")).toEqual([{ name: FUND, isin: "INF000A01AB1", amfi_code: "119551", kind: "mutual_fund" }]);
    expect(env.db.all("SELECT units, nav, value_paise, folio, as_of, source FROM holdings")).toEqual([
      { units: "152.456", nav: "98.1234", value_paise: 1495935, folio: "7890", as_of: "2026-12-15", source: "cas" },
    ]);
    const again = await importCas(env, FILE);
    expect(again).toMatchObject({ instruments: 0, newTransactions: 0, knownTransactions: 2 });
    expect([count("instruments"), count("holdings"), count("investment_txns")]).toEqual([1, 1, 2]);
  });

  it("a newer statement updates the holding; an older one does not overwrite it", async () => {
    await recordCas(env, cas());
    const newer = cas({ holdings: [{ ...cas().holdings[0]!, units: "200", value_paise: 2000000, as_of: "2027-01-15" }], period_to: "2027-01-15", transactions: [] });
    await recordCas(env, newer);
    expect(env.db.all<{ units: string }>("SELECT units FROM holdings")[0]!.units).toBe("200");
    const report = await recordCas(env, cas());
    expect(report.holdingsOlder).toBe(1);
    expect(env.db.all<{ units: string }>("SELECT units FROM holdings")[0]!.units).toBe("200");
  });

  it("a monthly statement updates the value, reports the checks and flags holdings it no longer lists", async () => {
    const first = await recordCas(env, cas({ checks: [{ label: "Shares", printed_paise: 1495935, read_paise: 1495935 }] }));
    expect(first.valueBeforePaise).toBe(0);
    expect(first.valueAfterPaise).toBe(1495935);
    expect(first.checks).toEqual([{ label: "Shares", printedPaise: 1495935, readPaise: 1495935, ok: true }]);
    const next = cas({
      period_to: "2027-01-15",
      holdings: [{ instrument_key: "INF000A01AB1", folio_last4: "7890", units: "160", nav: "100", value_paise: 1600000, as_of: "2027-01-15" }],
      checks: [{ label: "Shares", printed_paise: 1600000, read_paise: 1500000 }],
    });
    const report = await recordCas(env, next);
    expect(report.valueBeforePaise).toBe(1495935);
    expect(report.valueAfterPaise).toBe(1600000);
    expect(report.checks[0]!.ok).toBe(false);
    expect(report.holdingsNotListed).toBe(0);
    // A later statement that lists only a new holding leaves the first one in place and says so.
    const other = cas({
      period_to: "2027-02-15",
      instruments: [{ key: "INE999Z01019", isin: "INE999Z01019", amfi: null, name: "Some Share", kind: "equity" }],
      holdings: [{ instrument_key: "INE999Z01019", folio_last4: null, units: "10", nav: "100", value_paise: 100000, as_of: "2027-02-15" }],
      transactions: [],
    });
    const third = await recordCas(env, other);
    expect(third.holdingsNotListed).toBe(1);
    expect(third.valueAfterPaise).toBe(1700000);
  });

  it("an older server that sends no checks still imports", async () => {
    const report = await recordCas(env, cas());
    expect(report.checks).toEqual([]);
  });

  it("demat holdings (equity, NPS) are recorded the same way", async () => {
    await recordCas(env, cas({
      source: "NSDL",
      cas_type: null,
      instruments: [
        { key: "INE000A01010", isin: "INE000A01010", amfi: null, name: "Some Ltd", kind: "equity" },
        { key: "nps:nps-e-tier-i", isin: null, amfi: null, name: "NPS E Tier I", kind: "nps" },
      ],
      holdings: [
        { instrument_key: "INE000A01010", folio_last4: null, units: "10", nav: "250.5", value_paise: 250500, as_of: "2026-12-31" },
        { instrument_key: "nps:nps-e-tier-i", folio_last4: null, units: "10.5", nav: "50", value_paise: 52500, as_of: "2026-12-31" },
      ],
      transactions: [],
    }));
    expect(netWorth(env.db).holdingsPaise).toBe(303000);
  });

  it("two devices importing the same CAS end with the same rows", async () => {
    await importCas(env, FILE);
    await env.engine.sync();
    const d = await device(server, dk, "dev-b", () => NOW);
    const other: PortfolioEnv = { db: d.db, engine: d.engine, api };
    await recordCas(other, cas());
    await other.engine.sync();
    await env.engine.sync();
    for (const e of [env, other]) {
      expect(e.db.all("SELECT 1 FROM holdings WHERE deleted = 0")).toHaveLength(1);
      expect(e.db.all("SELECT 1 FROM investment_txns WHERE deleted = 0")).toHaveLength(2);
      expect(e.db.all("SELECT 1 FROM instruments WHERE deleted = 0")).toHaveLength(1);
    }
  });

  it("the server never sees the fund name", async () => {
    await importCas(env, FILE);
    await env.engine.sync();
    const text = (await server.stored()).map((b) => Buffer.from(b).toString("latin1")).join("");
    expect(text).not.toContain("Secret Growth");
  });
});

describe("SIP confirmation (AC10.3)", () => {
  const sipDebit = (day: string, amount = 500000) =>
    env.engine.upsert("transactions", { occurred_at: `${day}T10:00:00+05:30`, amount_paise: amount, direction: "debit", category_id: "cat:investment.mutual_funds", status: "auto", source: "sms", source_hash: `h-${day}-${amount}` });

  it("a SIP debit is confirmed by a purchase of the same amount within 7 days after it", async () => {
    const debit = await sipDebit("2026-12-05");
    await recordCas(env, cas());
    const [status] = await confirmSips(env, NOW);
    expect(status).toMatchObject({ transactionId: debit, confirmed: true });
    expect(env.db.all<{ matched_transaction_id: string }>("SELECT matched_transaction_id FROM investment_txns WHERE matched_transaction_id IS NOT NULL")).toEqual([{ matched_transaction_id: debit }]);
    expect(env.db.all("SELECT 1 FROM alerts")).toHaveLength(0);
  });

  it("one purchase confirms one debit only; a debit nothing matches raises one alert once a CAS covers it", async () => {
    await sipDebit("2026-12-05");
    const orphan = await sipDebit("2026-12-04"); // same amount, but the one purchase is already taken
    await recordCas(env, cas({ transactions: [cas().transactions[1]!] }));
    const statuses = await confirmSips(env, NOW);
    expect(statuses.filter((s) => s.confirmed)).toHaveLength(1);
    const alerts = env.db.all<{ ref_id: string; kind: string }>("SELECT ref_id, kind FROM alerts");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]!.kind).toBe("sip_unconfirmed");
    expect([orphan, ...statuses.map((s) => s.transactionId)]).toContain(alerts[0]!.ref_id);
    await confirmSips(env, NOW);
    expect(env.db.all("SELECT 1 FROM alerts")).toHaveLength(1);
  });

  it("no alert while no CAS covers the days after the debit", async () => {
    await sipDebit("2026-12-14");
    await recordCas(env, cas({ transactions: [] })); // period ends 2026-12-15: only one day after
    await confirmSips(env, NOW);
    expect(env.db.all("SELECT 1 FROM alerts")).toHaveLength(0);
  });
});

describe("Excel tracker (AC10.4)", () => {
  it("proposes a mapping, saves it, imports, updates and updates net worth", async () => {
    const proposal = await proposeExcel(env, FILE);
    expect(proposal.proposed?.columns).toEqual({ name: "Particulars", value: "Current Value" });
    await expect(importExcel(env, FILE)).rejects.toBeInstanceOf(NoMapping);
    await saveMapping(env, proposal.proposed!);
    expect(await importExcel(env, FILE)).toEqual({ created: 2, updated: 0, unchanged: 0, skipped: 1, loans: 0, unreadSheets: [] });
    expect(api.lastMapping).toEqual(proposal.proposed);
    expect(await importExcel(env, FILE)).toMatchObject({ created: 0, unchanged: 2 });
    await recordCas(env, cas());
    await env.engine.upsert("accounts", { id: "acc-1", kind: "bank", institution: "HDFC", last4: "1234" });
    await env.engine.upsert("transactions", { account_id: "acc-1", occurred_at: "2026-12-10T10:00:00+05:30", amount_paise: 100, direction: "debit", balance_after_paise: 900000, status: "auto", source: "sms", source_hash: "h" });
    expect(netWorth(env.db)).toEqual({ holdingsPaise: 1495935, otherAssetsPaise: 39500050, cashPaise: 900000, cardsOwedPaise: 0, totalPaise: 41895985 });
    // the tracker changes: the asset is updated, not duplicated
    api.excelAssets = [{ ...ASSETS[0]!, value_paise: 26000000 }, ASSETS[1]!];
    expect(await importExcel(env, FILE)).toMatchObject({ updated: 1, unchanged: 1 });
    expect(count("other_assets")).toBe(2);
    expect(netWorth(env.db).otherAssetsPaise).toBe(40500050);
  });

  it("the saved mapping reaches the other device", async () => {
    await saveMapping(env, { sheet: "Assets", header_row: 2, columns: { name: "Particulars", value: "Current Value" } });
    await env.engine.sync();
    const d = await device(server, dk, "dev-b", () => NOW);
    const other: PortfolioEnv = { db: d.db, engine: d.engine, api };
    await other.engine.sync();
    expect(await importExcel(other, FILE)).toMatchObject({ created: 2 });
  });
});
