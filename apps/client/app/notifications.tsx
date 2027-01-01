import { useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { Linking, Platform } from "react-native";
import { ALERT_KINDS, mutedKinds, notifyDue, setKindMuted } from "@arthashastra/core/src/agents/alerts";
import { quietHabits, setHabitChoice } from "@arthashastra/core/src/agents/habits";
import { Card, InfoBanner, PrimaryButton, SecondaryButton, SubScreen, Text, ToggleRow } from "../components";
import { askNotificationPermission, notificationPermission, notifier, type Permission } from "../lib/notifier";
import { backgroundEnabled, backgroundSupported, disableBackground, enableBackground } from "../lib/background";
import { useAuth } from "../lib/auth-context";
import { useAction } from "../lib/account";
import { backTarget } from "../lib/nav";
import { useDevice, useView } from "../lib/device";
import { useOnReturn } from "../lib/use-on-return";

/** S10: which alerts you want to be told about. Alerts are checked at 08:00 IST on Android and whenever the app opens on the web. */
export default function Notifications() {
  const device = useDevice();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const { data: quiet } = useView((db) => quietHabits(db));
  const { data: muted } = useView((db) => mutedKinds(db));
  const [perm, setPerm] = useState<Permission>("unsupported");
  const { error, run } = useAction();
  const auth = useAuth();
  const [bg, setBg] = useState(false);
  /** What the phone shows by itself follows the permission and the switches at once. */
  const replan = async (): Promise<void> => {
    if (device.env) await notifyDue(device.env, notifier, device.now());
  };
  useOnReturn(() => {
    void backgroundEnabled().then(setBg);
    void notificationPermission().then(setPerm);
  });
  return (
    <SubScreen title="Notifications" back={backTarget(from, "/sources")}>
      <Text variant="body-md" className="text-on-surface-variant">
        Choose what the app tells you about. Each line says when the alert comes. Alerts you switch off still show in the Alerts list, but nothing pops up.
      </Text>
      {perm === "granted" ? (
        <InfoBanner tone="success" text={Platform.OS === "web" ? "Notifications are allowed in this browser" : "Notifications are allowed on this phone. Investments, bills and regular expenses also show while the app is closed"} />
      ) : perm === "unsupported" ? (
        <InfoBanner tone="info" text={Platform.OS === "web" ? "This browser cannot show notifications. Alerts appear when you open the app" : "This device cannot show notifications"} />
      ) : (
        <Card>
          <Text variant="body-md">{perm === "denied" ? (Platform.OS === "web" ? "Notifications are blocked for this site. Allow them in your browser settings." : "Notifications are blocked. Allow them in the phone settings for this app.") : "Allow notifications so alerts reach you."}</Text>
          {perm !== "denied" ? <PrimaryButton label="Allow notifications" onPress={() => void askNotificationPermission().then((p) => { setPerm(p); return replan(); })} /> : Platform.OS === "web" ? null : <SecondaryButton label="Open phone settings" onPress={() => void Linking.openSettings()} />}
        </Card>
      )}
      {backgroundSupported ? (
        <Card>
          <ToggleRow
            icon="notifications"
            title="Check bank messages when the app is closed"
            sub="Keeps a copy of your data key in the secure Keystore of this phone, so new bank messages, a low balance or a changed price are noticed, and new bank messages can be recorded and synced without opening the app. It wakes only when a bank message arrives, and uses the network only then. Off by default. Turn it off to remove the copy"
            value={bg}
            onChange={(on) =>
              void run(async () => {
                if (on && auth.session) setBg(await enableBackground(auth.session.dk));
                else {
                  await disableBackground();
                  setBg(false);
                }
              })
            }
          />
        </Card>
      ) : null}
      <Card>
        {ALERT_KINDS.map((k) => (
          <ToggleRow
            key={k.kind}
            icon="notifications"
            title={k.label}
            sub={k.help}
            value={!(muted ?? []).includes(k.kind)}
            onChange={(on) => void run(async () => { await setKindMuted(device.env!, k.kind, !on); await replan(); device.refresh(); })}
          />
        ))}
      </Card>
      {quiet && quiet.length > 0 ? (
        <Card>
          {quiet.map((q) => (
            <ToggleRow key={q.payeeId} icon="receipt_long" title={q.name} sub="Alerts for this shop are off" value={false} onChange={() => void run(async () => { await setHabitChoice(device.env!, q.payeeId, { off: false }); await replan(); device.refresh(); })} />
          ))}
        </Card>
      ) : null}
      {error ? <InfoBanner tone="alert" text={error} /> : null}
    </SubScreen>
  );
}
