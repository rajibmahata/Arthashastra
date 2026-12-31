/**
 * Marks many likely duplicates in one go (CR-090). Each pair is marked exactly as a single answer would mark it, and
 * what undoes it is handed over after every step, so a run that stops half way can still be taken back.
 */
import { markDuplicate } from "./duplicates";
import { putBack, remember, type Before, type KindEnv } from "./kind";

export interface Pair {
  copy: { id: string };
  keep: { id: string };
}

const live = (env: KindEnv, id: string): boolean => {
  const t = env.engine.get("transactions", id);
  return t !== undefined && t["deleted"] === 0 && t["status"] !== "excluded";
};

/** Returns how many were marked. A pair that another device answered in the meantime is left as it is. */
export async function markAllDuplicates(env: KindEnv, pairs: readonly Pair[], onStep: (copyId: string, undo: Before | null) => void | Promise<void>): Promise<number> {
  let marked = 0;
  for (const p of pairs) {
    const stale = !live(env, p.copy.id) || !live(env, p.keep.id);
    const before = stale ? null : remember(env, p.copy.id);
    if (before) {
      await markDuplicate(env, p.copy.id, p.keep.id);
      marked += 1;
    }
    await onStep(p.copy.id, before);
  }
  return marked;
}

/** Take back what was marked, the last one first. */
export async function undoAll(env: KindEnv, steps: readonly Before[]): Promise<void> {
  for (const b of [...steps].reverse()) await putBack(env, b);
}
