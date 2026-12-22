import { describe, expect, it } from "vitest";
import { formatPublished, formatSize, parseVersion } from "../lib/apkInfo";

describe("APK details shown on the front page", () => {
  it("shows the size in whole MB from the content length", () => {
    expect(formatSize("73978507")).toBe("74 MB");
    expect(formatSize(null)).toBeNull();
    expect(formatSize("0")).toBeNull();
    expect(formatSize("abc")).toBeNull();
  });
  it("shows the publish date from the last modified header", () => {
    expect(formatPublished("Sat, 19 Dec 2026 12:00:00 GMT")).toBe("19 Dec 2026");
    expect(formatPublished(null)).toBeNull();
    expect(formatPublished("not a date")).toBeNull();
  });
  it("takes a version only when the file really holds one", () => {
    expect(parseVersion("0.1.0 (build 1)\n")).toBe("0.1.0 (build 1)");
    expect(parseVersion("1.2")).toBe("1.2");
    expect(parseVersion("<!doctype html>")).toBeNull();
    expect(parseVersion(null)).toBeNull();
  });
});
