import type { PlannedNotification } from "@arthashastra/core/src/agents/alerts";

/** A notification handed to the phone, remembered by the alerts it stands for. Each is kept under its own key, because the
 * secure store of the phone holds only small values. */
export interface PlanSlot {
  at: number;
  ids: string[];
}

const KEEP_FIRED_MS = 7 * 86_400_000;

export function readPlan(raw: readonly (string | null)[]): PlanSlot[] {
  return raw.flatMap((r) => {
    try {
      const v = JSON.parse(r ?? "") as Partial<PlanSlot>;
      return typeof v.at === "number" && Array.isArray(v.ids) ? [{ at: v.at, ids: v.ids.filter((x): x is string => typeof x === "string") }] : [];
    } catch {
      return [];
    }
  });
}

export const firedIds = (slots: readonly PlanSlot[], now: number): string[] => slots.filter((s) => s.at <= now).flatMap((s) => s.ids);

/** The new plan, and what was shown in the last week. */
export const planSlots = (list: readonly PlannedNotification[], fired: readonly PlanSlot[], now: number): PlanSlot[] => [...fired.filter((s) => s.at > now - KEEP_FIRED_MS), ...list.map((n) => ({ at: n.at, ids: n.alertIds }))];
