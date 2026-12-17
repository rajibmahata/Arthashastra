import { StatusBar } from "expo-status-bar";
import { createContext, useContext, useMemo, type ReactNode } from "react";
import { useColorScheme as useSystemScheme, View } from "react-native";
import { vars } from "nativewind";
import { schemeVars } from "./scheme";
import { COLORS, type ColorToken, type Scheme } from "./tokens";

export type ThemeChoice = "system" | Scheme;

interface ThemeValue {
  scheme: Scheme;
  color: (token: ColorToken) => string;
}
const Ctx = createContext<ThemeValue>({ scheme: "light", color: (t) => COLORS.light[t] });

/** Wraps the app: sets the colour variables for the chosen scheme. `choice` is the user override. */
export function ThemeProvider({ choice = "system", children }: { choice?: ThemeChoice; children: ReactNode }) {
  const system = useSystemScheme();
  const scheme: Scheme = choice === "system" ? (system === "dark" ? "dark" : "light") : choice;
  const value = useMemo<ThemeValue>(() => ({ scheme, color: (t) => COLORS[scheme][t] }), [scheme]);
  const style = useMemo(() => vars(schemeVars(scheme)), [scheme]);
  return (
    <Ctx.Provider value={value}>
      <View style={[{ flex: 1 }, style]} className={scheme === "dark" ? "dark bg-background" : "bg-background"}>
        {/* Edge to edge: the app draws behind the status bar, so its icons must contrast with the page (dark on light, light on dark). */}
        <StatusBar style={scheme === "dark" ? "light" : "dark"} />
        {children}
      </View>
    </Ctx.Provider>
  );
}

export const useTheme = (): ThemeValue => useContext(Ctx);
