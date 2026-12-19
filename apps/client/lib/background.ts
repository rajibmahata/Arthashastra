import * as BackgroundTask from "expo-background-task";
import * as SecureStore from "expo-secure-store";
import * as TaskManager from "expo-task-manager";
import { raiseDueAlerts, notifyDue } from "@arthashastra/core/src/agents/alerts";
import type { LabelEnv } from "@arthashastra/core/src/agents/label";
import { httpProcessApi } from "@arthashastra/core/src/agents/process-api";
import { phoneReadsSms } from "@arthashastra/core/src/sms/index";
import { backgroundSms, lazyToken } from "@arthashastra/core/src/agents/sms-background";
import { httpAuthApi, refreshSession } from "@arthashastra/core/src/auth/index";
import { fromBase64, searchHasher, toBase64 } from "@arthashastra/core/src/crypto/index";
import { migrate } from "@arthashastra/core/src/db/migrate";
import { SyncEngine } from "@arthashastra/core/src/sync/engine";
import { httpSyncApi } from "@arthashastra/core/src/sync/http";
import { API_URL } from "./config";
import { requestNotificationPermission, ensureNotificationChannel, notifier } from "./notifier";
import { kv } from "./kv";
import { openDeviceDb } from "./open-db";
import { hasSmsPermission, importSms, requestSmsReceivePermission } from "./sms";
import { vaultStore } from "./vault-store";

const TASK = "arthashastra-alerts";
const BG_KEY = "arthashastra.bg.dk";
const OPTIONS = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY } as const;
/** A run that has not finished by now is not worth more battery. The next run carries on (everything is idempotent). */
const RUN_LIMIT_MS = 90_000;
const within = <T>(work: Promise<T>, ms: number): Promise<T | null> =>
  Promise.race([work, new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))]);

export const backgroundSupported = true;
/** Set while the app is open and unlocked: the open app does this work itself. */
export const foreground = { active: false };

/**
 * Runs about every 15 minutes (WorkManager decides), and sooner, a couple of minutes after a bank text arrives
 * (the receiver in modules/arthashastra-sms brings it forward). It needs the Data Key to open the database, and the
 * key is not in memory while the app is locked. So, only if the person opts in, a copy of the key is kept in the
 * Android Keystore (this device only, available when the phone is unlocked).
 *
 * What it does, in order of cost:
 * 1. Checks dates and shows local notifications. No network.
 * 2. Reads the phone inbox since the last position. A local lookup. No network.
 * 3. Only if a bank message (not a one time code, not a scam, not personal) is found: asks the server to read it,
 *    records it and syncs once. This is the only time the network is used, and the session token is asked for
 *    only then. Nothing is sent for messages that are not from a bank.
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
    const token = lazyToken(() => refreshSession(httpAuthApi(fetch as never, API_URL)));
    const engine = new SyncEngine({ db, dk, userId, deviceId, api: httpSyncApi(fetch as never, API_URL, token), now: () => Date.now() });
    const env: LabelEnv = { db, engine, api: phoneReadsSms(httpProcessApi(fetch as never, API_URL, token)), hash: await searchHasher(dk), now: () => Date.now() };
    await raiseDueAlerts(env, Date.now());
    await notifyDue(env, notifier, Date.now());
    if (await hasSmsPermission()) {
      await within(backgroundSms(env, { importSms: (e, now) => importSms(e, vault.email, now), notifier }, Date.now()), RUN_LIMIT_MS);
    }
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
  // Lets Android start the text receiver. Not required: without it new bank texts are picked up at the next run.
  if (await hasSmsPermission()) await requestSmsReceivePermission().catch(() => false);
  await SecureStore.setItemAsync(BG_KEY, await toBase64(dk), OPTIONS);
  await BackgroundTask.registerTaskAsync(TASK, { minimumInterval: 15 });
  return true;
}

export async function disableBackground(): Promise<void> {
  await SecureStore.deleteItemAsync(BG_KEY).catch(() => undefined);
  if (await TaskManager.isTaskRegisteredAsync(TASK)) await BackgroundTask.unregisterTaskAsync(TASK);
}
