import { beforeEach, describe, expect, it } from "vitest";
import { captureSms, type CaptureEnv } from "../src/agents/index";
import { duplicateCandidates, duplicatesOf, markDuplicate, markTwinMessages, unmarkDuplicate } from "../src/agents/duplicates";
import { runPipeline } from "../src/agents/pipeline";
import type { ParsedTxn, ProcessApi, SmsIn, SmsResult } from "../src/agents/process-api";
import { homeView, transactionDetail } from "../src/views/index";
import { FakeServer, device, newKey } from "./helpers";

const START = Date.parse("2026-12-10T10:00:00+05:30");
const iso = (seconds: number): string => new Date(START + seconds * 1000).toISOString();
const MONTH = "2026-12";

class Answers implements ProcessApi {
  answers = new Map<string, ParsedTxn>();
  async sms(messages: SmsIn[]): Promise<SmsResult[]> {
    return messages.map((m, index) => {
      const t = this.answers.get(m.body);
      return t ? { index, status: "parsed" as const, reason: null, transaction: t } : { index, status: "failed" as const, reason: "no_direction", transaction: null };
    });
  }
  async classify(): Promise<{ ref: string; label: null }[]> {
    return [];
  }
  async train(): Promise<never> {
    throw new Error("not used");
  }
  async cas(): Promise<never> {
    throw new Error("not used");
  }
  async excel(): Promise<never> {
    throw new Error("not used");
  }
  async payments(): Promise<never> {
    throw new Error("unused");
  }
  async detect(): Promise<never> {
    throw new Error("unused");
  }
  async statement(): Promise<never> {
    throw new Error("not used");
  }
}

let env: CaptureEnv;
let api: Answers;
const parsed = (seconds: number, over: Partial<ParsedTxn> = {}): ParsedTxn => ({
  amount_paise: 49900,
  direction: "debit",
  mode: "other",
  account_last4: "1234",
  account_kind: "bank",
  counterparty_raw: null,
  ref_no: null, // no reference: the app cannot tell twins from two purchases by that
  balance_after_paise: null,
  occurred_at: iso(seconds),
  codes: [],
  ...over,
});
const msg = (body: string, seconds: number, sender = "VM-HDFCBK") => ({ sender, body, receivedAt: iso(seconds) });
const live = (): Record<string, unknown>[] => env.db.all("SELECT * FROM transactions WHERE deleted = 0 AND status != 'excluded' ORDER BY occurred_at, id");
const all = (): Record<string, unknown>[] => env.db.all("SELECT * FROM transactions WHERE deleted = 0 ORDER BY occurred_at, id");
const spent = (): number => homeView(env.db, MONTH, START + 3600_000).spentPaise;
const NOW = START + 3600_000;

beforeEach(async () => {
  const d = await device(new FakeServer(), await newKey(), "dev-a", () => START);
  api = new Answers();
  env = { db: d.db, engine: d.engine, api };
  await d.engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "1234" });
});

describe("the same message delivered twice", () => {
  const BODY = "Rs.499.00 debited from A/c XX1234 on 10-12-26. Avl Bal Rs.10,501.00";

  it("is one payment: the second copy is flagged as a duplicate and not counted", async () => {
    api.answers.set(BODY, parsed(0));
    await captureSms(env, [msg(BODY, 0), msg(BODY, 40)]);
    expect(all()).toHaveLength(2); // the capture alone cannot know
    expect(await markTwinMessages(env)).toBe(1);
    expect(live()).toHaveLength(1);
    expect(spent()).toBe(49900);
    const dup = all().find((r) => r["status"] === "excluded")!;
    const keep = all().find((r) => r["status"] !== "excluded")!;
    expect(dup["duplicate_of"]).toBe(keep["id"]);
    expect(keep["duplicate_of"] ?? null).toBeNull();
  });

  it("running again changes nothing, and reading the same messages again does not bring it back", async () => {
    api.answers.set(BODY, parsed(0));
    await captureSms(env, [msg(BODY, 0), msg(BODY, 40)]);
    await markTwinMessages(env);
    expect(await markTwinMessages(env)).toBe(0);
    const again = await captureSms(env, [msg(BODY, 0), msg(BODY, 40)]);
    expect(again.known).toBe(2);
    expect(all()).toHaveLength(2);
    expect(spent()).toBe(49900);
  });

  it("the pipeline does it, so the totals are right after every sync", async () => {
    api.answers.set(BODY, parsed(0));
    await captureSms(env, [msg(BODY, 0), msg(BODY, 40)]);
    await runPipeline(env as never, { show: () => undefined }, NOW);
    expect(spent()).toBe(49900);
  });

  it("two purchases are not twins: the texts differ (a new balance), or they are hours apart", async () => {
    const second = "Rs.499.00 debited from A/c XX1234 on 10-12-26. Avl Bal Rs.10,002.00";
    api.answers.set(BODY, parsed(0));
    api.answers.set(second, parsed(40));
    await captureSms(env, [msg(BODY, 0), msg(second, 40)]);
    expect(await markTwinMessages(env)).toBe(0);
    expect(spent()).toBe(99800);

    api.answers.set("Rs.700.00 debited from A/c XX1234 on 10-12-26", parsed(0, { amount_paise: 70000 }));
    api.answers.set("Rs.700.00 debited from A/c XX1234 on 10-12-26", parsed(0, { amount_paise: 70000 }));
    await captureSms(env, [msg("Rs.700.00 debited from A/c XX1234 on 10-12-26", 0), msg("Rs.700.00 debited from A/c XX1234 on 10-12-26", 3 * 3600)]);
    expect(await markTwinMessages(env)).toBe(0);
  });

  it("the copy you labelled by hand is the one that stays", async () => {
    api.answers.set(BODY, parsed(0));
    await captureSms(env, [msg(BODY, 0), msg(BODY, 40)]);
    const [first, second] = all();
    await env.engine.upsert("transactions", { id: second!["id"] as string, label_source: "user", status: "confirmed", rule_id: "user.manual" });
    await markTwinMessages(env);
    expect(env.engine.get("transactions", second!["id"] as string)).toMatchObject({ status: "confirmed" });
    expect(env.engine.get("transactions", first!["id"] as string)).toMatchObject({ status: "excluded", duplicate_of: second!["id"] });
  });
});

describe("marking a duplicate by hand", () => {
  async function two(over: Record<string, string | number | null> = {}): Promise<[string, string]> {
    const base = { account_id: "acc-x", amount_paise: 250_000, direction: "debit", flow_type: "investment", source: "sms" };
    const a = await env.engine.upsert("transactions", { ...base, occurred_at: "2026-12-05T10:00:00+05:30", source_hash: "ha", status: "auto" });
    const b = await env.engine.upsert("transactions", { ...base, occurred_at: "2026-12-05T10:20:00+05:30", source_hash: "hb", status: "auto", ...over });
    return [a, b];
  }

  it("keeps one record, for spending and for an investment alike, and can be undone", async () => {
    const [a, b] = await two();
    expect(homeView(env.db, MONTH, NOW).groups.investments).toBe(500_000);
    await markDuplicate(env, b, a);
    expect(env.engine.get("transactions", b)).toMatchObject({ status: "excluded", duplicate_of: a });
    expect(homeView(env.db, MONTH, NOW).groups.investments).toBe(250_000);
    expect(transactionDetail(env.db, b)!.duplicateOf).toMatchObject({ id: a });
    expect(duplicatesOf(env.db, a).map((d) => d.id)).toEqual([b]);
    expect(transactionDetail(env.db, a)!.duplicates).toHaveLength(1);

    await unmarkDuplicate(env, b);
    expect(env.engine.get("transactions", b)).toMatchObject({ duplicate_of: null });
    expect((env.engine.get("transactions", b) as Record<string, unknown>)["status"]).not.toBe("excluded");
    expect(homeView(env.db, MONTH, NOW).groups.investments).toBe(500_000);
  });

  it("offers only payments that could be the same one", async () => {
    const [a, b] = await two();
    await env.engine.upsert("transactions", { account_id: "acc-x", amount_paise: 250_001, direction: "debit", occurred_at: "2026-12-05T10:05:00+05:30", source: "sms", source_hash: "hc" }); // other amount
    await env.engine.upsert("transactions", { account_id: "acc-x", amount_paise: 250_000, direction: "credit", occurred_at: "2026-12-05T10:05:00+05:30", source: "sms", source_hash: "hd" }); // other direction
    await env.engine.upsert("transactions", { account_id: "acc-x", amount_paise: 250_000, direction: "debit", occurred_at: "2026-12-09T10:05:00+05:30", source: "sms", source_hash: "he" }); // days later
    expect(duplicateCandidates(env.db, a).map((c) => c.id)).toEqual([b]);
  });

  it("refuses nonsense: itself, another amount, a loop, or a copy of a copy", async () => {
    const [a, b] = await two();
    const other = await env.engine.upsert("transactions", { account_id: "acc-x", amount_paise: 1, direction: "debit", occurred_at: "2026-12-05T10:00:00+05:30", source: "sms", source_hash: "hz" });
    await expect(markDuplicate(env, a, a)).rejects.toThrow("itself");
    await expect(markDuplicate(env, a, other)).rejects.toThrow("same");
    await markDuplicate(env, b, a);
    await expect(markDuplicate(env, a, b)).rejects.toThrow("duplicate");
    const c = await env.engine.upsert("transactions", { account_id: "acc-x", amount_paise: 250_000, direction: "debit", occurred_at: "2026-12-05T10:30:00+05:30", source: "sms", source_hash: "hc2" });
    await markDuplicate(env, c, b); // b is itself a copy of a: c is recorded as a copy of a
    expect(env.engine.get("transactions", c)).toMatchObject({ duplicate_of: a });
  });
});
