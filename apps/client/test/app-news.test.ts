import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { newsWords, noteFor, updatedNews } from "../lib/app-news";

const read = (path: string): string => readFileSync(join(__dirname, "..", path), "utf8");
const { expo } = JSON.parse(read("app.json")) as { expo: { version: string; android: { versionCode: number } } };
const notes = JSON.parse(read("public/release-notes/arthashastra-release-notes.json")) as Record<string, { version: string; note: string }>;

describe("release notes (CR-094)", () => {
  it("has a note for the version that is released next: add one each time versionCode is raised", () => {
    expect(notes[String(expo.android.versionCode)]?.version).toBe(expo.version);
  });
  it("keeps every note short, in house style and within the 500 characters of Google Play", () => {
    for (const [code, { version, note }] of Object.entries(notes)) {
      expect(code).toMatch(/^\d+$/);
      expect(version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(note.length).toBeGreaterThan(20);
      expect(note.length).toBeLessThanOrEqual(200);
      expect(note).not.toMatch(/['’]/);
    }
  });
});

describe("what Home says about versions", () => {
  const installed = { versionCode: 11, versionName: "1.5.0", updated: true };
  it("tells once what changed after an update", () => {
    expect(updatedNews(installed, null)).toMatchObject({ kind: "updated", version: "1.5.0", note: noteFor(11) });
    expect(updatedNews(installed, "10")).not.toBeNull();
    expect(updatedNews(installed, "11")).toBeNull();
  });
  it("says nothing on a first install or without a note", () => {
    expect(updatedNews({ ...installed, updated: false }, null)).toBeNull();
    expect(updatedNews({ ...installed, versionCode: 9999 }, null)).toBeNull();
  });
  it("announces a version also when its note is not on our site yet", () => {
    expect(newsWords({ kind: "ready", versionCode: 12, version: "1.5.1", note: "New." })).toEqual({ title: "Version 1.5.1 is ready", text: "New." });
    expect(newsWords({ kind: "ready", versionCode: 12, version: null, note: null }).title).toBe("A new version is ready");
  });
});

describe("the update check on the phone", () => {
  const kt = (name: string): string => read(`modules/arthashastra-update/android/src/main/java/expo/modules/arthashastraupdate/${name}.kt`);
  it("reads the notes from where the site and the build have them", () => {
    expect(kt("Versions")).toContain('NOTES = "arthashastra-release-notes.json"');
    expect(kt("Versions")).toContain("$siteUrl/release-notes/$NOTES");
    expect(read("modules/arthashastra-update/android/build.gradle")).toContain("public/release-notes");
  });
  it("is closed to other apps", () => {
    expect(read("modules/arthashastra-update/android/src/main/AndroidManifest.xml")).not.toContain('exported="true"');
  });
});
