import { describe, expect, it } from "vitest";
import { activityHref, backTarget } from "../lib/nav";

describe("backTarget", () => {
  it("returns to the screen that opened the detail", () => {
    expect(backTarget("/activity", "/activity")).toBe("/activity");
    expect(backTarget("/activity?filter=review", "/activity")).toBe("/activity?filter=review");
    expect(backTarget("/(tabs)", "/activity")).toBe("/(tabs)");
    expect(backTarget("/ask", "/activity")).toBe("/ask");
  });
  it("falls back when there is no usable address", () => {
    expect(backTarget(undefined, "/activity")).toBe("/activity");
    expect(backTarget("", "/activity")).toBe("/activity");
    expect(backTarget(["/ask"], "/activity")).toBe("/activity");
  });
  it("never leaves the app", () => {
    expect(backTarget("https://evil.example", "/activity")).toBe("/activity");
    expect(backTarget("//evil.example", "/activity")).toBe("/activity");
    expect(backTarget("javascript:alert(1)", "/activity")).toBe("/activity");
    expect(backTarget("/\\evil.example", "/activity")).toBe("/activity");
  });
});

describe("activityHref", () => {
  it("keeps the chosen filter", () => {
    expect(activityHref("all")).toBe("/activity");
    expect(activityHref("review")).toBe("/activity?filter=review");
  });
});
