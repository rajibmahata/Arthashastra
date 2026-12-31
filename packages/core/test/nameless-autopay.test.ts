import { beforeEach, describe, expect, it } from "vitest";
import { correctLabel, detectRecurring, ensureCategories, labelPending, setKind, type LabelEnv } from "../src/agents/index";
import type { ClassifyItem, ProcessApi, UserRuleSnapshot } from "../src/agents/process-api";
import { deleteRule, previewRemember, userRuleList } from "../src/agents/rules";
import { searchHasher } from "../src/crypto/index";
import { parseSms } from "../src/sms/parse";
import { recurringView } from "../src/views/index";
import { FakeServer, device, newKey } from "./helpers";

// CR-087: "a debit by NACH" names no one. A label for one of them is for its account and amount, never for all of them.
const NOW = Date.parse("2026-12-20T10:00:00+05:30");
const FUND = "investment.mutual_funds";
const none = async (): Promise<never> => { throw new Error("unused"); };
let sent: ClassifyItem[] = [];
const classify = async (items: ClassifyItem[], rules: UserRuleSnapshot[]) => {
  sent.push(...items);
  return items.map((i) => {
    const r = rules.find((x) => JSON.stringify(x.conditions).includes(`"${i.counterparty_hmac}"`));
    return { ref: i.ref, label: r ? { flow_type: r.flow_type, category_key: r.category_key, confidence: 1, rule_id: `user.${r.id}`, label_source: "user", merchant: null } : null };
  });
};
const api = { cas: none, excel: none, sms: none, payments: none, detect: none, statement: none, train: none, classify } as unknown as ProcessApi;

let env: LabelEnv;
let sbi: string;
let other: string;
let nach: string;
let n = 0;
const debit = (day: string, rupees: number, account = sbi): Promise<string> =>
  env.engine.upsert("transactions", { account_id: account, counterparty_id: nach, occurred_at: `${day}T10:00:00+05:30`, amount_paise: rupees * 100, direction: "debit", mode: "nach", codes: '["NACH DR"]', status: "auto", source: "sms", source_hash: `h${(n += 1)}` });
const category = (id: string) => env.engine.get("transactions", id)!["category_id"];

beforeEach(async () => {
  sent = [];
  const dk = await newKey();
  const d = await device(new FakeServer(), dk, "dev-a", () => NOW);
  env = { db: d.db, engine: d.engine, api, hash: await searchHasher(dk), now: () => NOW };
  await ensureCategories(env);
  sbi = await d.engine.upsert("accounts", { kind: "bank", institution: "SBI", last4: "1234", is_own: 1 });
  other = await d.engine.upsert("accounts", { kind: "bank", institution: "HDFC Bank", last4: "1111", is_own: 1 });
  nach = await d.engine.upsert("counterparties", { kind: "merchant", name: "NACH debit", normalized: "NACH DEBIT" });
});

describe("an automatic debit without a name (CR-087)", () => {
  it("is read with its amount, account and balance", () => {
    const r = parseSms("Dear Customer, Your A/C XXXXX001234 has a debit by NACH of Rs 5,000.00 on 07/12/26. Avl Bal Rs 8,200.50. Download YONO - SBI", "2026-12-07T10:00:00+05:30");
    expect(r).toMatchObject({ status: "parsed", transaction: { amount_paise: 500_000, direction: "debit", mode: "nach", account_last4: "1234", balance_after_paise: 820_050, counterparty_raw: "NACH debit" } });
  });

  it("remembers the label for the same account and amount only", async () => {
    const past = await debit("2026-11-07", 5000);
    const loan = await debit("2026-12-05", 9000);
    const now = await debit("2026-12-07", 5000);
    const elsewhere = await debit("2026-12-07", 5000, other);
    expect(previewRemember(env, now, FUND)).toEqual({ payee: "NACH debit", autopay: true, willChange: 1, stay: 0 });
    expect((await correctLabel(env, now, FUND, { remember: true })).relabelled).toBe(1);
    const next = await debit("2027-01-07", 5000);
    await labelPending(env);
    expect([past, now, next].map(category)).toEqual(Array(3).fill(`cat:${FUND}`));
    expect([loan, elsewhere].map(category)).toEqual([null, null]);
    expect(env.engine.get("transactions", next)!["rule_id"]).toMatch(/^user\./);
    // only a hash leaves the phone
    expect(sent.every((i) => /^[0-9a-f]+$/.test(i.counterparty_hmac))).toBe(true);
  });

  it("keeps a rule for each automatic debit, shown with its amount", async () => {
    await correctLabel(env, await debit("2026-12-07", 5000), FUND, { remember: true });
    await correctLabel(env, await debit("2026-12-05", 9000), "emi.home_loan", { remember: true });
    const list = userRuleList(env);
    expect(list.map((r) => [r.payee, r.categoryKey]).sort()).toEqual([["Automatic debit of ₹5,000", FUND], ["Automatic debit of ₹9,000", "emi.home_loan"]]);
    await deleteRule(env, list[0]!.id);
    expect(userRuleList(env)).toHaveLength(1);
  });

  it("an older rule for every debit without a name no longer spreads or shows", async () => {
    await env.engine.upsert("rules", { priority: 100, layer: "user", conditions: JSON.stringify({ all: [{ op: "eq", field: "counterparty_hmac", value: env.hash("NACH DEBIT") }] }), action: JSON.stringify({ flow_type: "investment", category_key: FUND }), created_by: "user", active: 1 });
    const loan = await debit("2026-12-05", 9000);
    await labelPending(env);
    expect(category(loan)).toBeNull();
    expect(userRuleList(env)).toEqual([]);
  });

  it("two labels by hand teach the same debit, and never another one", async () => {
    await correctLabel(env, await debit("2026-10-07", 5000), FUND);
    const one = await debit("2026-11-07", 5000);
    await labelPending(env);
    expect(category(one)).toBeNull(); // one label alone never spreads
    await correctLabel(env, one, FUND);
    const same = await debit("2026-12-07", 5000);
    const loan = await debit("2026-12-05", 9000);
    await labelPending(env);
    expect(category(same)).toBe(`cat:${FUND}`);
    expect(category(loan)).toBeNull();
  });

  it("one tap on Investment makes it a mutual fund", async () => {
    const id = await debit("2026-12-07", 5000);
    await setKind(env, id, "investments");
    expect(category(id)).toBe(`cat:${FUND}`);
  });

  it("a SIP and a loan are two recurring entries", async () => {
    for (const m of ["09", "10", "11", "12"]) {
      await correctLabel(env, await debit(`2026-${m}-07`, 5000), FUND);
      await correctLabel(env, await debit(`2026-${m}-05`, 9000), "emi.home_loan");
    }
    await detectRecurring(env, NOW);
    expect(recurringView(env.db, NOW).entries.map((e) => [e.kind, e.amountPaise, e.dueOn]).sort()).toEqual([["emi", 900_000, "2027-01-05"], ["sip", 500_000, "2027-01-07"]]);
  });
});
