// The monthly report as a PDF to share (CR-095, decision 033). Always the same layout: totals, a few sentences and graphs
// first, then the tables. It is made on the device and is never sent to the server.
//
// A PDF can go to anyone, so it never holds an account number, a UPI ID, a note or who you are. Payee names and the list of
// payments are only in it when asked for.
import { inr, monthName, shortDay } from "../chat/facts";
import { maskUpi, percentSplit, type FlowGroup } from "../views/index";
import type { ReportDetails } from "./details";
import { A4, buildPdf, fit, PdfPage, plain, textWidth, wrap, type Hex } from "./pdf-writer";

export interface PdfOptions {
  /** Payee names and every payment. Off: totals, graphs and categories only. */
  details: boolean;
  /** The IST day it was made, "2027-01-01". */
  madeOn: string;
}

const M = 40; // margin
const W = A4.width - 2 * M;
const RIGHT = A4.width - M;
const BOTTOM = A4.height - 52; // above the footer
const TEAL: Hex = "#0F5257";
const SPENT: Hex = "#D9634C";
const INK: Hex = "#191C1E";
const SOFT: Hex = "#404849";
const RULE: Hex = "#D8DEDF";
const TILE: Hex = "#F2F6F6";

export const GROUP_WORDS: Record<FlowGroup, string> = { fixed: "Fixed costs", investments: "Investments", daily: "Food and daily", lifestyle: "Shopping and fun", transfers: "Transfers", other: "Other" };
const GROUP_COLOR: Record<FlowGroup, Hex> = { fixed: TEAL, investments: "#8A5A2B", daily: SPENT, lifestyle: "#E3A008", transfers: "#707979", other: "#BFC8C9" };
const LEFT_COLOR: Hex = "#15803D";

/** A name can be a UPI ID or hold a phone or account number: those are never written in full. */
export function safeName(text: string): string {
  return text.replace(/\S+@\S+/g, maskUpi).replace(/\d(?:[ -]?\d){4,}/g, (d) => `xx${d.replace(/\D/g, "").slice(-4)}`);
}
const nameOr = (name: string, other: string): string => {
  const said = safeName(name);
  // A name in letters this font does not have (Hindi, Bengali) would come out empty or as scraps.
  return plain(said).replace(/[^\p{L}\p{N}]/gu, "").length * 2 >= said.replace(/[^\p{L}\p{M}\p{N}]/gu, "").length && plain(said) ? said : other;
};
const payeeName = (name: string): string => nameOr(name, "Name in another script");
const categoryName = (name: string): string => nameOr(name, "Category in another script");

/** Short money for an axis: Rs 500, Rs 20k, Rs 1.5L, Rs 2Cr. */
export function axisRs(paise: number): string {
  for (const [unit, word] of [[1_000_000_000, "Cr"], [10_000_000, "L"], [100_000, "k"]] as const) {
    if (paise >= unit) return `Rs ${Math.round((paise * 10) / unit) / 10}${word}`;
  }
  return `Rs ${Math.round(paise / 100)}`;
}

/** The top of an axis: a round amount at or above the peak whose half is round too. */
export function axisTop(peak: number): number {
  for (let mag = 100; ; mag *= 10) for (const d of [10, 15, 20, 30, 40, 60, 80]) if (d * mag >= peak) return d * mag;
}

/** The room a table asks for: all of it when it is short, so it stays on one page, otherwise its first rows. */
const tableRoom = (rows: number): number => (rows <= 20 ? 48 + rows * 17 : 60);

const changeWords = (c: { changePct: number | null }): string => (c.changePct === null ? "new" : c.changePct === 0 ? "same" : `${c.changePct > 0 ? "+" : ""}${c.changePct}%`);

interface Column {
  title: string;
  /** Left edge, or the right edge of a right-aligned column. */
  x: number;
  max: number;
  right?: boolean;
}

class Report {
  pages: PdfPage[] = [];
  page = new PdfPage();
  y = 0;

  constructor(private readonly title: string) {
    this.next();
  }

  next(): void {
    this.page = new PdfPage();
    this.pages.push(this.page);
    this.y = M;
    if (this.pages.length > 1) {
      this.page.text(M, this.y + 4, this.title, { size: 9, color: SOFT });
      this.page.line(M, this.y + 12, RIGHT, this.y + 12, RULE);
      this.y += 34;
    }
  }

  /** Goes to a new page when fewer than `height` points are left. */
  room(height: number): void {
    if (this.y + height > BOTTOM) this.next();
  }

  heading(text: string, needs: number, sub?: string): void {
    this.room(needs + 30);
    this.page.text(M, this.y + 11, text, { size: 13, bold: true, color: TEAL });
    if (sub) this.page.text(RIGHT, this.y + 11, sub, { size: 9, color: SOFT, align: "right" });
    this.y += 26;
  }

  table(columns: Column[], rows: string[][], total?: string[]): void {
    const write = (cells: string[], style: { bold?: boolean; size?: number; color?: Hex }): void => columns.forEach((c, i) => this.page.text(c.x, this.y + 11, cells[i] ?? "", { size: 9.5, ...style, max: c.max, align: c.right ? "right" : "left" }));
    const head = (): void => {
      this.page.box(M, this.y, W, 18, TILE, 3);
      this.y += 1;
      write(columns.map((c) => c.title), { bold: true, size: 8.5, color: SOFT });
      this.y += 19;
    };
    this.room(56);
    head();
    for (const r of rows) {
      if (this.y + 17 > BOTTOM) {
        this.next();
        head();
      }
      write(r, {});
      this.y += 17;
      this.page.line(M, this.y, RIGHT, this.y, RULE, 0.4);
    }
    if (total) {
      this.room(20);
      this.y += 2;
      write(total, { bold: true });
      this.y += 18;
    }
    this.y += 18;
  }
}

function header(r: Report, d: ReportDetails, madeOn: string): void {
  const last = new Date(Date.UTC(Number(d.month.slice(0, 4)), Number(d.month.slice(5)), 0)).getUTCDate();
  r.page.box(0, 0, A4.width, 104, TEAL);
  r.page.text(M, 36, "Arthashastra", { size: 11, bold: true, color: "#96D0D6" });
  r.page.text(M, 64, "Monthly money report", { size: 22, bold: true, color: "#FFFFFF" });
  r.page.text(M, 85, d.upTo ? `1 to ${Number(d.upTo.slice(8))} ${monthName(d.month)}, the month is not over yet` : `1 to ${last} ${monthName(d.month)}`, { size: 11, color: "#E0F2F3" });
  r.page.text(RIGHT, 36, `Made on ${shortDay(madeOn)} ${madeOn.slice(0, 4)}`, { size: 9, color: "#E0F2F3", align: "right" });
  r.page.text(RIGHT, 85, "All amounts in Indian rupees", { size: 9, color: "#E0F2F3", align: "right" });
  r.y = 122;
}

function totals(r: Report, d: ReportDetails): void {
  const h = d.home;
  const tiles: [string, string, string][] = [
    ["Income", inr(h.incomePaise), ""],
    ["Spent", inr(h.spentPaise), d.spentChangePct === null ? "" : `${d.spentChangePct === 0 ? "Same as" : `${Math.abs(d.spentChangePct)}% ${d.spentChangePct > 0 ? "more" : "less"} than`} ${monthName(d.previous.month).split(" ")[0]}`],
    ["Invested, part of spent", inr(h.groups.investments), ""],
    [h.leftPaise >= 0 ? "Kept" : "Spent more than income", inr(Math.abs(h.leftPaise)), h.leftPaise >= 0 && d.savingsRatePct !== null ? `${d.savingsRatePct}% of income` : ""],
  ];
  const gap = 10;
  const w = (W - gap * 3) / 4;
  tiles.forEach(([label, value, note], i) => {
    const x = M + i * (w + gap);
    r.page.box(x, r.y, w, 62, TILE, 6);
    r.page.text(x + 10, r.y + 17, label, { size: 8.5, color: SOFT, max: w - 14 });
    const size = Math.min(15, (15 * (w - 18)) / textWidth(value, 15, true)); // crores get smaller letters, never three dots
    r.page.text(x + 10, r.y + 37, value, { size, bold: true });
    r.page.text(x + 10, r.y + 52, note, { size: 8, color: SOFT, max: w - 14 });
  });
  r.y += 80;
}

function inShort(r: Report, lines: string[]): void {
  r.heading("In short", 20);
  for (const l of lines) {
    wrap(safeName(l), W - 14, 10.5).forEach((part, i) => {
      r.room(16);
      if (i === 0) r.page.box(M + 1, r.y + 4, 4, 4, SPENT, 2);
      r.page.text(M + 14, r.y + 10, part, { size: 10.5 });
      r.y += 15;
    });
  }
  r.y += 14;
}

/** One bar for the month: each kind of cost and what was kept, with its amount under it. */
function split(r: Report, d: ReportDetails): void {
  const kept = Math.max(0, d.home.leftPaise);
  const parts = [...(Object.keys(GROUP_WORDS) as FlowGroup[]).map((g) => ({ label: GROUP_WORDS[g], paise: d.home.groups[g], color: GROUP_COLOR[g] })), { label: "Kept", paise: kept, color: LEFT_COLOR }].filter((p) => p.paise > 0);
  if (parts.length === 0) return;
  const pct = percentSplit(parts.map((p) => p.paise));
  const rows = Math.ceil(parts.length / 3);
  r.heading("How the money was used", 20 + rows * 28);
  const sum = parts.reduce((a, p) => a + p.paise, 0);
  const width = W - 2 * (parts.length - 1);
  let x = M;
  for (const p of parts) {
    const w = (p.paise / sum) * width;
    r.page.box(x, r.y, w, 14, p.color, 2);
    x += w + 2;
  }
  r.y += 24;
  parts.forEach((p, i) => {
    const left = M + (i % 3) * (W / 3);
    const top = r.y + Math.floor(i / 3) * 28;
    r.page.box(left, top + 2, 8, 8, p.color, 2);
    r.page.text(left + 14, top + 9, `${p.label}, ${pct[i]}%`, { size: 9, color: SOFT });
    r.page.text(left + 14, top + 21, inr(p.paise), { size: 10, bold: true });
  });
  r.y += rows * 28 + 14;
}

/** The biggest categories as bars, and the rest as one. */
function categoryBars(r: Report, d: ReportDetails): void {
  const all = d.categories;
  if (all.length === 0) return;
  const shown = all.length > 8 ? all.slice(0, 7) : all;
  const rest = all.slice(shown.length);
  const rows = [...shown.map((c) => ({ name: categoryName(c.name), paise: c.paise })), ...(rest.length > 0 ? [{ name: `${rest.length} smaller categories`, paise: rest.reduce((a, c) => a + c.paise, 0) }] : [])];
  r.heading("Where it went", rows.length * 21);
  const max = Math.max(...rows.map((c) => c.paise));
  const start = M + 150;
  const length = W - 150 - 92;
  for (const c of rows) {
    r.page.text(M, r.y + 11, c.name, { size: 10, max: 142 });
    r.page.box(start, r.y + 2, Math.max(2, (c.paise / max) * length), 12, TEAL, 3, "right");
    r.page.text(RIGHT, r.y + 11, inr(c.paise), { size: 10, bold: true, align: "right" });
    r.y += 21;
  }
  r.y += 14;
}

/** The frame of a column chart: three gridlines with their amounts. Returns the height of an amount. */
function grid(r: Report, peak: number, height: number): (paise: number) => number {
  const top = axisTop(peak);
  for (const step of [0, 0.5, 1]) {
    const y = r.y + height - step * height;
    r.page.line(M + 46, y, RIGHT, y, step === 0 ? "#BFC8C9" : RULE, 0.5);
    r.page.text(M + 40, y + 3, axisRs(top * step), { size: 8, color: SOFT, align: "right" });
  }
  return (paise) => (paise <= 0 ? 0 : Math.max(1.5, (paise / top) * height));
}

function trend(r: Report, d: ReportDetails): void {
  if (d.trend.length < 2) return;
  const height = 110;
  r.heading(`Income and spending, ${d.trend.length} months`, height + 44);
  r.page.box(M, r.y, 8, 8, TEAL, 2);
  r.page.text(M + 13, r.y + 7.5, "Income", { size: 9, color: SOFT });
  r.page.box(M + 62, r.y, 8, 8, SPENT, 2);
  r.page.text(M + 75, r.y + 7.5, "Spent", { size: 9, color: SOFT });
  r.y += 24;
  const h = grid(r, Math.max(...d.trend.flatMap((m) => [m.incomePaise, m.spentPaise])), height);
  const slot = (W - 46) / d.trend.length;
  const base = r.y + height;
  d.trend.forEach((m, i) => {
    const mid = M + 46 + slot * i + slot / 2;
    r.page.box(mid - 21, base - h(m.incomePaise), 20, h(m.incomePaise), TEAL, 3, "top");
    r.page.box(mid + 1, base - h(m.spentPaise), 20, h(m.spentPaise), SPENT, 3, "top");
    const [name, year] = monthName(m.month).split(" ") as [string, string];
    r.page.text(mid, base + 13, `${name.slice(0, 3)} ${year}`, { size: 9, color: m.month === d.month ? INK : SOFT, bold: m.month === d.month, align: "center" });
  });
  r.y = base + 32;
}

function daily(r: Report, d: ReportDetails): void {
  if (d.daily.totalPaise === 0) return;
  const height = 90;
  const peak = d.daily.days.find((x) => x.day === d.daily.peakDay);
  r.heading("Spending day by day", height + 40, peak ? `Biggest day: ${shortDay(peak.day)}, ${inr(peak.paise)}. Average a day: ${inr(Math.round(d.daily.averagePaise / 100) * 100)}` : undefined);
  const h = grid(r, peak?.paise ?? 0, height);
  const slot = (W - 46) / d.daily.days.length;
  const base = r.y + height;
  for (const x of d.daily.days) {
    const mid = M + 46 + slot * (x.dayOfMonth - 1) + slot / 2;
    r.page.box(mid - 5, base - h(x.paise), 10, h(x.paise), TEAL, 2.5, "top");
    if (x.dayOfMonth === 1 || x.dayOfMonth % 5 === 0) r.page.text(mid, base + 12, String(x.dayOfMonth), { size: 8, color: SOFT, align: "center" });
  }
  r.y = base + 32;
}

function categoryTable(r: Report, d: ReportDetails): void {
  if (d.categories.length === 0) return;
  const before = monthName(d.previous.month).split(" ")[0]!;
  r.heading("Every category", tableRoom(d.categories.length));
  r.table(
    [
      { title: "Category", x: M + 6, max: 170 },
      { title: "Payments", x: M + 235, max: 50, right: true },
      { title: "Share", x: M + 280, max: 40, right: true },
      { title: "Amount", x: M + 365, max: 80, right: true },
      { title: before, x: M + 450, max: 80, right: true },
      { title: "Change", x: RIGHT - 4, max: 56, right: true },
    ],
    d.categories.map((c) => [categoryName(c.name), String(c.count), d.home.spentPaise > 0 ? `${Math.round((c.paise * 100) / d.home.spentPaise)}%` : "", inr(c.paise), c.previousPaise > 0 ? inr(c.previousPaise) : "-", changeWords(c)]),
    ["Spent", String(d.categories.reduce((a, c) => a + c.count, 0)), "", inr(d.home.spentPaise), d.previous.spentPaise > 0 ? inr(d.previous.spentPaise) : "-", ""],
  );
}

function lineTable(r: Report, title: string, first: string, rows: { label: string; paise: number; sharePct: number }[], name: (s: string) => string, total?: string[]): void {
  if (rows.length === 0) return;
  r.heading(title, tableRoom(rows.length));
  r.table([{ title: first, x: M + 6, max: 300 }, { title: "Share", x: M + 400, max: 50, right: true }, { title: "Amount", x: RIGHT - 4, max: 100, right: true }], rows.map((l) => [name(l.label), `${l.sharePct}%`, inr(l.paise)]), total);
}

/** Recurring expenses and investments, each with its own total. By purpose, or by name when names are wanted. */
function recurring(r: Report, d: ReportDetails, names: boolean): void {
  if (!d.recurring) return;
  for (const [title, part] of [["Recurring expenses", d.recurring.expenses], ["Recurring investments", d.recurring.investments]] as const) {
    if (part.paidPaise === 0 && part.toComePaise === 0) continue;
    const amount = { title: "Paid", x: RIGHT - 4, max: 100, right: true };
    r.heading(title, tableRoom(names ? part.lines.length : part.purposes.length), part.toComePaise > 0 ? `Still to come this month: about ${inr(part.toComePaise)}` : undefined);
    if (names) {
      r.table(
        [{ title: "Name", x: M + 6, max: 190 }, { title: "What it is for", x: M + 210, max: 140 }, { title: "Last paid", x: M + 420, max: 60, right: true }, amount],
        part.lines.map((l) => [payeeName(l.name), categoryName(l.purpose), l.day ? shortDay(l.day) : "", inr(l.paise)]),
        ["Total", "", "", inr(part.paidPaise)],
      );
    } else r.table([{ title: "What it is for", x: M + 6, max: 300 }, amount], part.purposes.map((p) => [categoryName(p.name), inr(p.paise)]), ["Total", inr(part.paidPaise)]);
  }
}

function everyPayment(r: Report, d: ReportDetails): void {
  if (d.payments.length === 0) return;
  const out = (p: ReportDetails["payments"][number]): boolean => p.list === "expenses" || p.list === "investments";
  const sum = (rows: ReportDetails["payments"]): number => rows.reduce((a, p) => a + p.amountPaise, 0);
  r.heading("Every payment", 60, "Money between own accounts is left out");
  r.table(
    [{ title: "Date", x: M + 6, max: 44 }, { title: "Payee", x: M + 54, max: 170 }, { title: "Category", x: M + 232, max: 120 }, { title: "Money out", x: M + 434, max: 78, right: true }, { title: "Money in", x: RIGHT - 4, max: 78, right: true }],
    d.payments.map((p) => [shortDay(p.day), payeeName(p.payee), p.list === "refund" ? "Refund" : categoryName(p.categoryLabel), out(p) ? inr(p.amountPaise) : "", out(p) ? "" : inr(p.amountPaise)]),
    ["Total", "", "", inr(sum(d.payments.filter(out))), inr(sum(d.payments.filter((p) => !out(p))))],
  );
  if (d.payments.some((p) => p.countsIn === d.month)) {
    r.room(14);
    r.page.text(M, r.y - 6, `A date outside ${monthName(d.month)} is a payment that was chosen to count in this month.`, { size: 8.5, color: SOFT });
  }
}

export const reportFileName = (month: string): string => `Arthashastra-report-${month}.pdf`;

export function reportPdf(d: ReportDetails, { details, madeOn }: PdfOptions): Uint8Array {
  const title = `Monthly money report, ${monthName(d.month)}`;
  const r = new Report(title);
  header(r, d, madeOn);
  totals(r, d);
  inShort(r, details ? d.lines : d.linesWithoutNames);
  split(r, d);
  categoryBars(r, d);
  trend(r, d);
  daily(r, d);
  categoryTable(r, d);
  recurring(r, d, details);
  lineTable(r, "Where the income came from", "Income", d.incomeLines, categoryName, ["Income", "", inr(d.home.incomePaise)]);
  if (details) {
    lineTable(r, "Paid the most", "Payee", d.payees, payeeName);
    everyPayment(r, d);
  }
  r.pages.forEach((p, i) => {
    p.line(M, A4.height - 40, RIGHT, A4.height - 40, RULE);
    p.text(M, A4.height - 26, fit("Made on my own device with Arthashastra, from bank messages, statements and entries.", 400, 8), { size: 8, color: SOFT });
    p.text(RIGHT, A4.height - 26, `Page ${i + 1} of ${r.pages.length}`, { size: 8, color: SOFT, align: "right" });
  });
  return buildPdf(r.pages, title);
}
