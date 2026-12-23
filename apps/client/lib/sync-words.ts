import type { Device } from "./device";

/** The state of the sync in a few words, the same wherever it is shown. */
export const SYNC_WORDS: Record<Device["sync"], string> = {
  syncing: "Syncing now",
  synced: "Up to date",
  offline: "Not synced",
  removed: "Removed from your account",
  local: "Demo data",
};
