/** One pop-up at a time: two that open by themselves would cover each other. The one that was late asks again the next time the
 * app opens. */
let holder: string | null = null;

export function claimPopup(who: string): boolean {
  if (holder !== null && holder !== who) return false;
  holder = who;
  return true;
}

export function freePopup(who: string): void {
  if (holder === who) holder = null;
}

/** Alerts this device has shown in the pop-up. */
export function readSeen(raw: string | null): string[] {
  try {
    const v = JSON.parse(raw ?? "") as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Enough to never show one twice: an alert is at most a few weeks old. */
const KEEP = 60;
export const addSeen = (seen: readonly string[], ids: readonly string[]): string[] => [...new Set([...seen, ...ids])].slice(-KEEP);
