/** When to offer unlocking with the fingerprint, kept on this device for each account. */
export interface OfferMemory {
  /** Times the app was opened without the fingerprint. */
  opens: number;
  /** Times the offer was turned down, and `opens` at the last one. */
  refused: number;
  refusedAt: number;
}

export const NO_MEMORY: OfferMemory = { opens: 0, refused: 0, refusedAt: 0 };
const REGULAR_USE = 3;
const AGAIN_AFTER = 5;
const MOST_ASKS = 3;

export function readMemory(raw: string | null): OfferMemory {
  try {
    const m = JSON.parse(raw ?? "") as Partial<OfferMemory>;
    return { opens: Number(m.opens) || 0, refused: Number(m.refused) || 0, refusedAt: Number(m.refusedAt) || 0 };
  } catch {
    return NO_MEMORY;
  }
}

/** First once there are payments (the bank messages were read) or after a few opens; then rarely, and at most three times. */
export function offerDue(m: OfferMemory, f: { possible: boolean; on: boolean; hasPayments: boolean }): boolean {
  if (!f.possible || f.on || m.refused >= MOST_ASKS) return false;
  return m.refused === 0 ? f.hasPayments || m.opens >= REGULAR_USE : m.opens - m.refusedAt >= AGAIN_AFTER;
}

export const opened = (m: OfferMemory): OfferMemory => ({ ...m, opens: m.opens + 1 });
export const refused = (m: OfferMemory): OfferMemory => ({ ...m, refused: m.refused + 1, refusedAt: m.opens });
