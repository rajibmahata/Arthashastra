import { useEffect, useState } from "react";
import { View } from "react-native";
import { BiometricCard, FormError, PrimaryButton, PrivacyNote, Screen, SecondaryButton, SignOutSheet, TextField } from "../../components";
import { useAuth } from "../../lib/auth-context";
import { biometrics } from "../../lib/biometrics";
import { useSubmit } from "../../lib/use-submit";

export default function Unlock() {
  const auth = useAuth();
  const [password, setPassword] = useState("");
  const { busy, error, run } = useSubmit();
  const [leaving, setLeaving] = useState(false);
  const [bio, setBio] = useState(false);
  const [bioFailed, setBioFailed] = useState(false);
  const email = auth.vault?.email;
  const tryBiometrics = async () => {
    if (!email) return;
    const dk = await biometrics.unlock(email);
    if (dk) await auth.unlockWithKey(dk);
    else setBioFailed(true);
  };
  useEffect(() => {
    if (!email) return;
    void biometrics.enabled(email).then((on) => {
      setBio(on);
      if (on) void tryBiometrics();
    });
  }, [email]);
  const go = async () => {
    await run(() => auth.unlock(password));
  };
  return (
    <Screen sideTitle="Welcome back" sideText="Unlock happens on this device. Nothing is sent." title="Unlock Arthashastra" subtitle={auth.vault ? `Signed in as ${auth.vault.email}` : undefined}>
      <View className="gap-4">
        {bio ? <BiometricCard label="Unlock with biometrics" onPress={() => void tryBiometrics()} /> : null}
        {bio && bioFailed ? <FormError message="The fingerprint did not open it. Try again, or use your password" /> : null}
        <TextField label="Password" icon="lock" value={password} onChangeText={setPassword} secure autoComplete="current-password" onSubmit={go} />
        <FormError message={error} />
        <PrimaryButton large label="Unlock" busyLabel="Opening your data" loading={busy} disabled={!password} onPress={go} />
        <SecondaryButton label="Sign out of this device" onPress={() => setLeaving(true)} />
        <SignOutSheet visible={leaving} onClose={() => setLeaving(false)} />
        <PrivacyNote text="Unlocking happens on this device. Nothing is sent." />
      </View>
    </Screen>
  );
}
