import { useEffect, useState } from "react";
import { Platform } from "react-native";
import { useAuth } from "../lib/auth-context";
import { useDevice } from "../lib/device";
import { PrimaryButton, SecondaryButton } from "./Buttons";
import { Sheet } from "./Chrome";
import { Loader } from "./Loader";
import { InfoBanner } from "./Surfaces";
import { Text } from "./Text";

/** How long signing out waits for the last changes to be sent. */
const SEND_LIMIT_MS = 10_000;

/** Says what stays and what goes, sends what is waiting, then signs out. The one way out of the app, wherever it is asked. */
export function SignOutPanel({ onStay }: { onStay: () => void }) {
  const auth = useAuth();
  const device = useDevice();
  const [leaving, setLeaving] = useState(false);
  const [unsent, setUnsent] = useState(0);
  const web = Platform.OS === "web";

  const end = async (): Promise<void> => {
    setLeaving(true);
    await auth.signOut().finally(() => setLeaving(false));
  };
  const leave = async (): Promise<void> => {
    setLeaving(true);
    const waiting = (): number => (device.sync === "local" ? 0 : (device.engine?.pendingCount() ?? 0));
    if (waiting() > 0) await Promise.race([device.syncNow(), new Promise((done) => setTimeout(done, SEND_LIMIT_MS))]);
    if (waiting() === 0) return end();
    setUnsent(waiting());
    setLeaving(false);
  };

  if (leaving) return <Loader title="Signing out" lines={["Sending your last changes", "Your connection is slow. Almost there"]} />;
  return (
    <>
      <Text variant="body-md" className="text-on-surface-variant">
        {web
          ? "Your data is cleared from this browser. It comes back when you sign in again with your password and a code."
          : "Your data stays on this phone, locked. To open it again you need your password and a code from your authenticator app. Bank messages are not read while you are signed out."}
      </Text>
      {unsent > 0 ? (
        <InfoBanner tone="warning" text={`${unsent} ${unsent === 1 ? "change was" : "changes were"} not sent yet. ${web ? "If you sign out now they are lost" : "They stay on this phone and are sent after you sign in again"}`} />
      ) : null}
      {unsent > 0 ? <PrimaryButton label="Try to send again" onPress={() => void leave()} /> : <PrimaryButton label="Yes, sign out" icon="logout" onPress={() => void leave()} />}
      {unsent > 0 ? <SecondaryButton label="Sign out anyway" onPress={() => void end()} /> : null}
      <SecondaryButton label="Stay signed in" onPress={onStay} />
    </>
  );
}

export function SignOutSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
  // Asked again from the start each time it opens.
  const [round, setRound] = useState(0);
  useEffect(() => {
    if (visible) setRound((n) => n + 1);
  }, [visible]);
  return (
    <Sheet visible={visible} title="Sign out of this device?" onClose={onClose}>
      <SignOutPanel key={round} onStay={onClose} />
    </Sheet>
  );
}
