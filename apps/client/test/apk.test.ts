import { describe, expect, it } from "vitest";
import { parseFingerprint } from "../lib/fingerprint";

describe("parseFingerprint", () => {
  const hex = "a".repeat(64);
  it("reads sha256sum output", () => {
    expect(parseFingerprint(`${hex.toUpperCase()}  app-release.apk\n`)).toBe(hex);
  });
  it("rejects a web page and empty text", () => {
    expect(parseFingerprint("<!doctype html><html></html>")).toBeNull();
    expect(parseFingerprint("")).toBeNull();
    expect(parseFingerprint(null)).toBeNull();
  });
});
