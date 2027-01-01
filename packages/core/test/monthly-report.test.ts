import { beforeAll, describe, expect, it } from "vitest";
import { inr } from "../src/chat/index";
import { monthTrend, reportDetails, type ReportDetails } from "../src/insights/details";
import { recurringMonth } from "../src/views/recurring-month";
import { reportFor } from "../src/insights/index";
import { axisRs, axisTop, reportFileName, reportPdf, safeName } from "../src/insights/pdf";
import { fit, plain, textWidth, wrap } from "../src/insights/pdf-writer";
import { homeView, seedDemo } from "../src/views/index";
import { FakeServer, device, newKey } from "./helpers";

const NOW = Date.parse("2026-12-16T09:00:00+05:30");
let env: Awaited<ReturnType<typeof device>>;
let november: ReportDetails;
const text = (bytes: Uint8Array): string => Array.from(bytes, (b) => String.fromCharCode(b)).join("");
/** The words on the pages, one drawn text a line. */
const words = (bytes: Uint8Array): string => [...text(bytes).matchAll(/\((.*)\) Tj/g)].map((m) => m[1]!.replace(/\\([()\\])/g, "$1")).join("\n");
const pdf = (d: ReportDetails, details: boolean): Uint8Array => reportPdf(d, { details, madeOn: "2026-12-16" });
const rs = (paise: number): string => plain(inr(paise));

beforeAll(async () => {
  env = await device(new FakeServer(), await newKey(), "dev-1", () => NOW);
  await seedDemo(env, { now: NOW });
  november = reportDetails(env.db, "2026-11", NOW);
});

describe("the details add up to Home (AC13.1)", () => {
  it("categories, days, income, payments and the trend all carry the Home totals", () => {
    for (const month of ["2026-09", "2026-10", "2026-11", "2026-12"]) {
      const d = reportDetails(env.db, month, NOW);
      const h = homeView(env.db, month, NOW);
      const sum = (rows: { paise: number }[]): number => rows.reduce((a, r) => a + r.paise, 0);
      expect(sum(d.categories)).toBe(h.spentPaise);
      expect(d.daily.totalPaise).toBe(h.spentPaise);
      expect(sum(d.incomeLines)).toBe(h.incomePaise);
      const last = d.trend.at(-1)!;
      expect([last.month, last.incomePaise, last.spentPaise, last.investedPaise]).toEqual([month, h.incomePaise, h.spentPaise, h.groups.investments]);
      const out = d.payments.filter((p) => p.list === "expenses" || p.list === "investments").reduce((a, p) => a + p.amountPaise, 0);
      const all = d.payments.reduce((a, p) => a + p.amountPaise, 0);
      expect(out).toBe(h.spentPaise);
      expect(all - 2 * out).toBe(h.leftPaise);
    }
  });

  it("the trend starts at the first month with something and puts a late evening payment in its IST month", async () => {
    expect(monthTrend(env.db, "2026-12").map((m) => m.month)).toEqual(["2026-09", "2026-10", "2026-11", "2026-12"]);
    expect(monthTrend(env.db, "2019-01")).toEqual([]);
    const d = await device(new FakeServer(), await newKey(), "dev-2", () => NOW);
    // 30 November 20:00 UTC is 1 December 01:30 in India.
    await d.engine.upsert("transactions", { occurred_at: "2026-11-30T20:00:00.000Z", amount_paise: 5000, direction: "debit", mode: "upi", status: "auto", source: "manual", source_hash: "h1" });
    expect(monthTrend(d.db, "2026-12")).toEqual([{ month: "2026-12", incomePaise: 0, spentPaise: 5000, investedPaise: 0 }]);
  });

  it("knows a running month, a quiet month, and counts only the labels missing in that month", () => {
    expect(november.upTo).toBeNull();
    expect(november.unlabelled).toBe(0);
    expect(november.lines.join(" ")).not.toContain("a label");
    const december = reportDetails(env.db, "2026-12", NOW);
    expect(december.upTo).toBe("2026-12-16");
    expect(december.unlabelled).toBe(2);
    expect(reportDetails(env.db, "2019-01", NOW).quiet).toBe(true);
  });

  it("Home offers the month that ended during the first week, then the month on show", () => {
    const at = (day: string): number => Date.parse(`${day}T09:00:00+05:30`);
    expect(reportFor("2027-01", at("2027-01-01"), true)).toBe("2026-12");
    expect(reportFor("2027-01", at("2027-01-07"), true)).toBe("2026-12");
    expect(reportFor("2027-01", at("2027-01-08"), true)).toBe("2027-01");
    expect(reportFor("2027-01", at("2027-01-01"), false)).toBe("2027-01");
    expect(reportFor("2026-10", at("2027-01-01"), true)).toBe("2026-10");
  });
});

describe("the recurring cost of the month", () => {
  it("is what the Recurring page shows, with expenses and investments apart", () => {
    for (const month of ["2026-11", "2026-12"]) {
      const r = reportDetails(env.db, month, NOW).recurring!;
      const page = recurringMonth(env.db, NOW, month);
      for (const side of ["expenses", "investments"] as const) {
        expect([r[side].paidPaise, r[side].toComePaise]).toEqual([page[side].paidPaise, page[side].toComePaise]);
        expect(r[side].lines.reduce((a, l) => a + l.paise, 0)).toBe(r[side].paidPaise);
        expect(r[side].purposes.reduce((a, l) => a + l.paise, 0)).toBe(r[side].paidPaise);
        expect(r[side].lines.every((l) => l.paise > 0)).toBe(true);
      }
      expect(r.investments.lines.map((l) => l.name)).toEqual(["Index Fund SIP"]);
    }
    expect(november.recurring!.expenses.toComePaise).toBe(0);
    expect(reportDetails(env.db, "2026-12", NOW).recurring!.expenses.toComePaise).toBeGreaterThan(0);
    expect(reportDetails(env.db, "2027-01", NOW).recurring).toBeNull();
    expect(reportDetails(env.db, "2019-01", NOW).recurring).toBeNull();
  });

  it("is in the PDF: by purpose in the summary, by name with the details", () => {
    const total = rs(november.recurring!.expenses.paidPaise);
    const summary = words(pdf(november, false));
    for (const s of ["Recurring expenses", "Recurring investments", "Loans and EMIs", total]) expect(summary).toContain(s);
    expect(summary).not.toContain("Car Loan EMI");
    expect(words(pdf(november, true))).toContain("Last paid");
    expect(words(pdf(reportDetails(env.db, "2026-12", NOW), false))).toContain("Still to come this month: about Rs");
  });
});

describe("the PDF", () => {
  it("is a whole file: every object is where the table says", () => {
    const t = text(pdf(november, true));
    expect(t.startsWith("%PDF-1.4")).toBe(true);
    expect(t.endsWith("%%EOF\n")).toBe(true);
    const xref = Number(/startxref\n(\d+)/.exec(t)![1]);
    expect(t.slice(xref, xref + 4)).toBe("xref");
    const offsets = [...t.slice(xref).matchAll(/^(\d{10}) 00000 n/gm)].map((m) => Number(m[1]));
    offsets.forEach((o, i) => expect(t.slice(o).startsWith(`${i + 1} 0 obj`)).toBe(true));
    for (const m of t.matchAll(/\/Length (\d+) >>\nstream\n/g)) expect(t.slice(m.index + m[0].length + Number(m[1])).startsWith("\nendstream")).toBe(true);
  });

  it("shows the totals, every category and the graphs", () => {
    const w = words(pdf(november, false));
    for (const p of [november.home.incomePaise, november.home.spentPaise, november.home.groups.investments, november.home.leftPaise]) expect(w).toContain(rs(p));
    for (const c of november.categories) expect(w).toContain(c.name);
    for (const title of ["Monthly money report", "1 to 30 November 2026", "In short", "How the money was used", "Where it went", "Income and spending, 3 months", "Spending day by day", "Every category", "Where the income came from"]) expect(w).toContain(title);
  });

  it("without details it names no payee, in the file or its sentences", () => {
    const w = words(pdf(november, false));
    const categories = new Set(november.categories.map((c) => c.name)); // the demo has a payee with the name of its category
    for (const p of november.payments) if (!categories.has(p.payee)) expect(w).not.toContain(p.payee);
    expect(w).not.toContain("Every payment");
    const full = words(pdf(november, true));
    for (const p of november.payments) expect(full).toContain(p.payee);
    expect(full).toContain("Paid the most");
  });

  it("never writes an account number, a UPI ID or a phone number", () => {
    expect(safeName("asha.roy@demobank")).toBe("as***@demobank");
    expect(safeName("Asha 9800012345")).toBe("Asha xx2345");
    expect(safeName("Asha 98000 12345")).toBe("Asha xx2345");
    expect(safeName("You paid 24x7 Store ₹1,23,456 on 5 Nov")).toBe("You paid 24x7 Store ₹1,23,456 on 5 Nov");
    const d: ReportDetails = { ...november, lines: ["You paid 9800012345@demobank the most: ₹500."], payees: [{ label: "9800012345@demobank", paise: 50000, sharePct: 1, key: null }], payments: november.payments.map((p) => ({ ...p, payee: "A/c 123456789012" })) };
    const w = words(pdf(d, true));
    expect(w).not.toMatch(/9800012345|123456789012/);
    expect(w).not.toContain("1234"); // the account of the demo data
  });

  it("keeps brackets and accents, and says so when a name is in letters it cannot draw", () => {
    const named = (payee: string): string => words(pdf({ ...november, payments: [{ ...november.payments[0]!, payee }] }, true));
    expect(named("Café (Park) \\ Co")).toContain("Café (Park) \\ Co");
    expect(named("চায়ের দোকান")).toContain("Name in another script");
    expect(named("राम Store 1")).toContain("Store 1");
  });

  it("runs over as many pages as the payments need, and says when a month is not over", () => {
    const many = { ...november, payments: Array.from({ length: 400 }, () => november.payments[0]!) };
    const w = words(pdf(many, true));
    const pages = Number(/Page 1 of (\d+)/.exec(w)![1]);
    expect(pages).toBeGreaterThan(8);
    expect(w).toContain(`Page ${pages} of ${pages}`);
    expect(words(pdf(reportDetails(env.db, "2026-12", NOW), false))).toContain("1 to 16 December 2026, the month is not over yet");
  });

  it("a month with one payment and no income still makes a file", async () => {
    const d = await device(new FakeServer(), await newKey(), "dev-3", () => NOW);
    await d.engine.upsert("transactions", { occurred_at: "2026-12-02T05:00:00.000Z", amount_paise: 5050, direction: "debit", mode: "upi", status: "auto", source: "manual", source_hash: "h1" });
    const w = words(pdf(reportDetails(d.db, "2026-12", NOW), true));
    expect(w).toContain("Rs 50.50");
    expect(w).toContain("Spent more than income");
    expect(w).not.toMatch(/NaN|undefined|Infinity/);
  });

  it("keeps a short table on one page, with its heading", () => {
    const t = text(pdf(november, false));
    const pages = [...t.matchAll(/stream\n([\s\S]*?)\nendstream/g)].map((m) => m[1]!);
    for (const title of ["Every category", "Recurring expenses", "Recurring investments", "Where the income came from"]) {
      const body = pages.find((p) => p.includes(`(${title}) Tj`))!;
      const from = body.indexOf(`(${title}) Tj`);
      expect(body.slice(from)).toMatch(/\((Total|Spent|Income)\) Tj/);
    }
    const purposes = november.recurring!.expenses.purposes;
    const page = pages.find((p) => p.includes("(Recurring expenses) Tj"))!;
    for (const p of purposes) expect(page).toContain(`(${p.name}) Tj`);
  });

  it("names the file after the month, and nothing else", () => {
    expect(reportFileName("2026-12")).toBe("Arthashastra-report-2026-12.pdf");
  });
});

describe("text in the PDF", () => {
  it("measures, cuts and wraps", () => {
    expect(textWidth("AAA", 10)).toBeCloseTo(20.01);
    expect(textWidth(fit("A very long name of a shop", 60, 10), 10)).toBeLessThanOrEqual(60);
    expect(wrap("one two three", 30, 10)).toEqual(["one", "two", "three"]);
    expect(plain("₹1,200 − ₹5")).toBe("Rs 1,200 - Rs 5");
  });
  it("axis steps are round", () => {
    expect([axisTop(1), axisTop(100_001), axisTop(12_000_000)]).toEqual([1_000, 150_000, 15_000_000]);
    expect([axisRs(50_000), axisRs(200_000), axisRs(15_000_000), axisRs(1_000_000_000)]).toEqual(["Rs 500", "Rs 2k", "Rs 1.5L", "Rs 1Cr"]);
  });
});
