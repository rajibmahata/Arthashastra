import * as Notifications from "expo-notifications";
import type { Notifier } from "@arthashastra/core/src/agents/alerts";
import { kv } from "./kv";
import { firedIds, planSlots, readPlan, type PlanSlot } from "./plan";

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

/** Alerts name amounts and payees, so on a locked phone Android shows only that there is one. A channel keeps the
 * settings it was made with, so the private one needs its own id; the old one is removed. */
const CHANNEL = "alerts-private";

const PLAN = "arthashastra.alerts.plan";
const slotKey = (i: number): string => `${PLAN}.${i}`;

async function storedPlan(): Promise<PlanSlot[]> {
  const count = Number(await kv.get(PLAN)) || 0;
  return readPlan(await Promise.all(Array.from({ length: count }, (_, i) => kv.get(slotKey(i)))));
}

const AT = "planned-";

/** One whose time has come may still be on its way, because Android can hold it back for some minutes: leave that one. */
async function cancelFuture(now: number): Promise<void> {
  for (const n of await Notifications.getAllScheduledNotificationsAsync()) {
    if (!n.identifier.startsWith(AT) || Number(n.identifier.slice(AT.length).split("-")[0]) > now) await Notifications.cancelScheduledNotificationAsync(n.identifier);
  }
}

/** Takes back every notification that is still to come, at sign out. */
export async function clearPlanned(): Promise<void> {
  await Notifications.cancelAllScheduledNotificationsAsync();
  await kv.remove(PLAN);
}

/** Local notifications: nothing goes through a server. What is known to come is handed to Android, which shows it at its
 * time also when the app is closed or the phone was started again. */
export const notifier: Notifier = {
  async show(n) {
    await ensureNotificationChannel();
    await Notifications.scheduleNotificationAsync({ content: { title: n.title, body: n.body, data: { alertId: n.alertId, kind: n.kind } }, trigger: { channelId: CHANNEL } });
  },
  async told(now) {
    return firedIds(await storedPlan().catch(() => []), now);
  },
  async plan(list) {
    try {
      const fired = (await storedPlan()).filter((s) => s.at <= Date.now());
      await cancelFuture(Date.now());
      if (!(await Notifications.getPermissionsAsync()).granted) return;
      await ensureNotificationChannel();
      // What the phone has shown is kept a while, or another look at the same alert would show it again.
      const slots = planSlots(list, fired, Date.now());
      await Promise.all(slots.map((s, i) => kv.set(slotKey(i), JSON.stringify(s))));
      await kv.set(PLAN, String(slots.length));
      for (const [i, n] of list.entries()) {
        await Notifications.scheduleNotificationAsync({ identifier: `${AT}${n.at}-${i}`, content: { title: n.title, body: n.body }, trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: n.at, channelId: CHANNEL } });
      }
    } catch {
      // Planned again the next time the app opens.
    }
  },
};

export async function ensureNotificationChannel(): Promise<void> {
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: "Money alerts",
    importance: Notifications.AndroidImportance.DEFAULT,
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
  });
  await Notifications.deleteNotificationChannelAsync("alerts").catch(() => undefined);
}

export async function requestNotificationPermission(): Promise<boolean> {
  const have = await Notifications.getPermissionsAsync();
  if (have.granted) return true;
  return (await Notifications.requestPermissionsAsync()).granted;
}

export type Permission = "granted" | "denied" | "default" | "unsupported";

export async function notificationPermission(): Promise<Permission> {
  const p = await Notifications.getPermissionsAsync();
  return p.granted ? "granted" : p.canAskAgain ? "default" : "denied";
}

export async function askNotificationPermission(): Promise<Permission> {
  await requestNotificationPermission();
  return notificationPermission();
}
