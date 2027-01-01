import { Linking } from "react-native";
import ArthashastraUpdate from "../modules/arthashastra-update";
import { updatedNews, type AppNews } from "./app-news";
import { API_URL } from "./config";
import { kv } from "./kv";
import { PLAY_STORE_URL } from "./links";

const SEEN = "arthashastra.update.seen";
/** Coming back to Home must not ask Google Play again each time. */
const ASK_AGAIN_MS = 60 * 60 * 1000;
let asked: { at: number; answer: Promise<AppNews | null> } | null = null;
/** "Later" holds until the app is started again. */
let later = 0;

/** Keeps the check that runs while the app is closed. Needs no sign in and no data key. */
export function startUpdateCheck(): void {
  try {
    if (API_URL) ArthashastraUpdate.start(API_URL);
  } catch {
    // The app works without it.
  }
}

async function ready(): Promise<AppNews | null> {
  const found = await ArthashastraUpdate.available(API_URL).catch(() => null);
  if (!found) return null;
  return { kind: "ready", versionCode: found.versionCode, version: found.version, note: found.note, url: found.from === "play" ? PLAY_STORE_URL : `${API_URL}/android-install` };
}

/** A newer version comes first: what changed in this one no longer matters then. */
export async function appNews(): Promise<AppNews | null> {
  if (!asked || Date.now() - asked.at > ASK_AGAIN_MS) asked = { at: Date.now(), answer: ready() };
  const newer = await asked.answer;
  if (newer) return newer.versionCode === later ? null : newer;
  return updatedNews(ArthashastraUpdate.installed(), await kv.get(SEEN));
}

export async function closeNews(n: AppNews): Promise<void> {
  if (n.kind === "ready") later = n.versionCode;
  else await kv.set(SEEN, String(n.versionCode));
}

export async function openUpdate(n: AppNews): Promise<void> {
  if (n.url) await Linking.openURL(n.url);
}
