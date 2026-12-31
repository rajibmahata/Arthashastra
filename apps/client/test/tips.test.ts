import { describe, expect, it } from "vitest";
import { nextTip, TIPS } from "../lib/tips";

describe("first time tips (CR-082)", () => {
  it("skips a tip whose part is not on the page, and ends", () => {
    expect(nextTip(-1, [true, true, true])).toBe(0);
    expect(nextTip(0, [true, false, true])).toBe(2);
    expect(nextTip(2, [true, true, true])).toBeNull();
  });
  it("is written in the house style", () => {
    for (const t of Object.values(TIPS).flat()) expect(`${t.title} ${t.text}`).not.toMatch(/['\u2019\u2014]/);
  });
});
