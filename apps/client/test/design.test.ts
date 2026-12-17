import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ICONS } from "../design/icons.generated";
import { COLORS, STATUS, TYPE, fontName, type ColorToken, type Scheme } from "../design/tokens";
import { rgbTriplet, schemeVars } from "../design/scheme";
import * as demo from "../fixtures/demo";
import { splitPercent } from "../lib/split";

const lum = (hex: string): number => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
};
const ratio = (a: string, b: string): number => {
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
};

describe("tokens", () => {
  it("light and dark define the same colour names", () => {
    expect(Object.keys(COLORS.dark).sort()).toEqual(Object.keys(COLORS.light).sort());
  });
  it("text on its own background meets WCAG AA (4.5:1) in both themes", () => {
    const pairs: [string, string][] = [
      ["on-primary", "primary"],
      ["on-primary-container", "primary-container"],
      ["on-secondary", "secondary"],
      ["on-secondary-container", "secondary-container"],
      ["on-error", "error"],
      ["on-error-container", "error-container"],
      ["on-background", "background"],
      ["on-surface", "surface"],
      ["on-surface", "surface-container-lowest"],
      ["on-surface", "surface-container-low"],
      ["on-surface", "surface-container-high"],
      ["on-surface-variant", "surface"],
      ["on-surface-variant", "surface-container-low"],
      ["on-surface-variant", "surface-container-high"],
      ["primary", "surface"],
      ["primary", "surface-container-high"],
      ["primary", "surface-container-low"],
      ["error", "surface"],
      ["on-success", "success"],
      ["on-success-container", "success-container"],
      ["on-warning", "warning"],
      ["on-warning-container", "warning-container"],
      ["success", "surface"],
      ["success", "surface-container-lowest"],
      ["success", "surface-container-low"],
      ["warning", "surface"],
      ["warning", "surface-container-lowest"],
    ];
    for (const scheme of ["light", "dark"] as Scheme[]) {
      for (const [fg, bg] of pairs) {
        const r = ratio(COLORS[scheme][fg as ColorToken], COLORS[scheme][bg as ColorToken]);
        expect(r, `${scheme}: ${fg} on ${bg} is ${r.toFixed(2)}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
  it("status colours meet AA on their containers", () => {
    expect(ratio(STATUS["on-success-container"], STATUS["success-container"])).toBeGreaterThanOrEqual(4.5);
    expect(ratio(STATUS["on-warning-container"], STATUS["warning-container"])).toBeGreaterThanOrEqual(4.5);
    expect(ratio(STATUS.success, COLORS.light["surface-container-lowest"])).toBeGreaterThanOrEqual(4.5);
  });
  it("converts a colour to the triplet NativeWind reads", () => {
    expect(rgbTriplet("#003A3E")).toBe("0 58 62");
    expect(schemeVars("dark")["--c-primary"]).toBe(rgbTriplet(COLORS.dark.primary));
  });
  it("every type style maps to a bundled font name", () => {
    for (const t of Object.values(TYPE)) expect(fontName(t.fontFamily, t.fontWeight)).toMatch(/^(Manrope|InstrumentSans)_\d{3}\w+$|^FragmentMono_400Regular$/);
  });
});

describe("icons", () => {
  it("every icon the Stitch screens use is bundled", () => {
    const used = new Set<string>();
    const dir = join(__dirname, "..", "..", "..", "design", "stitch");
    for (const f of readdirSync(dir).filter((n) => n.endsWith(".html"))) {
      for (const m of readFileSync(join(dir, f), "utf8").matchAll(/material-symbols-outlined[^>]*>([a-z_0-9]+)</g)) used.add(m[1]!);
    }
    expect(used.size).toBeGreaterThan(20);
    expect([...used].filter((n) => !(n in ICONS))).toEqual([]);
  });
});

describe("demo dataset (one set of numbers for every screen)", () => {
  it("flow percentages add up to 100 and include every outflow", () => {
    const seg = demo.flowSegments();
    expect(seg.reduce((a, s) => a + s.pct, 0)).toBe(100);
    expect(seg.map((s) => s.flow)).toContain("Transfers");
    expect(seg.reduce((a, s) => a + s.paise, 0)).toBe(demo.INCOME);
  });
  it("fixed costs are EMIs plus subscriptions plus bills, and exclude SIPs", () => {
    expect(demo.FIXED_COSTS).toBe(3825000);
    expect(demo.SIPS).toBe(1500000);
  });
  it("net worth is assets minus loans, and holdings sum to assets", () => {
    expect(demo.NET_WORTH).toBe(demo.ASSETS - demo.LOANS);
    expect(demo.ASSETS).toBe(demo.HOLDINGS.reduce((a, h) => a + h.paise, 0));
    expect([demo.ASSETS, demo.LOANS, demo.NET_WORTH]).toEqual([241000000, 57000000, 184000000]); // 24.1L, 5.7L, 18.4L
  });
  it("all money is integer paise", () => {
    for (const n of [demo.INCOME, demo.SPENT, demo.LEFT, demo.ASSETS, demo.LOANS, ...demo.TXNS.map((t) => t.amountPaise)]) expect(Number.isInteger(n)).toBe(true);
  });
  it("has no real-looking e-mail or phone number", () => {
    const text = JSON.stringify(demo);
    expect(text).not.toMatch(/@[a-z]+\.[a-z]/i);
    expect(text).not.toMatch(/\b[6-9]\d{9}\b/);
  });
});

describe("splitPercent", () => {
  it("always totals 100", () => {
    for (const parts of [[1, 1, 1], [33, 33, 34], [5, 0, 5], [1, 2, 3, 4, 5, 6, 7]]) expect(splitPercent(parts).reduce((a, b) => a + b, 0)).toBe(100);
    expect(splitPercent([0, 0])).toEqual([0, 0]);
  });
});

describe("copy rules (house style)", () => {
  const dirs = ["components", "fixtures"].map((d) => join(__dirname, "..", d));
  const files = dirs.flatMap((d) => readdirSync(d).filter((f) => f.endsWith(".ts") || f.endsWith(".tsx")).map((f) => join(d, f)));
  it("no apostrophes in user-facing strings", () => {
    for (const f of files) {
      const src = readFileSync(f, "utf8");
      // text children between tags and string literals that are shown to the user
      const shown = [...src.matchAll(/>\s*([A-Za-z][^<>{}\n]*?)\s*</g)].map((m) => m[1]!).concat([...src.matchAll(/(?:text|title|label|sub|placeholder)="([^"]*)"/g)].map((m) => m[1]!));
      for (const s of shown) expect(s, `${f}: ${s}`).not.toMatch(/['’]/);
    }
  });
});

describe("Android system bars", () => {
  const chrome = readFileSync(join(__dirname, "..", "components", "Chrome.tsx"), "utf8");
  const theme = readFileSync(join(__dirname, "..", "design", "theme.tsx"), "utf8");
  const body = (name: string): string => chrome.slice(chrome.indexOf(`export function ${name}`));
  it("the bottom tab bar keeps its tabs above the home and back buttons", () => {
    const fn = body("BottomTabBar").slice(0, body("BottomTabBar").indexOf("\nexport ") === -1 ? undefined : body("BottomTabBar").indexOf("\nexport "));
    expect(fn).toContain("useSafeAreaInsets()");
    expect(fn).toMatch(/paddingBottom:\s*Math\.max\(insets\.bottom/);
  });
  it("a bottom sheet pads for the bottom inset and draws edge to edge", () => {
    const fn = body("Sheet");
    expect(fn).toContain("navigationBarTranslucent");
    expect(fn).toMatch(/paddingBottom:\s*16 \+ insets\.bottom/);
  });
  it("the status bar icons follow the theme, so they stay readable behind an edge to edge bar", () => {
    expect(theme).toContain('<StatusBar style={scheme === "dark" ? "light" : "dark"} />');
  });
});
