import { useState } from "react";
import { View } from "react-native";
import { BiometricCard, FormError, PrimaryButton, PrivacyNote, Screen, SecondaryButton, TextField } from "../../components";
import { useAuth } from "../../lib/auth-context";
import { biometrics } from "../../lib/biometrics";
import { useSubmit } from "../../lib/use-submit";

export default function Unlock() {
  const auth = useAuth();
  const [password, setPassword] = useState("");
  const { busy, error, run } = useSubmit();
  const go = async () => {
    await run(() => auth.unlock(password));
  };
  return (
    <Screen title="Unlock Arthashastra" subtitle={auth.vault ? `Signed in as ${auth.vault.email}` : undefined}>
      <View className="gap-4">
        {biometrics.available ? <BiometricCard label="Unlock with biometrics" /> : null}
        <TextField label="Password" icon="lock" value={password} onChangeText={setPassword} secure autoComplete="current-password" onSubmit={go} />
        <FormError message={error} />
        <PrimaryButton label="Unlock" loading={busy} disabled={!password} onPress={go} />
        <SecondaryButton label="Sign out of this device" onPress={() => void auth.signOut()} />
        <PrivacyNote text="Unlocking happens on this device. Nothing is sent." />
      </View>
    </Screen>
  );
}
