import { useEffect, useRef } from "react";
import { AppState } from "react-native";

/** Runs now and each time the person comes back to the app, for example from the phone settings. */
export function useOnReturn(look: () => void): void {
  const latest = useRef(look);
  latest.current = look;
  useEffect(() => {
    latest.current();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") latest.current();
    });
    return () => sub.remove();
  }, []);
}
