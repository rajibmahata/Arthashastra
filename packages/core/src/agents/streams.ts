/**
 * streams: finds payments that repeat in a list of payments to one payee. Pure functions, no database (CR-079).
 *
 * A stream is a chain of payments a steady interval apart. One payee can have several (two SIPs of one fund house), so
 * the longest chain is taken out first and the rest is looked at again. A steady chain has one amount, which may change
 * once (a new price). A loose chain, for bills that differ each month, may vary. One missed period is allowed, and
 * payments in between (an extra recharge) are left out, as long as the chain is not just picked out of many.
 */
import { addDays, addMonths, dayDiff, median } from "./days";

export type IntervalName = "weekly" | "monthly" | "quarterly" | "halfyearly" | "yearly";

export interface Interval {
  name: IntervalName;
  length: number;
  min: number;
  max: number;
  /** 0 for weekly. */
  months: number;
}

export const INTERVALS: readonly Interval[] = [
  { name: "monthly", length: 30, min: 24, max: 37, months: 1 },
  { name: "weekly", length: 7, min: 6, max: 8, months: 0 },
  { name: "quarterly", length: 91, min: 83, max: 99, months: 3 },
  { name: "halfyearly", length: 182, min: 172, max: 193, months: 6 },
  { name: "yearly", length: 365, min: 350, max: 380, months: 12 },
];
export const intervalOf = (name: string): Interval => INTERVALS.find((i) => i.name === name) ?? INTERVALS[0]!;

export interface Point {
  id: string;
  day: string;
  amount: number;
}

export interface Stream<P extends Point> {
  interval: Interval;
  points: P[];
}

export const SAME_AMOUNT_PCT = 5;
export const MIN_PAYMENTS = 3;
/** Many payments to one payee: only the latest are looked at. */
const MAX_POINTS = 120;

export const nearAmount = (a: number, b: number, pct = SAME_AMOUNT_PCT): boolean => Math.abs(a - b) <= (Math.max(a, b) * pct) / 100;

export interface StreamRules {
  /** Amounts may differ from one payment to the next by this part of the larger one (75: up to four times). 0 for steady only. */
  loosePct: number;
  weekly: boolean;
  /** Two payments a year apart are enough. */
  yearlyFromTwo: boolean;
}

/** The chain that starts at i. */
function chainFrom<P extends Point>(pts: P[], i: number, iv: Interval, loosePct: number): P[] {
  const chain = [pts[i]!];
  let missed = false;
  let stepped = false;
  let at = i;
  for (;;) {
    const cur = pts[at]!;
    let best: { j: number; score: number; miss: boolean; step: boolean } | null = null;
    for (let j = at + 1; j < pts.length; j++) {
      const gap = dayDiff(pts[j]!.day, cur.day);
      if (gap > iv.max * 2) break;
      const once = gap >= iv.min && gap <= iv.max;
      const twice: boolean = !missed && iv.months > 0 && iv.months < 12 && gap >= iv.min + iv.length && gap <= iv.max + iv.length;
      if (!once && !twice) continue;
      const same = nearAmount(pts[j]!.amount, cur.amount);
      const step = !same && loosePct === 0;
      if (step && (stepped || twice || !nearAmount(pts[j]!.amount, cur.amount, 50))) continue;
      if (!same && loosePct > 0 && !nearAmount(pts[j]!.amount, cur.amount, loosePct)) continue;
      const off = Math.abs(gap - (once ? iv.length : 2 * iv.length));
      const score: number = (twice ? 1000 : 0) + (step ? 500 : 0) + (loosePct > 0 ? 0 : (Math.abs(pts[j]!.amount - cur.amount) / Math.max(1, cur.amount)) * 100) + off;
      if (!best || score < best.score) best = { j, score, miss: twice, step };
    }
    if (!best) return chain;
    missed ||= best.miss;
    stepped ||= best.step;
    at = best.j;
    chain.push(pts[at]!);
  }
}

/** The chain is most of what was paid in its time, not a pattern picked out of many payments. */
function covers<P extends Point>(pts: P[], chain: P[], loose: boolean): boolean {
  const from = chain[0]!.day;
  const to = chain[chain.length - 1]!.day;
  const within = pts.filter((p) => p.day >= from && p.day <= to && (loose || chain.some((c) => nearAmount(c.amount, p.amount)))).length;
  return chain.length / within >= (loose ? 0.6 : 0.45);
}

export function findStreams<P extends Point>(all: P[], rules: StreamRules): Stream<P>[] {
  const seen = new Set<string>();
  // The same amount twice on a day is one payment here.
  let pts = [...all].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.id < b.id ? -1 : 1)).filter((p) => !seen.has(`${p.day}|${p.amount}`) && seen.add(`${p.day}|${p.amount}`)).slice(-MAX_POINTS);
  const total = pts.length;
  const out: Stream<P>[] = [];
  for (const loosePct of rules.loosePct > 0 ? [0, rules.loosePct] : [0]) {
    for (;;) {
      let best: Stream<P> | null = null;
      for (const iv of INTERVALS) {
        if (iv.name === "weekly" && (!rules.weekly || loosePct > 0)) continue;
        const need = iv.name === "yearly" && rules.yearlyFromTwo && total <= 4 ? 2 : MIN_PAYMENTS;
        for (let i = 0; i <= pts.length - need; i++) {
          const chain = chainFrom(pts, i, iv, loosePct);
          if (chain.length < need || chain.length <= (best?.points.length ?? 0) || !covers(pts, chain, loosePct > 0)) continue;
          best = { interval: iv, points: chain };
        }
      }
      if (!best) break;
      const used = new Set(best.points.map((p) => p.id));
      pts = pts.filter((p) => !used.has(p.id));
      out.push(best);
    }
  }
  return out;
}

const domOf = (day: string): number => Number(day.slice(8, 10));

/** The usual day of the month of the latest payments, so one late payment does not move the due date. */
export function usualDay(days: string[]): number {
  const last = days.slice(-3).map(domOf);
  if (last.every((d) => d >= 28)) return Math.max(...last);
  const wrap = Math.max(...last) - Math.min(...last) > 15; // the 30th and the 1st are next to each other
  const mid = Math.round(median(last.map((d) => (wrap && d <= 15 ? d + 31 : d))));
  return mid > 31 ? mid - 31 : mid;
}

/** The due date after `from`, on `dayOfMonth` when it is known. */
export function nextDue(iv: Interval, from: string, dayOfMonth: number | null): string {
  if (iv.months === 0) return addDays(from, iv.length);
  const base = addMonths(from, iv.months);
  if (dayOfMonth === null) return base;
  const on = (by: number): string => {
    const first = addMonths(`${base.slice(0, 7)}-01`, by);
    const end = domOf(addDays(addMonths(first, 1), -1));
    return `${first.slice(0, 7)}-${String(Math.min(dayOfMonth, end)).padStart(2, "0")}`;
  };
  return [on(0), on(-1), on(1)].sort((a, b) => Math.abs(dayDiff(a, base)) - Math.abs(dayDiff(b, base)))[0]!;
}
