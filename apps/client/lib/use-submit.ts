import { useCallback, useState } from "react";
import { explain } from "@arthashastra/core/src/auth/index";

/** Opening a password is heavy work that holds the screen still, so the busy state is drawn first. */
const letItPaint = (): Promise<void> => new Promise((done) => setTimeout(done, 40));

/** Run an async action with a busy flag and a plain-words error. Returns true when it worked. */
export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async (action: () => Promise<void>): Promise<boolean> => {
    setBusy(true);
    setError(null);
    try {
      await letItPaint();
      await action();
      return true;
    } catch (e) {
      setError(explain(e));
      return false;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, error, setError, run };
}
