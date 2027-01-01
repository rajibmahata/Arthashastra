import { noteFor, type AppNews } from "./app-news";
import { DEMO } from "./config";

/** The web app is always the newest version when it opens, so it has nothing to say. */
export const startUpdateCheck = (): void => {};

/** The browser tests and pictures look at the phone card in the demo build. */
export async function appNews(): Promise<AppNews | null> {
  const kind = DEMO ? localStorage.getItem("demo.update") : null;
  if (kind !== "ready" && kind !== "updated") return null;
  return { kind, versionCode: 12, version: "1.5.1", note: noteFor(12) };
}

export async function closeNews(): Promise<void> {
  if (DEMO) localStorage.removeItem("demo.update");
}

export async function openUpdate(): Promise<void> {}
