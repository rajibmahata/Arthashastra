/** Design tokens from design/stitch/kosh_design_system.md, copied into tokens.json by the build. */
import raw from "./tokens.json";

export type Scheme = "light" | "dark";
export type StatusToken = keyof typeof raw.colors.status;
export type ColorToken = keyof typeof raw.colors.light | StatusToken;

export const STATUS: Record<StatusToken, string> = raw.colors.status;
/** Success and warning have no dark set in the Stitch design file; status_dark in tokens.json is ours
 * (flagged in docs/plans/M9a.md) so that text on dark surfaces passes AA. */
export const COLORS: Record<Scheme, Record<ColorToken, string>> = {
  light: { ...raw.colors.light, ...raw.colors.status },
  dark: { ...raw.colors.dark, ...raw.colors.status_dark },
};
export const SPACING = raw.spacing;
export const RADIUS = raw.rounded;
export const MOTION = raw.motion;

export type TypeStyleName = keyof typeof raw.typography;
export interface TypeStyle {
  fontFamily: string;
  fontSize: string;
  fontWeight: number;
  lineHeight: string;
  letterSpacing: string;
}
export const TYPE: Record<TypeStyleName, TypeStyle> = raw.typography as Record<TypeStyleName, TypeStyle>;

/** The loaded font family name for a family and weight (names come from @expo-google-fonts). */
export function fontName(family: string, weight: number): string {
  const w = weight >= 700 ? "700Bold" : weight >= 600 ? "600SemiBold" : weight >= 500 ? "500Medium" : "400Regular";
  const base = family === "Manrope" ? "Manrope" : family === "Fragment Mono" ? "FragmentMono" : "InstrumentSans";
  return base === "FragmentMono" ? "FragmentMono_400Regular" : `${base}_${w}`;
}
