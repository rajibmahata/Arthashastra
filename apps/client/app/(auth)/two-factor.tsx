import { Redirect, useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { FormError, PrimaryButton, PrivacyNote, SecondaryButton, Screen, TextField } from "../../components";
import { useAuth } from "../../lib/auth-context";
import { useSubmit } from "../../lib/use-submit";

export default function TwoFactor() {
  const auth = useAuth();
  const router = useRouter();
  const [code, setCode] = useState("");
  const { busy, error, run } = useSubmit();
  if (!auth.pending) return auth.status === "signed-in" ? null : <Redirect href="/sign-in" />;
  const go = async () => {
    await run(() => auth.verifyCode(code));
  };
  return (
    <Screen sideTitle="One more check" sideText="A code from your authenticator app proves it is really you." title="Enter your code" subtitle="Open your authenticator app and type the 6 digit code. A recovery code also works.">
      <View className="gap-4">
        <TextField label="Code" icon="shield_lock" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" mono big onSubmit={go} />
        <FormError message={error} />
        <PrimaryButton large label="Verify" loading={busy} disabled={code.trim().length < 6} onPress={go} />
        <SecondaryButton label="Back" onPress={() => router.replace("/sign-in")} />
        <PrivacyNote text="Codes are checked once and cannot be reused." />
      </View>
    </Screen>
  );
}
