import { Redirect } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { Card, FormError, InfoBanner, PrimaryButton, QrCode, Screen, Text, TextField } from "../../components";
import { useAuth } from "../../lib/auth-context";
import { useSubmit } from "../../lib/use-submit";

export default function Setup2fa() {
  const auth = useAuth();
  const [code, setCode] = useState("");
  const { busy, error, run } = useSubmit();
  const done = auth.signedUp;
  // Once the code is accepted the person is signed in and the gate sends them on: no second redirect.
  if (!done) return auth.status === "signed-in" ? null : <Redirect href="/sign-in" />;
  const go = async () => {
    await run(() => auth.confirmSetup(code));
  };
  return (
    <Screen sideTitle="Last step" sideText="Link your authenticator app. It gives you a fresh code each time you sign in." step="Step 3 of 3" title="Set up your authenticator" subtitle="Scan this with an authenticator app such as Google Authenticator or Aegis, then type the 6 digit code it shows.">
      <View className="items-center gap-3">
        <QrCode text={done.setup.otpauth_uri} label="Authenticator setup code" />
        <Text variant="body-sm" className="text-on-surface-variant">
          Cannot scan? Type this key into the app
        </Text>
        <Text variant="mono-sm" selectable accessibilityLabel="Authenticator key">
          {done.setup.totp_secret}
        </Text>
      </View>
      <Card tone="low">
        <Text variant="title-md">Your sign in recovery codes</Text>
        <Text variant="body-sm" className="mb-2 text-on-surface-variant">
          Each works once if you lose your phone. They are shown only now.
        </Text>
        <View className="flex-row flex-wrap gap-x-4 gap-y-1">
          {done.setup.recovery_codes.map((c) => (
            <Text key={c} variant="mono-sm" selectable>
              {c}
            </Text>
          ))}
        </View>
      </Card>
      <InfoBanner tone="warning" text="Save these codes now. We cannot show them again" />
      <View className="gap-4">
        <TextField label="Code from the app" icon="shield_lock" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" mono big onSubmit={go} />
        <FormError message={error} />
        <PrimaryButton large label="Finish" busyLabel="Setting up" loading={busy} disabled={code.trim().length < 6} onPress={go} />
      </View>
    </Screen>
  );
}
