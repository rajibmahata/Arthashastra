import * as Notifications from "expo-notifications";
import type { Notifier } from "@arthashastra/core/src/agents/alerts";

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

/** Alerts name amounts and payees, so on a locked phone Android shows only that there is one. A channel keeps the
 * settings it was made with, so the private one needs its own id; the old one is removed. */
const CHANNEL = "alerts-private";

/** Local notifications: nothing goes through a server. */
export const notifier: Notifier = {
  async show(n) {
    await ensureNotificationChannel();
    await Notifications.scheduleNotificationAsync({ content: { title: n.title, body: n.body, data: { alertId: n.alertId, kind: n.kind } }, trigger: { channelId: CHANNEL } });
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
