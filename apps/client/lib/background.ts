import * as BackgroundTask from "expo-background-task";
import * as SecureStore from "expo-secure-store";
import * as TaskManager from "expo-task-manager";
import { raiseDueAlerts, notifyDue } from "@arthashastra/core/src/agents/alerts";
import { fromBase64, toBase64 } from "@arthashastra/core/src/crypto/index";
import { migrate } from "@arthashastra/core/src/db/migrate";
import { SyncEngine } from "@arthashastra/core/src/sync/engine";
import { requestNotificationPermission, ensureNotificationChannel, notifier } from "./notifier";
import { kv } from "./kv";
import { openDeviceDb } from "./open-db";
import { vaultStore } from "./vault-store";

const TASK = "arthashastra-alerts";
const BG_KEY = "arthashastra.bg.dk";
const OPTIONS = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY } as const;
const refuse = async (): Promise<never> => {
  throw new Error("offline in the background");
};

export const backgroundSupported = true;
/** Set while the app is open and unlocked: the open app does this work itself. */
export const foreground = { active: false };

/**
 * Runs about every 15 minutes or more (WorkManager decides). It needs the Data Key to open the database, and the key
 * is not in memory while the app is locked. So, only if the person opts in, a copy of the key is kept in the Android
 * Keystore (this device only, available when the phone is unlocked). It only checks dates and shows local notifications:
 * no network, no SMS, no server call. Changes it makes sync the next time the app opens.
 */
TaskManager.defineTask(TASK, async () => {
  if (foreground.active) return BackgroundTask.BackgroundTaskResult.Success;
  try {
    const vault = await vaultStore.load();
    const stored = await SecureStore.getItemAsync(BG_KEY, OPTIONS);
    const ids = vault ? await kv.get(`arthashastra.sync.ids.${vault.email}`) : null;
    if (!vault || !stored || !ids) return BackgroundTask.BackgroundTaskResult.Success;
    const { userId, deviceId } = JSON.parse(ids) as { userId: string; deviceId: string };
    const dk = await fromBase64(stored);
    const db = await openDeviceDb(dk, vault.email);
    migrate(db);
    const engine = new SyncEngine({ db, dk, userId, deviceId, api: { push: refuse, pull: refuse, putSnapshot: refuse, getSnapshot: refuse }, now: () => Date.now() });
    const env = { db, engine };
    await raiseDueAlerts(env, Date.now());
    await notifyDue(env, notifier, Date.now());
    return BackgroundTask.BackgroundTaskResult.Success;
  } catch {
    return BackgroundTask.BackgroundTaskResult.Failed;
  }
});

export async function backgroundEnabled(): Promise<boolean> {
  return (await SecureStore.getItemAsync(BG_KEY, OPTIONS).catch(() => null)) !== null && (await TaskManager.isTaskRegisteredAsync(TASK));
}

export async function enableBackground(dk: Uint8Array): Promise<boolean> {
  if (!(await requestNotificationPermission())) return false;
  await ensureNotificationChannel();
  await SecureStore.setItemAsync(BG_KEY, await toBase64(dk), OPTIONS);
  await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 15 });
  return true;
}

export async function disableBackground(): Promise<void> {
  await SecureStore.deleteItemAsync(BG_KEY).catch(() => undefined);
  if (await TaskManager.isTaskRegisteredAsync(TASK)) await BackgroundTask.unregisterTaskAsync(TASK);
}
