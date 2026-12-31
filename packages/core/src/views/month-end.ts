/** Is this IST day (YYYY-MM-DD) one of the last two of its month? 30 and 31, 29 and 30, or the last two of February. */
export function isMonthEnd(day: string): boolean {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  return d >= new Date(Date.UTC(y, m, 0)).getUTCDate() - 1;
}
