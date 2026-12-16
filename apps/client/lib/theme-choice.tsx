import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import type { ThemeChoice } from "../design/theme";

const KEY = "arthashastra.theme";
const read = (): ThemeChoice => {
  try {
    const v = globalThis.localStorage?.getItem(KEY);
    return v === "light" || v === "dark" ? v : "system";
  } catch {
    return "system";
  }
};

interface Value {
  choice: ThemeChoice;
  setChoice: (c: ThemeChoice) => void;
}
const Ctx = createContext<Value>({ choice: "system", setChoice: () => undefined });

/** The look of this device only: it is not synced, so a phone can be dark and a laptop light. */
export function ThemeChoiceProvider({ children }: { children: (choice: ThemeChoice) => ReactNode }) {
  const [choice, set] = useState<ThemeChoice>(read);
  const setChoice = useCallback((c: ThemeChoice) => {
    set(c);
    try {
      globalThis.localStorage?.setItem(KEY, c);
    } catch {
      /* private mode: the choice lasts until the tab closes */
    }
  }, []);
  const value = useMemo(() => ({ choice, setChoice }), [choice, setChoice]);
  return <Ctx.Provider value={value}>{children(choice)}</Ctx.Provider>;
}

export const useThemeChoice = (): Value => useContext(Ctx);
