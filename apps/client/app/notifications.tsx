import { useState } from "react";
import { Platform } from "react-native";
import { ALERT_KINDS, mutedKinds, setKindMuted } from "@arthashastra/core/src/agents/alerts";
import { Card, InfoBanner, PrimaryButton, SubScreen, Text, ToggleRow } from "../components";
import { useAction } from "../lib/account";
import { useDevice, useView } from "../lib/device";

const permission = (): string => (typeof Notification === "undefined" ? "unsupported" : Notification.permission);

/** S10: which alerts you want to be told about. Alerts are checked at 08:00 IST on Android and whenever the app opens on the web. */
export default function Notifications() {
  const device = useDevice();
  const { data: muted } = useView((db) => mutedKinds(db));
  const [perm, setPerm] = useState(permission());
  const { error, run } = useAction();
  return (
    <SubScreen title="Notifications">
      <Text variant="body-md" className="text-on-surface-variant">
        Choose what the app tells you about. Alerts you switch off still show in the Alerts list, but no notification pops up.
      </Text>
      {perm === "granted" ? (
        <InfoBanner tone="success" text="Notifications are allowed in this browser" />
      ) : perm === "unsupported" ? (
        <InfoBanner tone="info" text={Platform.OS === "web" ? "This browser cannot show notifications. Alerts appear when you open the app" : "Notifications are set up in the Android app"} />
      ) : (
        <Card>
          <Text variant="body-md">{perm === "denied" ? "Notifications are blocked for this site. Allow them in your browser settings." : "Allow notifications so alerts reach you when the app is open."}</Text>
          {perm !== "denied" ? <PrimaryButton label="Allow notifications" onPress={() => void Notification.requestPermission().then(setPerm)} /> : null}
        </Card>
      )}
      <Card>
        {ALERT_KINDS.map((k) => (
          <ToggleRow
            key={k.kind}
            icon="notifications"
            title={k.label}
            sub={k.help}
            value={!(muted ?? []).includes(k.kind)}
            onChange={(on) => void run(async () => { await setKindMuted(device.env!, k.kind, !on); device.refresh(); })}
          />
        ))}
      </Card>
      {error ? <InfoBanner tone="alert" text={error} /> : null}
    </SubScreen>
  );
}
