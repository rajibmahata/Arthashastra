import { beforeEach, describe, expect, it } from "vitest";
import { dismissSuggestion, ensureCategories, needsAndWants, setWantsTarget, suggestionsFor } from "../src/agents/index";
import type { SqlDb } from "../src/db/types";
import type { SyncEngine } from "../src/sync/engine";
import { FakeServer, device, newKey, txn } from "./helpers";

const NOW = Date.parse("2026-12-20T12:00:00+05:30");
let db: SqlDb;
let engine: SyncEngine;
let n = 0;

async function pay(at: string, paise: number, cat: string, payee: string | null, over: Record<string, string | number | null> = {}): Promise<void> {
  n += 1;
  let cp: string | null = null;
  if (payee) {
    const found = db.all<{ id: string }>("SELECT id FROM counterparties WHERE name = ?", [payee])[0];
    cp = found?.id ?? (await engine.upsert("counterparties", { kind: "merchant", name: payee, normalized: payee.toUpperCase() }));
  }
  await engine.upsert("transactions", {
    id: `t${n}`,
    ...txn({ occurred_at: at, amount_paise: paise, source_hash: `h${n}` }),
    counterparty_id: cp,
    flow_type: "spending",
    category_id: `cat:spending.${cat}`,
    label_source: "rule",
    ...over,
  });
}
const day = (d: number): string => `2026-12-${String(d).padStart(2, "0")}T12:00:00+05:30`;
const nov = (d: number): string => `2026-11-${String(d).padStart(2, "0")}T12:00:00+05:30`;

beforeEach(async () => {
  n = 0;
  const d = await device(new FakeServer(), await newKey(), "dev-a", () => NOW);
  db = d.db;
  engine = d.engine;
  await ensureCategories({ db, engine });
});

describe("what you could cut (CR-024 step 2)", () => {
  it("finds a small payment you repeat many times", async () => {
    for (let i = 1; i <= 8; i += 1) await pay(day(i), 40000, "food_and_dining", "Swiggy");
    await pay(day(9), 40000, "food_and_dining", "Local cafe"); // one visit is not a habit
    const s = suggestionsFor(db, "2026-12", NOW);
    const repeat = s.find((x) => x.kind === "repeat")!;
    expect(repeat.title).toContain("Swiggy");
    expect(repeat.title).toContain("8 payments");
    expect(repeat.spentPaise).toBe(320000);
    expect(repeat.savingPaise).toBe(96000); // about 3 in 10
    expect(repeat.basedOn).toBe(8);
    expect(s.filter((x) => x.kind === "repeat")).toHaveLength(1);
  });

  it("never asks you to cut rent, bills, EMI, insurance or groceries", async () => {
    for (let i = 1; i <= 8; i += 1) await pay(day(i), 40000, "groceries", "Big Basket");
    for (let i = 1; i <= 8; i += 1) await pay(day(i), 50000, "bills_and_utilities", "Power Co");
    for (let i = 1; i <= 8; i += 1) await pay(day(i), 50000, "other", "Loan Bank", { flow_type: "emi", category_id: "cat:emi.home_loan" });
    expect(suggestionsFor(db, "2026-12", NOW)).toEqual([]);
  });

  it("flags a wants category that jumped a lot since last month", async () => {
    await pay(nov(3), 200000, "shopping", "Mall");
    await pay(day(3), 150000, "shopping", "Mall");
    await pay(day(4), 150000, "shopping", "Online store");
    const jump = suggestionsFor(db, "2026-12", NOW).find((x) => x.kind === "jump")!;
    expect(jump.title).toContain("Shopping");
    expect(jump.savingPaise).toBe(100000); // 3,000 rupees against 2,000 last month
  });

  it("does not flag a small or a needs category jump", async () => {
    await pay(nov(3), 20000, "shopping", "Mall");
    await pay(day(3), 60000, "shopping", "Mall"); // up 200 percent but only 400 rupees
    await pay(nov(3), 100000, "health", "Clinic");
    await pay(day(3), 500000, "health", "Clinic");
    expect(suggestionsFor(db, "2026-12", NOW).filter((x) => x.kind === "jump")).toEqual([]);
  });

  it("shows bank and card charges, and several subscriptions together", async () => {
    await pay(day(2), 11800, "fees_and_charges", "Card annual fee");
    await pay(day(3), 19900, "subscriptions", "Music app");
    await pay(day(3), 49900, "subscriptions", "Video app");
    const s = suggestionsFor(db, "2026-12", NOW);
    expect(s.find((x) => x.kind === "fees")?.savingPaise).toBe(11800);
    expect(s.find((x) => x.kind === "subscriptions")?.savingPaise).toBe(69800);
  });

  it("puts the biggest saving first, shows at most 5, and I need this, hide it hides one for good", async () => {
    for (let i = 1; i <= 8; i += 1) await pay(day(i), 40000, "food_and_dining", "Swiggy");
    await pay(day(2), 11800, "fees_and_charges", "Card annual fee");
    const first = suggestionsFor(db, "2026-12", NOW);
    expect(first[0]!.kind).toBe("repeat");
    expect(first.length).toBeLessThanOrEqual(5);
    await dismissSuggestion({ db, engine }, first[0]!.id);
    const after = suggestionsFor(db, "2026-12", NOW);
    expect(after.find((x) => x.id === first[0]!.id)).toBeUndefined();
    await dismissSuggestion({ db, engine }, first[0]!.id); // twice is fine
    expect(db.all("SELECT 1 FROM settings WHERE deleted = 0 AND key = 'suggestions.dismissed'")).toHaveLength(1);
  });

  it("leaves out moves between your own accounts and lines not yet labelled", async () => {
    for (let i = 1; i <= 8; i += 1) await pay(day(i), 40000, "food_and_dining", "Swiggy", { flow_type: "own_move", category_id: "cat:own_move.self_transfer" });
    for (let i = 1; i <= 8; i += 1) await pay(day(i), 40000, "x", "Mystery", { category_id: null, flow_type: null, label_source: null });
    expect(suggestionsFor(db, "2026-12", NOW)).toEqual([]);
  });
});

describe("needs, wants and a monthly target (CR-024 step 3)", () => {
  it("splits the month into needs, wants and investing, as a share of income", async () => {
    await engine.upsert("transactions", { id: "inc", ...txn({ occurred_at: day(1), amount_paise: 10000000, source_hash: "hi", direction: "credit" }), flow_type: "income", category_id: "cat:income.salary" });
    await pay(day(2), 2500000, "rent_and_housing", "Landlord");
    await pay(day(3), 500000, "groceries", "Grocer");
    await pay(day(4), 1500000, "shopping", "Mall");
    await pay(day(5), 500000, "food_and_dining", "Cafe");
    await pay(day(6), 1000000, "other", "SIP", { flow_type: "investment", category_id: "cat:investment.mutual_fund" });
    const r = needsAndWants(db, "2026-12");
    expect(r).toMatchObject({ incomePaise: 10000000, needsPaise: 3000000, wantsPaise: 2000000, peoplePaise: 0, otherPaise: 0, investingPaise: 1000000, leftPaise: 4000000, overspent: false });
    expect([r.needsPct, r.wantsPct, r.investingPct, r.leftPct]).toEqual([30, 20, 10, 40]);
    expect(r.targetPaise).toBeNull();
  });

  it("money sent to people, cash, charges and unlabelled payments are not wants", async () => {
    await engine.upsert("transactions", { id: "inc", ...txn({ occurred_at: day(1), amount_paise: 10000000, source_hash: "hi", direction: "credit" }), flow_type: "income", category_id: "cat:income.salary" });
    await pay(day(2), 300000, "shopping", "Mall");
    await pay(day(3), 700000, "other", "Mother", { flow_type: "transfer_person", category_id: "cat:transfer_person.family" });
    await pay(day(4), 200000, "cash", "ATM");
    await pay(day(5), 100000, "x", "Mystery", { flow_type: null, category_id: null, label_source: null });
    const r = needsAndWants(db, "2026-12");
    expect(r).toMatchObject({ wantsPaise: 300000, peoplePaise: 700000, otherPaise: 300000 });
    expect([r.wantsPct, r.peoplePct, r.otherPct]).toEqual([3, 7, 3]);
    await setWantsTarget({ db, engine }, 300000);
    expect(needsAndWants(db, "2026-12")).toMatchObject({ targetUsedPct: 100, overTargetPaise: 0 });
  });

  it("says so when more went out than came in", async () => {
    await engine.upsert("transactions", { id: "inc", ...txn({ occurred_at: day(1), amount_paise: 1000000, source_hash: "hi", direction: "credit" }), flow_type: "income", category_id: "cat:income.salary" });
    await pay(day(2), 1500000, "shopping", "Mall");
    expect(needsAndWants(db, "2026-12")).toMatchObject({ overspent: true, leftPaise: -500000, leftPct: 0 });
  });

  it("tracks a monthly target for wants, and clearing it works", async () => {
    await pay(day(4), 800000, "shopping", "Mall");
    await setWantsTarget({ db, engine }, 1000000);
    await setWantsTarget({ db, engine }, 1000000);
    expect(db.all("SELECT 1 FROM settings WHERE deleted = 0 AND key = 'wants.target_paise'")).toHaveLength(1);
    let r = needsAndWants(db, "2026-12");
    expect(r).toMatchObject({ targetPaise: 1000000, targetUsedPct: 80, overTargetPaise: 0 });
    await pay(day(5), 500000, "shopping", "Mall");
    r = needsAndWants(db, "2026-12");
    expect(r).toMatchObject({ targetUsedPct: 130, overTargetPaise: 300000 });
    await setWantsTarget({ db, engine }, null);
    expect(needsAndWants(db, "2026-12").targetPaise).toBeNull();
  });

  it("refuses a target that is not a positive whole number of paise", async () => {
    await expect(setWantsTarget({ db, engine }, -5)).rejects.toThrow(/amount/);
    await expect(setWantsTarget({ db, engine }, 10.5)).rejects.toThrow(/amount/);
    await expect(setWantsTarget({ db, engine }, 0)).rejects.toThrow(/amount/);
  });

  it("is safe with no income", () => {
    const r = needsAndWants(db, "2026-12");
    expect(r.needsPct).toBe(0);
    expect(r.wantsPct).toBe(0);
  });
});
