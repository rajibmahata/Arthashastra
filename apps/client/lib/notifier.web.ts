import type { Notifier } from "@arthashastra/core/src/agents/alerts";

/** The web app shows a notification only while it is open and the browser allows it. */
export const notifier: Notifier = {
  async show(n) {
    if (typeof Notification !== "undefined" && Notification.permission === "granted") new Notification(n.title, { body: n.body, tag: n.alertId });
  },
};

export type Permission = "granted" | "denied" | "default" | "unsupported";

export async function notificationPermission(): Promise<Permission> {
  return typeof Notification === "undefined" ? "unsupported" : Notification.permission;
}

export async function askNotificationPermission(): Promise<Permission> {
  if (typeof Notification === "undefined") return "unsupported";
  return Notification.requestPermission();
}

/** A browser cannot show anything while the app is closed, so nothing is planned. */
export const clearPlanned = async (): Promise<void> => {};
