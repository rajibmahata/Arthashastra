import { TOTALS, type TotalQuery } from "@arthashastra/core/src/views/behind";
import type { FlowGroup } from "@arthashastra/core/src/views/index";

/**
 * Where a detail screen goes back to. A screen that opens a detail passes its own address as
 * `from`, so back (the arrow or the phone back button) returns there and not to Home.
 * Only an address inside the app is accepted; anything else falls back to the default.
 */
export function backTarget(from: unknown, fallback: string): string {
  if (typeof from !== "string" || from.length === 0 || from.length > 600) return fallback;
  if (!from.startsWith("/") || from.startsWith("//") || from.includes("\\") || from.includes(":")) return fallback;
  return from;
}

/** A real day such as 2026-12-12. An address can hold anything, also 31 February. */
export const isDay = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);

/** The Activity address for a filter, a month and a day, so going back keeps what was chosen. */
export function activityHref(filter: string, month?: string, day?: string): string {
  const q = [...(filter === "all" ? [] : [`filter=${encodeURIComponent(filter)}`]), ...(month ? [`month=${encodeURIComponent(month)}`] : []), ...(day ? [`day=${encodeURIComponent(day)}`] : [])];
  return q.length ? `/activity?${q.join("&")}` : "/activity";
}

/** The Accounts page, with one account on top when it is given. */
export const accountHref = (id: string | undefined, from: string): string => `/accounts?${id ? `account=${encodeURIComponent(id)}&` : ""}from=${encodeURIComponent(from)}`;
/** The address of a monthly report, and where its back arrow goes. */
export const reportHref = (month: string, from?: string): string => `/report?month=${month}${from ? `&from=${encodeURIComponent(from)}` : ""}`;

/** The address of the payments behind a total: which total, narrowed how, what to call it and where back goes. */
export type TotalParams = Partial<Record<"of" | "month" | "day" | "category" | "group" | "payee" | "name" | "from", string>>;

export function paymentsHref(q: TotalQuery, extra: { name?: string; from?: string } = {}): string {
  const all: [string, string | undefined][] = [["of", q.of], ["month", q.month], ["day", q.day], ["category", q.category], ["group", q.group], ["payee", q.payee], ["name", extra.name], ["from", extra.from]];
  return `/payments?${all.filter((p): p is [string, string] => p[1] !== undefined && p[1] !== "").map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&")}`;
}

const GROUPS: readonly FlowGroup[] = ["fixed", "investments", "daily", "lifestyle", "transfers", "other"];

/** Reads that address back. Anything that is not understood is left out, so a wrong link still opens a real total. */
export function readTotal(p: TotalParams, thisMonth: string): TotalQuery {
  const day = p.day && /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(p.day) ? p.day : undefined;
  const month = day ? day.slice(0, 7) : p.month && /^\d{4}-(0[1-9]|1[0-2])$/.test(p.month) ? p.month : thisMonth;
  const group = GROUPS.find((g) => g === p.group);
  return {
    of: TOTALS.find((t) => t === p.of) ?? "spent",
    month,
    ...(day ? { day } : {}),
    ...(p.category ? { category: p.category } : {}),
    ...(group ? { group } : {}),
    ...(p.payee ? { payee: p.payee } : {}),
  };
}
