/** What a month at a shop usually costs: the same figure in Recurring and in the alerts (CR-093, CR-094). Pure functions. */

/** In round tens, and small amounts as they are. */
export const toTen = (paise: number): number => (paise < 10_000 ? Math.round(paise) : Math.round(paise / 1000) * 1000);

/** A month counts when the shop was seen from its first week, or the average would be too low. */
export const seenFromStart = (firstDay: string, month: string): boolean => firstDay <= `${month}-07`;

/** The average of these months, or null without one. */
export const usualMonth = (months: readonly { paise: number }[]): number | null => (months.length === 0 ? null : toTen(months.reduce((a, m) => a + m.paise, 0) / months.length));
