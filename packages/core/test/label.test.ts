import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { beforeEach, describe, expect, it } from "vitest";
import {
  correctLabel,
  ensureCategories,
  ensureInvestmentCategory,
  labelPending,
  retrainIfDue,
  reviewQueue,
  saveNote,
  spendingTotal,
  SYSTEM_CATEGORIES,
  type LabelEnv,
} from "../src/agents/index";
import type { ClassifyItem, LabelResult, ProcessApi, TrainResult, UserRuleSnapshot } from "../src/agents/process-api";
import { categoryGroups, deleteRule, previewRemember, setRuleActive, userRuleList } from "../src/agents/rules";
import { searchHasher } from "../src/crypto/index";
import type { Weights } from "../src/ml/index";
import { LabelMemory, words } from "../src/ml/memory";
import { activityList, homeView, listOf } from "../src/views/index";
import { FakeServer, device, newKey } from "./helpers";

const parity = JSON.parse(readFileSync(resolve(__dirname, "../../../fixtures/ml-parity.json"), "utf8")) as { weights: Weights };
const START = Date.parse("2026-12-01T10:00:00+05:30");
const FOOD = "spending.food_and_dining";
const DIRECTORY: Record<string, string> = { SWIGGY: FOOD, ZOMATO: FOOD };

/** A stand-in for /process/classify: the same order of layers, a tiny directory. */
class Fake implements ProcessApi {
  calls = 0;
  trainWith: TrainResult = { trained: false, reason: "unset", weights: null, eval_accuracy: null };
  async classify(items: ClassifyItem[], rules: UserRuleSnapshot[]) {
    this.calls += 1;
    return items.map((i) => {
      let label: LabelResult | null = null;
      const rule = rules.find((r) => JSON.stringify(r.conditions).includes(i.counterparty_hmac) && i.counterparty_hmac !== "");
      if (rule) label = { flow_type: rule.flow_type, category_key: rule.category_key, confidence: 1, rule_id: `user.${rule.id}`, label_source: "user", merchant: null };
      else if (i.own_payment_id_kind === "card" && i.direction === "debit")
        label = { flow_type: "own_move", category_key: "own_move.credit_card_bill", confidence: 1, rule_id: "sys.own.card_bill", label_source: "ownership", merchant: null };
      else if (i.own_payment_id_kind === "upi")
        label = { flow_type: "own_move", category_key: "own_move.self_transfer", confidence: 1, rule_id: "sys.own.upi_transfer", label_source: "ownership", merchant: null };
      else if (i.counterparty && DIRECTORY[i.counterparty.toUpperCase()])
        label = { flow_type: "spending", category_key: DIRECTORY[i.counterparty.toUpperCase()]!, confidence: 0.9, rule_id: "dir.test", label_source: "directory", merchant: i.counterparty };
      return { ref: i.ref, label };
    });
  }
  async train() {
    return this.trainWith;
  }
  async sms(): Promise<never> {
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

let env: LabelEnv;
let api: Fake;
let server: FakeServer;
let dk: Uint8Array;

async function mk(e: LabelEnv, name: string | null, over: Record<string, string | number | null> = {}): Promise<string> {
  let cp: string | null = null;
  if (name) {
    const norm = name.toUpperCase();
    const found = e.db.all<{ id: string }>("SELECT id FROM counterparties WHERE normalized = ?", [norm])[0];
    cp = found?.id ?? (await e.engine.upsert("counterparties", { kind: "merchant", name, normalized: norm }));
  }
  return e.engine.upsert("transactions", {
    occurred_at: "2026-12-02T10:00:00+05:30",
    amount_paise: 25000,
    direction: "debit",
    mode: "upi",
    codes: JSON.stringify(["UPI"]),
    status: "auto",
    source: "sms",
    source_hash: `h-${Math.random()}`,
    counterparty_id: cp,
    ...over,
  });
}
const row = (e: LabelEnv, id: string) => e.engine.get("transactions", id)!;

beforeEach(async () => {
  server = new FakeServer();
  dk = await newKey();
  const d = await device(server, dk, "dev-a", () => START);
  api = new Fake();
  env = { db: d.db, engine: d.engine, api, hash: await searchHasher(dk), now: () => START };
});

describe("categories", () => {
  it("are the system categories with permanent ids, added once", async () => {
    expect(await ensureCategories(env)).toBe(SYSTEM_CATEGORIES.length);
    expect(await ensureCategories(env)).toBe(0);
    expect(env.engine.get("categories", "cat:spending.groceries")).toMatchObject({ key: "spending.groceries", parent_id: "cat:spending", flow_type: "spending" });
  });

  it("include PLI under Investment", async () => {
    await ensureCategories(env);
    expect(env.engine.get("categories", "cat:investment.pli")).toMatchObject({ parent_id: "cat:investment", flow_type: "investment", level: 2 });
  });

  it("Other investment with a typed name becomes your own investment category, reused by name", async () => {
    await ensureCategories(env);
    expect(await ensureInvestmentCategory(env, "   ")).toBeNull();
    const key = (await ensureInvestmentCategory(env, "  Sukanya   Samriddhi "))!;
    expect(key).toMatch(/^investment\.own_/);
    expect(env.engine.get("categories", `cat:${key}`)).toMatchObject({ key, name: "Sukanya Samriddhi", parent_id: "cat:investment", flow_type: "investment", level: 2, is_system: 0 });
    expect(await ensureInvestmentCategory(env, "sukanya samriddhi")).toBe(key);
    expect(await ensureInvestmentCategory(env, "gold")).toBe("investment.gold");
    const t = await mk(env, "SSY ACCOUNT");
    await correctLabel(env, t, key);
    expect(row(env, t)).toMatchObject({ category_id: `cat:${key}`, flow_type: "investment", label_source: "user" });
    const item = activityList(env.db, { filter: "investments" }).find((i) => i.id === t);
    expect(item?.categoryLabel).toContain("Sukanya Samriddhi");
  });
});

describe("label agent", () => {
  it("labels with provenance and sends the rest to review (AC7.4: no LLM involved)", async () => {
    const known = await mk(env, "SWIGGY");
    const unknown = await mk(env, "XQZ LOCAL STORE");
    const r = await labelPending(env);
    expect(r).toMatchObject({ labelled: 1, byRule: 1, review: 1 });
    expect(row(env, known)).toMatchObject({ category_id: `cat:${FOOD}`, flow_type: "spending", rule_id: "dir.test", label_source: "directory", confidence: 0.9, status: "auto" });
    expect(row(env, unknown)).toMatchObject({ category_id: null, status: "needs_review" });
    expect(reviewQueue(env.db).map((t) => t["id"])).toEqual([unknown]);
    // running again changes nothing and asks the server only for the review items
    expect(await labelPending(env)).toMatchObject({ labelled: 0, review: 1 });
  });

  it("AC7.3: card bills and self transfers never count as spending", async () => {
    const card = await env.engine.upsert("accounts", { kind: "card", institution: "HDFC", last4: "5678" });
    await env.engine.upsert("payment_ids", { account_id: card, kind: "card", value: "5678" });
    await env.engine.upsert("payment_ids", { account_id: card, kind: "upi", value: "ME@OKBANK" });
    await mk(env, "SWIGGY", { amount_paise: 30000 });
    await mk(env, "HDFC CARD 5678 PAYMENT", { amount_paise: 1_000_000 });
    await mk(env, "ME@OKBANK", { amount_paise: 500_000 });
    await labelPending(env);
    expect(spendingTotal(env.db, "2026-12-01", "2027-01-01")).toBe(30000);
    const flows = env.db.all<{ flow_type: string }>("SELECT flow_type FROM transactions ORDER BY amount_paise").map((r) => r.flow_type);
    expect(flows).toEqual(["spending", "own_move", "own_move"]);
  });
});

describe("your corrections (AC7.2)", () => {
  it("remember makes a rule, relabels the past, labels the future, and never touches hand labels", async () => {
    const a = await mk(env, "XQZ LOCAL STORE");
    const b = await mk(env, "XQZ LOCAL STORE", { amount_paise: 9000 });
    const other = await mk(env, "SOMEONE ELSE");
    const done = await correctLabel(env, a, "spending.groceries", { remember: true });
    expect(done.relabelled).toBe(1);
    expect(row(env, a)).toMatchObject({ rule_id: "user.manual", label_source: "user", status: "confirmed", confidence: 1 });
    const ruleId = env.db.all<{ id: string }>("SELECT id FROM rules WHERE deleted = 0")[0]!.id;
    expect(row(env, b)).toMatchObject({ category_id: "cat:spending.groceries", rule_id: `user.${ruleId}`, label_source: "user" });
    expect(row(env, other)["category_id"]).toBeNull();
    // the future: a new payment of the same payee is labelled by the rule
    const later = await mk(env, "XQZ LOCAL STORE", { amount_paise: 100 });
    await labelPending(env);
    expect(row(env, later)).toMatchObject({ category_id: "cat:spending.groceries", rule_id: `user.${ruleId}` });
    // a different choice on one of them later stays, even after another rule run
    await correctLabel(env, b, "spending.shopping");
    await correctLabel(env, a, "spending.groceries", { remember: true });
    expect(row(env, b)).toMatchObject({ category_id: "cat:spending.shopping", rule_id: "user.manual" });
  });

  it("reaches the other device: rule, past labels and future payments", async () => {
    const a = await mk(env, "XQZ LOCAL STORE");
    const past = await mk(env, "XQZ LOCAL STORE", { amount_paise: 9000 });
    await correctLabel(env, a, "spending.groceries", { remember: true });
    await env.engine.sync();
    const d = await device(server, dk, "dev-b", () => START);
    const other: LabelEnv = { db: d.db, engine: d.engine, api, hash: env.hash, now: () => START };
    await other.engine.sync();
    expect(row(other, past)).toMatchObject({ category_id: "cat:spending.groceries", label_source: "user" });
    const fresh = await mk(other, "XQZ LOCAL STORE", { amount_paise: 100 });
    await labelPending(other);
    expect(row(other, fresh)["category_id"]).toBe("cat:spending.groceries");
  });
});

describe("learned model on the device", () => {
  it("trains after 20 new confirmed labels, then labels what the rules cannot", async () => {
    for (let i = 0; i < 20; i++) await correctLabel(env, await mk(env, `SHOP ${i}`), "spending.groceries");
    expect(await retrainIfDue(env)).toEqual({ trained: false, reason: "unset" });
    api.trainWith = { trained: true, reason: null, weights: parity.weights as unknown as Record<string, unknown>, eval_accuracy: 0.9 };
    expect(await retrainIfDue(env, 21)).toEqual({ trained: false, reason: "not-enough-new-labels" });
    expect(await retrainIfDue(env)).toEqual({ trained: true });
    const id = await mk(env, "FRESH MART", { mode: "upi", codes: '["UPI"]', amount_paise: 20_000 });
    const r = await labelPending(env);
    expect(r.byModel).toBe(1);
    expect(row(env, id)).toMatchObject({ category_id: "cat:spending.groceries", label_source: "ml", status: "auto" });
    expect(String(row(env, id)["rule_id"])).toMatch(/^ml\./);
  });

  it("keeps the current model when a new one is clearly worse", async () => {
    for (let i = 0; i < 60; i++) await correctLabel(env, await mk(env, `SHOP ${i}`), "spending.groceries");
    api.trainWith = { trained: true, reason: null, weights: parity.weights as unknown as Record<string, unknown>, eval_accuracy: 0.9 };
    expect(await retrainIfDue(env, 20)).toEqual({ trained: true });
    // the stored model learned from 36 labels (fixture), so 24 of the 60 are new
    api.trainWith = { ...api.trainWith, eval_accuracy: 0.5 };
    expect(await retrainIfDue(env, 20)).toEqual({ trained: false, reason: "worse-than-current" });
    expect(env.db.all("SELECT 1 FROM ml_models WHERE deleted = 0")).toHaveLength(1);
  });
});

describe("your rules (S9)", () => {
  it("previews what remember would do, lists the rule, switches it off and deletes it", async () => {
    await ensureCategories(env);
    const a = await mk(env, "XQZ LOCAL STORE");
    const b = await mk(env, "XQZ LOCAL STORE", { amount_paise: 9000 });
    const c = await mk(env, "XQZ LOCAL STORE", { amount_paise: 7000 });
    await correctLabel(env, c, "spending.shopping"); // by hand: stays
    expect(previewRemember(env, a, "spending.groceries")).toEqual({ payee: "XQZ LOCAL STORE", autopay: false, willChange: 1, stay: 1 });
    expect(userRuleList(env)).toEqual([]);

    await correctLabel(env, a, "spending.groceries", { remember: true });
    const [rule] = userRuleList(env);
    expect(rule).toMatchObject({ payee: "XQZ LOCAL STORE", categoryKey: "spending.groceries", categoryName: "Groceries", active: true, labelled: 1 });
    expect(row(env, b)["category_id"]).toBe("cat:spending.groceries");

    await setRuleActive(env, rule!.id, false);
    const later = await mk(env, "XQZ LOCAL STORE", { amount_paise: 100 });
    await labelPending(env);
    expect(row(env, later)["category_id"]).not.toBe("cat:spending.groceries");
    expect(userRuleList(env)[0]!.active).toBe(false);

    await deleteRule(env, rule!.id);
    expect(userRuleList(env)).toEqual([]);
    expect(row(env, b)["category_id"]).toBe("cat:spending.groceries"); // earlier labels stay
  });

  it("groups categories with counts", async () => {
    await ensureCategories(env);
    const groups = categoryGroups(env.db);
    expect(groups.map((g) => g.flow)).toContain("spending");
    expect(groups.find((g) => g.flow === "spending")!.items.find((i) => i.key === "spending.groceries")).toMatchObject({ name: "Groceries" });
  });
});

describe("moving a payment between categories (CR-050)", () => {
  it("a payment you move from Shopping to Investment leaves Expenses and shows in Investments, and stays inside spend", async () => {
    await ensureCategories(env);
    const id = await mk(env, "ZERODHA BROKING", { amount_paise: 500_000, flow_type: "spending", category_id: "cat:spending.shopping" });
    const ids = (f: "spending" | "investments") => activityList(env.db, { filter: f }).map((t) => t.id);
    expect(ids("spending")).toContain(id);
    expect(ids("investments")).not.toContain(id);
    const before = spendingTotal(env.db, "2026-12-01", "2027-01-01");
    await correctLabel(env, id, "investment.stocks_and_etfs");
    expect(row(env, id)).toMatchObject({ flow_type: "investment", category_id: "cat:investment.stocks_and_etfs", rule_id: "user.manual" });
    expect(ids("spending")).not.toContain(id);
    expect(ids("investments")).toContain(id);
    expect(spendingTotal(env.db, "2026-12-01", "2027-01-01")).toBe(before);
    const home = homeView(env.db, "2026-12", START);
    expect(home.groups.investments).toBe(500_000);
    expect(listOf("debit", "investment")).toBe("investments");
    expect(listOf("debit", "spending")).toBe("expenses");
  });
});

describe("learning from your notes and corrections on the phone (CR-050)", () => {
  it("a note you used before labels a new payment the same way, with no server call", async () => {
    const first = await mk(env, "ACME PAYMENTS", { notes: "Monthly SIP" });
    await correctLabel(env, first, "investment.mutual_funds");
    const next = await mk(env, "SOME OTHER GATEWAY", { status: "needs_review" });
    const calls = api.calls;
    const r = await saveNote(env, next, "monthly sip");
    expect(api.calls).toBe(calls);
    expect(r.category).toBe("investment.mutual_funds");
    expect(row(env, next)).toMatchObject({ category_id: "cat:investment.mutual_funds", flow_type: "investment", rule_id: "memory.note", label_source: "ml", status: "auto" });
  });

  it("two labels for a payee teach the nearest match; one label alone does not spread", async () => {
    const a = await mk(env, "RAMESH KIRANA STORE");
    const waiting = await mk(env, "RAMESH KIRANA STORE", { status: "needs_review", amount_paise: 12000 });
    expect((await correctLabel(env, a, "spending.groceries")).learned).toBe(0);
    expect(row(env, waiting)["category_id"]).toBeNull();
    const b = await mk(env, "RAMESH KIRANA STORE", { amount_paise: 30000 });
    expect((await correctLabel(env, b, "spending.groceries")).learned).toBe(1);
    expect(row(env, waiting)).toMatchObject({ category_id: "cat:spending.groceries", rule_id: "memory.nearest", label_source: "ml" });
  });

  it("new payments are labelled from memory before system rules, after your own rules; your label always wins", async () => {
    for (const amt of [10000, 20000]) await correctLabel(env, await mk(env, "SWIGGY", { amount_paise: amt }), "spending.groceries");
    const fresh = await mk(env, "SWIGGY", { amount_paise: 15000 });
    const r = await labelPending(env);
    expect(r.byMemory).toBe(1);
    expect(row(env, fresh)).toMatchObject({ category_id: "cat:spending.groceries", rule_id: "memory.nearest" });
    // a hand label is never changed by a later note
    await correctLabel(env, fresh, "spending.food_and_dining");
    expect((await saveNote(env, fresh, "dinner")).category).toBeNull();
    expect(row(env, fresh)).toMatchObject({ category_id: `cat:${FOOD}`, rule_id: "user.manual", notes: "dinner" });
  });

  it("never learns across money in and money out, and ignores reference numbers", async () => {
    const m = new LabelMemory([
      { payee: "ACME", note: "", mode: "upi", direction: "debit", codes: [], category: "spending.shopping" },
      { payee: "ACME", note: "", mode: "upi", direction: "debit", codes: [], category: "spending.shopping" },
    ]);
    expect(m.guess({ payee: "ACME", note: "", mode: "upi", direction: "credit", codes: [] })).toBeNull();
    expect(m.guess({ payee: "ACME", note: "", mode: "upi", direction: "debit", codes: [] })).toMatchObject({ category: "spending.shopping", how: "nearest", support: 2 });
    expect(words("UPI 123456789012 acme")).toEqual(["UPI", "ACME"]);
  });
});
