import { PermissionsAndroid } from "react-native";
import type { CaptureEnv } from "@arthashastra/core/src/agents/capture";
import { BANK_HEADERS } from "@arthashastra/core/src/agents/sms-headers";
import { rereadInbox, syncInbox, type Cursor, type InboxReader, type InboxReport, type RereadInboxReport } from "@arthashastra/core/src/agents/sms-sync";
import ArthashastraSms from "../modules/arthashastra-sms";
import { kv } from "./kv";
import type { SmsAnswer } from "./sms-disclosure";

export const smsSupported = true;

export async function hasSmsPermission(): Promise<boolean> {
  return PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.READ_SMS);
}

/** "blocked": Android no longer asks, so only the phone settings can allow it. */
export async function requestSmsPermission(): Promise<SmsAnswer> {
  const r = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.READ_SMS, {
    title: "Read bank messages",
    message: "Arthashastra reads messages from bank senders to record your transactions. One time codes and personal messages are ignored and never stored.",
    buttonPositive: "Allow",
    buttonNegative: "Not now",
  });
  return r === PermissionsAndroid.RESULTS.GRANTED ? "granted" : r === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN ? "blocked" : "denied";
}

/**
 * Needed so Android starts the app side receiver when a text arrives. READ_SMS alone does not grant it: it is a
 * separate permission of the same group, and an app has to ask for it. Asked only when background checks are turned on.
 */
export async function requestSmsReceivePermission(): Promise<boolean> {
  if (await PermissionsAndroid.check(PermissionsAndroid.PERMISSIONS.RECEIVE_SMS)) return true;
  return (await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECEIVE_SMS)) === PermissionsAndroid.RESULTS.GRANTED;
}

/** Copies the bank sender list to the receiver, which wakes the app only for these senders. Cheap; safe to repeat. */
export function publishBankHeaders(): void {
  try {
    ArthashastraSms.setBankHeaders([...BANK_HEADERS]);
  } catch {
    // An older native build without the receiver: nothing to publish to.
  }
}

// The bank sender list goes with every read, so the native side skips personal texts before they reach the app.
const inbox: InboxReader = { readInbox: (since, limit) => ArthashastraSms.readInbox(since, limit, [...BANK_HEADERS]) };

function cursorOf(email: string): Cursor {
  const key = `arthashastra.sms.cursor.${email}`;
  return {
    async get() {
      const v = await kv.get(key);
      return v ? Number(v) : null;
    },
    async set(ms) {
      await kv.set(key, String(ms));
    },
  };
}

/** Reads new messages since the last pass (the first pass reads 90 days). Returns null when permission is missing. */
export async function importSms(env: CaptureEnv, email: string, now: number): Promise<InboxReport | null> {
  if (!(await hasSmsPermission())) return null;
  return syncInbox(env, inbox, cursorOf(email), now);
}

/** Reads the last 90 days again with the current parsers (CR-045). Returns null when permission is missing. */
export async function rereadAllSms(env: CaptureEnv, email: string, now: number): Promise<RereadInboxReport | null> {
  if (!(await hasSmsPermission())) return null;
  return rereadInbox(env, inbox, cursorOf(email), now);
}
