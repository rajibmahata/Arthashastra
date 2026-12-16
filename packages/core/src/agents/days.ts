// Calendar helpers on YYYY-MM-DD strings (days in IST, see ledger.istDay). No time zones here.
const MS = 86_400_000;

export const toMs = (day: string): number => Date.parse(`${day}T00:00:00Z`);
export const dayDiff = (later: string, earlier: string): number => Math.round((toMs(later) - toMs(earlier)) / MS);
export const addDays = (day: string, n: number): string => new Date(toMs(day) + n * MS).toISOString().slice(0, 10);

/** Same day of the month n months on; the last day when the month is shorter. */
export function addMonths(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const index = y * 12 + (m - 1) + n;
  const year = Math.floor(index / 12);
  const month = (index % 12) + 1;
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${String(month).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

export function median(values: number[]): number {
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}
