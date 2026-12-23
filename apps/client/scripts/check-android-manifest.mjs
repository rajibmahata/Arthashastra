// Checks the merged manifest of a release build before it can go to Google Play: only the permissions we declare, no
// plain HTTP, no backup of app data, not debuggable, and nothing new that other apps can open.
// Libraries add to the manifest, so this looks at the merged file, not at app.json.
// Run: node scripts/check-android-manifest.mjs <path to the merged AndroidManifest.xml>
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Each one is explained in docs/play-store/README.md. Add here only together with that table and the Play forms. */
export const ALLOWED = new Set([
  "android.permission.INTERNET",
  "android.permission.ACCESS_NETWORK_STATE",
  "android.permission.READ_SMS",
  "android.permission.RECEIVE_SMS",
  "android.permission.POST_NOTIFICATIONS",
  "android.permission.USE_BIOMETRIC",
  "android.permission.USE_FINGERPRINT",
  "android.permission.VIBRATE",
  "android.permission.RECEIVE_BOOT_COMPLETED",
  "android.permission.WAKE_LOCK",
  "android.permission.FOREGROUND_SERVICE",
]);
/** Held only by Google Play services, so no ordinary app can use a door that asks for it. */
const PLAY_SEND = "com.google.android.c2dm.permission.SEND";
/** Other apps or Android itself may start these. Anything else exported is a new door into the app. */
export const EXPORTED = new Set(["MainActivity", "SmsArrivedReceiver"]);

export function problems(xml) {
  const out = [];
  const attr = (tag, name) => new RegExp(`\\bandroid:${name}="([^"]*)"`).exec(tag)?.[1];
  const app = /<application\b[^>]*>/.exec(xml)?.[0] ?? "";
  if (!app) return ["no <application> found: is this the merged manifest?"];
  const id = /\bpackage="([^"]+)"/.exec(xml)?.[1] ?? "";
  for (const [tag] of xml.matchAll(/<uses-permission\b[^>]*>/g)) {
    const name = attr(tag, "name") ?? "";
    if (!ALLOWED.has(name) && !name.startsWith(`${id}.`)) out.push(`permission not declared: ${name}`);
  }
  if (attr(app, "allowBackup") !== "false") out.push("allowBackup must be false");
  if (attr(app, "debuggable") === "true") out.push("the build is debuggable");
  if (attr(app, "usesCleartextTraffic") === "true") out.push("plain HTTP is allowed");
  if (!attr(app, "networkSecurityConfig")) out.push("the network security config is missing");
  for (const [tag] of xml.matchAll(/<(?:activity|activity-alias|service|receiver|provider)\b[^>]*>/g)) {
    const name = attr(tag, "name") ?? "";
    const guard = attr(tag, "permission");
    if (attr(tag, "exported") !== "true") continue;
    if (name.endsWith("SmsArrivedReceiver") && guard !== "android.permission.BROADCAST_SMS") out.push("SmsArrivedReceiver can be started by other apps");
    // A component behind a system permission (BIND_JOB_SERVICE, DUMP) can only be started by Android.
    if (!EXPORTED.has(name.split(".").pop()) && !guard?.startsWith("android.permission.") && guard !== PLAY_SEND) out.push(`other apps can open ${name}`);
  }
  return out;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const found = problems(readFileSync(process.argv[2], "utf8"));
  for (const p of found) console.error(`FAIL ${p}`);
  if (found.length) process.exit(1);
  console.log("The merged manifest is as declared");
}
