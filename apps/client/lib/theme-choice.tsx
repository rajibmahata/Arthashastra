import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { kv } from "./kv";
import type { ThemeChoice } from "../design/theme";

const KEY = "arthashastra.theme";
interface Value {
  choice: ThemeChoice;
  setChoice: (c: ThemeChoice) => void;
}
const Ctx = createContext<Value>({ choice: "system", setChoice: () => undefined });

/** The look of this device only: it is not synced, so a phone can be dark and a laptop light. */
export function ThemeChoiceProvider({ children }: { children: (choice: ThemeChoice) => ReactNode }) {
  const [choice, set] = useState<ThemeChoice>("system");
  useEffect(() => {
    void kv.get(KEY).then((v) => {
      if (v === "light" || v === "dark") set(v);
    });
  }, []);
  const setChoice = useCallback((c: ThemeChoice) => {
    set(c);
    void kv.set(KEY, c).catch(() => undefined); // if it cannot be kept, the choice lasts until the app closes
  }, []);
  const value = useMemo(() => ({ choice, setChoice }), [choice, setChoice]);
  return <Ctx.Provider value={value}>{children(choice)}</Ctx.Provider>;
}

export const useThemeChoice = (): Value => useContext(Ctx);
