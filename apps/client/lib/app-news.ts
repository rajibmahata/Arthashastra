import notes from "../public/release-notes/arthashastra-release-notes.json";

/** What Home says about versions of the app: a newer one can be installed, or this one is new on the phone. */
export interface AppNews {
  kind: "ready" | "updated";
  versionCode: number;
  /** Null when our site has no note for that version yet. */
  version: string | null;
  note: string | null;
  /** Where the update is. Only for "ready". */
  url?: string;
}

const NOTES: Record<string, { version: string; note: string } | undefined> = notes;

/** The short release note that came with the app. */
export const noteFor = (versionCode: number): string | null => NOTES[String(versionCode)]?.note ?? null;

/** What changed, once after an update, and never on a first install. `seen` is the version it was last shown for. */
export function updatedNews(installed: { versionCode: number; versionName: string; updated: boolean }, seen: string | null): AppNews | null {
  const note = noteFor(installed.versionCode);
  if (!installed.updated || !note || seen === String(installed.versionCode)) return null;
  return { kind: "updated", versionCode: installed.versionCode, version: installed.versionName, note };
}

export function newsWords(n: AppNews): { title: string; text: string } {
  if (n.kind === "updated") return { title: `Updated to version ${n.version}`, text: n.note ?? "" };
  return {
    title: n.version ? `Version ${n.version} is ready` : "A new version is ready",
    text: n.note ?? "Update to get the newest features and fixes.",
  };
}
