import { COLORS, type ColorToken, type Scheme } from "./tokens";

/** "#003A3E" -> "0 58 62", the form NativeWind expects for rgb(var(--x) / alpha). */
export function rgbTriplet(hex: string): string {
  const h = hex.replace("#", "");
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).join(" ");
}

export function schemeVars(scheme: Scheme): Record<string, string> {
  return Object.fromEntries((Object.keys(COLORS[scheme]) as ColorToken[]).map((k) => [`--c-${k}`, rgbTriplet(COLORS[scheme][k])]));
}
