import { createRequire } from "node:module";
import { describe, expect, it } from "vitest";
import { AWAY_LIMIT_MS, isDue } from "../lib/auto-lock-rule";

const require = createRequire(import.meta.url);
const { secure } = require("../plugins/screen-privacy.cjs") as { secure(source: string): string };
const { expo } = require("../app.json") as { expo: { plugins: unknown[] } };

describe("auto lock", () => {
  it("is due at the limit, not before, and when the clock was set back", () => {
    expect(isDue(1000, 1000 + AWAY_LIMIT_MS - 1, AWAY_LIMIT_MS)).toBe(false);
    expect(isDue(1000, 1000 + AWAY_LIMIT_MS, AWAY_LIMIT_MS)).toBe(true);
    expect(isDue(1000, 999, AWAY_LIMIT_MS)).toBe(true);
  });
});

describe("screen privacy plugin", () => {
  const main = "class MainActivity {\n  override fun onCreate(savedInstanceState: Bundle?) {\n    super.onCreate(null)\n  }\n}\n";
  it("sets the flag once, before the first frame", () => {
    const out = secure(main);
    expect(out.indexOf("FLAG_SECURE")).toBeGreaterThan(-1);
    expect(out.indexOf("FLAG_SECURE")).toBeLessThan(out.indexOf("super.onCreate"));
    expect(secure(out)).toBe(out);
  });
  it("fails the build instead of silently leaving screens open", () => {
    expect(() => secure("class MainActivity")).toThrow("screen-privacy");
  });
  it("is part of the app config", () => {
    expect(expo.plugins).toContain("./plugins/screen-privacy.cjs");
  });
});
