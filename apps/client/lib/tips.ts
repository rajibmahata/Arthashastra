/** The short tips shown the first time a page is used (CR-082). Kept on this device for each account. */
export const TIPS = {
  wealth: [
    { title: "Your net worth", text: "What you own, minus what you owe. It moves when your payments, balances and holdings do." },
    { title: "Own and owe, side by side", text: "Bars to the right are yours. Bars to the left, with a minus, are money you owe. A longer bar is more money." },
    { title: "Liabilities", text: "Credit cards and loans are here, never among your assets. Tap a card to type what your bank shows." },
  ],
  payment: [{ title: "Say what it is in one tap", text: "Pick Expense and then what it was for, or Credit card bill. A card bill is never income, and you can undo." }],
} as const;

export type TipPage = keyof typeof TIPS;
export const tipsKey = (email: string, page: TipPage): string => `arthashastra.tips.${page}.${email}`;

/** The tip to show after this one, among those whose part of the page is there. Null when they are all read. */
export function nextTip(at: number, there: readonly boolean[]): number | null {
  const next = there.findIndex((ok, i) => i > at && ok);
  return next === -1 ? null : next;
}
