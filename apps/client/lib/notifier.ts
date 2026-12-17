import * as Notifications from "expo-notifications";
import type { Notifier } from "@arthashastra/core/src/agents/alerts";

Notifications.setNotificationHandler({
  handleNotification: async () => ({ shouldShowBanner: true, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false }),
});

/** Local notifications: nothing goes through a server. */
export const notifier: Notifier = {
  async show(n) {
    await Notifications.scheduleNotificationAsync({ content: { title: n.title, body: n.body, data: { alertId: n.alertId, kind: n.kind } }, trigger: null });
  },
};

export async function ensureNotificationChannel(): Promise<void> {
  await Notifications.setNotificationChannelAsync("alerts", { name: "Money alerts", importance: Notifications.AndroidImportance.DEFAULT });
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
