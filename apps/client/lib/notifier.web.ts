import type { Notifier } from "@arthashastra/core/src/agents/alerts";

/** The web app shows a notification only while it is open and the browser allows it. */
export const notifier: Notifier = {
  async show(n) {
    if (typeof Notification !== "undefined" && Notification.permission === "granted") new Notification(n.title, { body: n.body, tag: n.alertId });
  },
};
