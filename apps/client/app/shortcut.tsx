import { Redirect } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { Card, FormError, InfoBanner, PrimaryButton, SubScreen, Text } from "../components";
import { API_URL, SHORTCUT_ENABLED } from "../lib/config";
import { freshToken } from "../lib/fresh-token";
import { useAuth } from "../lib/auth-context";
import { useDevice } from "../lib/device";

const ENDPOINT = `${API_URL}/api/v1/shortcut/sms`;
const STEPS = [
  "Open Arthashastra on any device once while signed in, so your private inbox key is set up. This only needs doing the first time.",
  "On this page, tap Make a key for my iPhone. The key is shown once. Copy it into a note on the iPhone, or open this page on the iPhone.",
  "On the iPhone open the Shortcuts app, go to Automation, tap New Automation and choose Message.",
  "Under Sender, add each bank sender you use, for example HDFCBK or SBIINB. Choose Run Immediately, then Next.",
  "Add the action Get Contents of URL. Set the URL to the address below and the method to POST.",
  "Add a header named Authorization with the value Bearer followed by a space and your key. Add a header Content-Type with the value application/json.",
  "Set the request body to JSON with three fields: sender (the message sender), body (the message text) and received_at (the message date, in ISO 8601 format).",
  "Save it. The next bank message is forwarded. Open Arthashastra on any device and the transaction is there.",
];

/** S13: how to forward bank messages from an iPhone. The server reads each message only while it answers, then keeps an encrypted copy that only your devices can open. */
/** Off by default: the screen is reachable only when the flag is on. */
export default function ShortcutGate() {
  return SHORTCUT_ENABLED ? <Shortcut /> : <Redirect href="/sources" />;
}

function Shortcut() {
  const { session } = useAuth();
  const device = useDevice();
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const make = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`${API_URL}/api/v1/devices`, {
        method: "POST",
        headers: { Authorization: `Bearer ${await freshToken(session)}`, "Content-Type": "application/json" },
        body: JSON.stringify({ name: "iPhone Shortcut", platform: "ios" }),
      });
      if (!res.ok) throw new Error(String(res.status));
      setToken(((await res.json()) as { device_token: string }).device_token);
    } catch {
      setError("Could not make a key. Check your connection, lock the app, unlock it and try again");
    } finally {
      setBusy(false);
    }
  };
  return (
    <SubScreen title="iPhone Shortcut">
      <Text variant="body-md" className="text-on-surface-variant">
        An iPhone cannot let an app read your messages, so a Shortcut forwards bank messages instead. Each one is read by the server only while it answers, turned into a transaction, locked with a key that only your devices have, and kept until one of your devices collects it. It is not kept in readable form and is never written to a log.
      </Text>
      <Text variant="title-lg" accessibilityRole="header">
        Steps
      </Text>
      <Card>
        {STEPS.map((s, i) => (
          <View key={s} className="flex-row gap-3 py-2">
            <Text variant="title-md" className="text-primary">
              {i + 1}
            </Text>
            <Text variant="body-md" className="flex-1">
              {s}
            </Text>
          </View>
        ))}
      </Card>
      <Card tone="low">
        <Text variant="label-md" className="text-on-surface-variant">
          Address to send to
        </Text>
        <Text variant="mono-sm" selectable>
          {ENDPOINT}
        </Text>
      </Card>
      <FormError message={error} />
      {token ? (
        <Card tone="low">
          <Text variant="label-md" className="text-on-surface-variant">
            Your key. It is shown only now
          </Text>
          <Text variant="mono-sm" selectable>
            {token}
          </Text>
        </Card>
      ) : (
        <PrimaryButton label="Make a key for my iPhone" onPress={() => void make()} loading={busy} disabled={!session} />
      )}
      <InfoBanner tone="info" text={device.sync === "offline" ? "This device is offline. Connect, then make the key" : "You can remove the key any time under Devices and sync. The Shortcut then stops working"} />
    </SubScreen>
  );
}
