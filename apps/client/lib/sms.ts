import { PermissionsAndroid } from "react-native";
import type { CaptureEnv } from "@arthashastra/core/src/agents/capture";
import { syncInbox, type InboxReport } from "@arthashastra/core/src/agents/sms-sync";
import ArthashastraSms from "../modules/arthashastra-sms";
import { kv } from "./kv";

export const smsSupported = true;

export async function hasSmsPermission(): Promise<boolean> {
  return PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_SMS);
}

export async function requestSmsPermission(): Promise<boolean> {
  const r = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.READ_SMS, {
    title: "Read bank messages",
    message: "Arthashastra reads messages from bank senders to record your transactions. One time codes and personal messages are ignored and never stored.",
    buttonPositive: "Allow",
    buttonNegative: "Not now",
  });
  return r === PermissionsAndroid.RESULTS.GRANTED;
}

/** Reads new messages since the last pass (the first pass reads 90 days). Returns null when permission is missing. */
export async function importSms(env: CaptureEnv, email: string, now: number): Promise<InboxReport | null> {
  if (!(await hasSmsPermission())) return null;
  const key = `arthashastra.sms.cursor.${email}`;
  return syncInbox(
    env,
    { readInbox: (since, limit) => ArthashastraSms.readInbox(since, limit) },
    {
      async get() {
        const v = await kv.get(key);
        return v ? Number(v) : null;
      },
      async set(ms) {
        await kv.set(key, String(ms));
      },
    },
    now,
  );
}
