import { beforeAll, describe, expect, it } from "vitest";
import { answer, inr, numbersIn, paise, parseRange, plan, ungrounded, UNKNOWN } from "../src/chat/index";
import { monthlyReport, reportMonthFor } from "../src/insights/index";
import { homeView, seedDemo } from "../src/views/index";
import type { SqlDb } from "../src/db/types";
import { FakeServer, device, newKey } from "./helpers";

const NOW = Date.parse("2026-12-16T09:00:00+05:30");
let db: SqlDb;

beforeAll(async () => {
  const d = await device(new FakeServer(), await newKey(), "dev-1", () => NOW);
  db = d.db;
  await seedDemo(d, { now: NOW });
});

/** Independent of the tool code: the raw sum a person would get from the ledger. */
const rawSpent = (ym: string, payee?: string): number =>
  db.all<{ n: number }>(
    `SELECT COALESCE(sum(t.amount_paise), 0) AS n FROM transactions t LEFT JOIN counterparties c ON c.id = t.counterparty_id
      WHERE t.deleted = 0 AND t.direction = 'debit' AND t.status != 'excluded' AND COALESCE(t.flow_type, '') NOT IN ('own_move', 'refund')
        AND substr(t.occurred_at, 1, 7) = ? ${payee ? "AND c.name = ?" : ""}`,
    payee ? [ym, payee] : [ym],
  )[0]!.n;

describe("rupee text", () => {
  it("groups digits the Indian way and shows paise only when there are some", () => {
    expect(inr(45000)).toBe("₹450");
    expect(inr(12345600)).toBe("₹1,23,456");
    expect(inr(100000000)).toBe("₹10,00,000");
    expect(inr(45050)).toBe("₹450.50");
    expect(inr(-2500)).toBe("-₹25");
    expect(inr(5)).toBe("₹0.05");
  });
});

describe("months in questions", () => {
  it("understands this month, last month and named months", () => {
    expect(parseRange("how much did I spend", NOW).ym).toBe("2026-12");
    expect(parseRange("what did I spend last month", NOW).ym).toBe("2026-11");
    expect(parseRange("spending in October", NOW).ym).toBe("2026-10");
    expect(parseRange("spending in october 2025", NOW).ym).toBe("2025-10");
    expect(parseRange("what did I spend in January", NOW).ym).toBe("2026-01");
  });
  it("a month name later than now means last year", () => {
    const march = Date.parse("2027-03-10T09:00:00+05:30");
    expect(parseRange("spend in December", march).ym).toBe("2026-12");
  });
});

describe("AC14.1 exact totals from local tools, with the transactions", () => {
  it("total spent this month equals the ledger and the Home screen", () => {
    const a = answer(db, "How much did I spend this month?", NOW);
    const total = a.results[0]!.facts["total"]!.value;
    expect(total).toBe(rawSpent("2026-12"));
    expect(total).toBe(homeView(db, "2026-12", NOW).spentPaise);
    expect(a.text).toContain(inr(total));
    expect(a.transactions.length).toBeGreaterThan(0);
    for (const t of a.transactions) expect(a.text).toContain(inr(t.amountPaise));
  });

  it("spending on one payee in one month", () => {
    const a = answer(db, "How much did I spend on Aarav Stores in November?", NOW);
    expect(a.intent).toBe("spend");
    expect(a.results[0]!.facts["total"]!.value).toBe(rawSpent("2026-11", "Aarav Stores"));
    expect(a.results[0]!.facts["total"]!.value).toBeGreaterThan(0);
    expect(a.text).toContain("Aarav Stores");
    expect(a.transactions.every((t) => t.payee === "Aarav Stores")).toBe(true);
  });

  it("a category can be named by one of its words", () => {
    const a = answer(db, "how much did I spend on groceries last month", NOW);
    expect(a.results[0]!.params["entity"]).toBe("Groceries");
  });

  it("says so when nothing matches", () => {
    const a = answer(db, "how much did I spend in January 2020", NOW);
    expect(a.text).toMatch(/no spending/);
    expect(a.results[0]!.facts["total"]!.value).toBe(0);
  });

  it("income, left to spend, dues, net worth and comparison", () => {
    const home = homeView(db, "2026-12", NOW);
    expect(answer(db, "what was my income this month", NOW).results[0]!.facts["total"]!.value).toBe(home.incomePaise);
    const left = answer(db, "how much is left to spend", NOW);
    expect(left.results[0]!.facts["left"]!.value).toBe(home.leftPaise);
    expect(answer(db, "what bills are due soon", NOW).intent).toBe("dues");
    expect(answer(db, "what is my net worth", NOW).intent).toBe("net_worth");
    const cmp = answer(db, "compare my spending with last month", NOW);
    expect(cmp.results[0]!.facts["a"]!.value).toBe(rawSpent("2026-12"));
    expect(cmp.results[0]!.facts["b"]!.value).toBe(rawSpent("2026-11"));
  });

  it("top categories add up to at most the total and are sorted", () => {
    const a = answer(db, "what are my top categories last month", NOW);
    const rows = a.results[0]!.rows.map((r) => r.fact.value);
    expect(rows).toEqual([...rows].sort((x, y) => y - x));
    expect(rows.reduce((s, n) => s + n, 0)).toBeLessThanOrEqual(a.results[0]!.facts["total"]!.value);
  });
});

describe("AC14.2 every number in an answer comes from a tool result", () => {
  const questions = [
    "How much did I spend this month?",
    "How much did I spend on Aarav Stores in November?",
    "What did I earn last month?",
    "how much is left to spend",
    "what are my top categories last month",
    "who are my top merchants this month",
    "what is my biggest payment this month",
    "list my transactions for Aarav Stores",
    "what bills are due soon",
    "what is my net worth",
    "compare my spending with last month",
    "how much did I spend in October",
  ];
  for (const q of questions) {
    it(`grounded: ${q}`, () => {
      const a = answer(db, q, NOW);
      expect(a.text).not.toMatch(/could not check/);
      const facts = a.results.flatMap((r) => [...Object.values(r.facts), ...r.rows.map((x) => x.fact), ...r.transactions.map((t) => paise(t.amountPaise)), ...(r.extras ?? [])]);
      expect(ungrounded(a.text, facts)).toEqual([]);
      expect(numbersIn(a.text).length).toBeGreaterThan(0);
    });
  }

  it("the check catches a number that no tool produced", () => {
    const a = answer(db, "How much did I spend this month?", NOW);
    const facts = a.results.flatMap((r) => [...Object.values(r.facts), ...r.transactions.map((t) => paise(t.amountPaise))]);
    expect(ungrounded(a.text, facts)).toEqual([]);
    expect(ungrounded(`${a.text} That is up 40% on last year.`, facts)).toEqual(["40%"]);
    expect(ungrounded("You spent ₹99,999.", facts)).toEqual(["₹99,999"]);
  });

  it("dates and month labels are not treated as numbers", () => {
    expect(numbersIn("On 15 Dec 2026 and in December 2026, 2026-12, 3 days")).toEqual(["3"]);
  });

  it("an unrelated question gets no numbers and a helpful reply", () => {
    const a = answer(db, "tell me a joke", NOW);
    expect(a.intent).toBe("unknown");
    expect(a.text).toBe(UNKNOWN);
    expect(a.results).toEqual([]);
  });

  it("the question text never reaches the SQL as code", () => {
    const a = answer(db, "how much did I spend on x'; DROP TABLE transactions; --", NOW);
    expect(a.intent).toBe("spend");
    expect(db.all<{ n: number }>("SELECT count(*) AS n FROM transactions")[0]!.n).toBeGreaterThan(0);
  });

  it("plan() runs only read queries: the data is unchanged", () => {
    const before = db.all<{ n: number }>("SELECT count(*) AS n FROM transactions")[0]!.n;
    plan(db, "list all payments", NOW);
    expect(db.all<{ n: number }>("SELECT count(*) AS n FROM transactions")[0]!.n).toBe(before);
  });
});

describe("grounding check, harder cases", () => {
  it("digits inside a payee name are not figures, so such answers are shown", () => {
    db.run("INSERT INTO accounts (id, hlc, deleted, kind, institution, is_own) VALUES ('acc-jio', '0', 0, 'bank', 'Test', 1)");
    db.run("INSERT INTO counterparties (id, hlc, deleted, kind, name, normalized) VALUES ('cp-jio', '0', 0, 'merchant', 'Jio 5G Recharge', 'jio 5g recharge')");
    db.run("INSERT INTO transactions (id, hlc, deleted, account_id, occurred_at, amount_paise, direction, counterparty_id, status, source, source_hash) VALUES ('t-jio', '0', 0, 'acc-jio', '2020-03-05T10:00:00+05:30', 29900, 'debit', 'cp-jio', 'auto', 'manual', 'h-jio')");
    const a = answer(db, "how much did I spend on Jio 5G Recharge in March 2020", NOW);
    expect(a.text).not.toMatch(/could not check/);
    expect(a.text).toContain("Jio 5G Recharge");
    expect(a.text).toContain("₹299");
    const l = answer(db, "list my payments in March 2020", NOW);
    expect(l.text).not.toMatch(/could not check/);
    db.run("DELETE FROM transactions WHERE id = 't-jio'");
  });

  it("a minus sign needs a negative fact", () => {
    expect(ungrounded("You are -₹500 short.", [paise(50000)])).toEqual(["-₹500"]);
    expect(ungrounded("You are -₹500 short.", [paise(-50000)])).toEqual([]);
    expect(ungrounded("That is ₹500 more.", [paise(-50000)])).toEqual([]);
  });

  it("a bare year is a number that needs a fact", () => {
    expect(ungrounded("Up since 2024.", [])).toEqual(["2024"]);
    expect(ungrounded("In December 2026 and on 3 Dec 2026.", [])).toEqual([]);
  });

  it("labels only hide their own text", () => {
    expect(ungrounded("Jio 5G Recharge, ₹299 and 7 more", [paise(29900)], ["Jio 5G Recharge"])).toEqual(["7"]);
  });
});

describe("AC13.1 report numbers equal dashboard numbers", () => {
  it("the report for each month carries the Home numbers exactly", () => {
    for (const month of ["2026-09", "2026-10", "2026-11", "2026-12"]) {
      const r = monthlyReport(db, month, NOW);
      const h = homeView(db, month, NOW);
      expect(r.home.incomePaise).toBe(h.incomePaise);
      expect(r.home.spentPaise).toBe(h.spentPaise);
      expect(r.home.leftPaise).toBe(h.leftPaise);
      expect(r.home.groups).toEqual(h.groups);
      expect(r.lines[0]).toContain(inr(h.incomePaise));
      expect(r.lines[0]).toContain(inr(h.spentPaise));
    }
  });

  it("matches the chat answer for the same month and the raw ledger", () => {
    const r = monthlyReport(db, "2026-11", NOW);
    expect(r.home.spentPaise).toBe(rawSpent("2026-11"));
    expect(answer(db, "how much did I spend in November", NOW).results[0]!.facts["total"]!.value).toBe(r.home.spentPaise);
  });

  it("comparison, shares and savings rate are arithmetic on those numbers", () => {
    const r = monthlyReport(db, "2026-12", NOW);
    expect(r.spentChangePaise).toBe(r.home.spentPaise - r.previous.spentPaise);
    expect(r.previous.spentPaise).toBe(rawSpent("2026-11"));
    const catSum = r.topCategories.reduce((s, c) => s + c.paise, 0);
    expect(catSum).toBeLessThanOrEqual(r.home.spentPaise);
    for (const c of r.topCategories) expect(c.sharePct).toBe(Math.round((c.paise * 100) / r.home.spentPaise));
    if (r.home.incomePaise > 0) expect(r.savingsRatePct).toBe(Math.round((r.home.leftPaise * 100) / r.home.incomePaise));
  });

  it("every number in the report sentences is a field of the report", () => {
    const r = monthlyReport(db, "2026-12", NOW);
    const facts = [
      paise(r.home.incomePaise), paise(r.home.spentPaise), paise(r.home.leftPaise), paise(Math.abs(r.spentChangePaise)),
      ...r.topCategories.flatMap((c) => [paise(c.paise), { kind: "percent" as const, value: c.sharePct }]),
      ...r.topMerchants.map((m) => paise(m.paise)),
      ...r.largest.map((t) => paise(t.amountPaise)),
      paise(r.home.groups.investments),
      { kind: "percent" as const, value: Math.abs(r.spentChangePct ?? 0) },
      { kind: "percent" as const, value: r.savingsRatePct ?? 0 },
      { kind: "count" as const, value: r.home.needsReview },
    ];
    expect(ungrounded(r.lines.join(" "), facts)).toEqual([]);
  });

  it("an empty month says there is nothing to report", () => {
    const r = monthlyReport(db, "2019-01", NOW);
    expect(r.lines).toEqual(["There is nothing to report for January 2019 yet."]);
    expect(r.spentChangePct).toBeNull();
  });

  it("the month to report is the one that just ended", () => {
    expect(reportMonthFor(NOW)).toBe("2026-11");
    expect(reportMonthFor(Date.parse("2027-01-02T09:00:00+05:30"))).toBe("2026-12");
  });
});

describe("bills due soon", () => {
  it("answers with overdue and due today payments too", async () => {
    const d = await device(new FakeServer(), await newKey(), "dev-1", () => NOW);
    const add = async (name: string, due: string): Promise<void> => {
      const c = await d.engine.upsert("counterparties", { name, normalized: name.toLowerCase(), kind: "merchant" });
      await d.engine.upsert("recurring_series", { counterparty_id: c, kind: "bill", interval: "monthly", amount_typical_paise: 100_000, next_due_on: due, active: 1 });
    };
    await add("Power", "2026-12-14");
    await add("Water", "2026-12-16");
    await add("Gas", "2026-12-17");
    const a = answer(d.db, "what bills are due soon", NOW);
    expect(a.text).toContain("Power (2 days overdue)");
    expect(a.text).toContain("Water (today)");
    expect(a.text).toContain("Gas (in 1 day)");
  });
});
