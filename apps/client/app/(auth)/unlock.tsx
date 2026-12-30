import { useRouter } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { BiometricCard, FormError, InfoBanner, PrimaryButton, PrivacyNote, Screen, SecondaryButton, SignOutSheet, TextField } from "../../components";
import { useAuth } from "../../lib/auth-context";
import { biometrics } from "../../lib/biometrics";
import { useSubmit } from "../../lib/use-submit";

export default function Unlock() {
  const auth = useAuth();
  const router = useRouter();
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
    let code = false;
    const done = await run(async () => {
      code = (await auth.unlock(password)) === "code";
    });
    if (done && code) router.push("/two-factor");
  };
  return (
    <Screen sideTitle="Welcome back" sideText="Unlock happens on this device. Your password never leaves it." title={auth.codeDue ? "Confirm it is you" : "Unlock Arthashastra"} subtitle={auth.vault ? `Signed in as ${auth.vault.email}` : undefined}>
      <View className="gap-4">
        {auth.codeDue ? <InfoBanner text="Type your password, then a code from your authenticator app. We ask every 30 days, or when this sign in was ended. Your records are still here" /> : null}
        {bio && !auth.codeDue ? <BiometricCard label="Unlock with biometrics" onPress={() => void tryBiometrics()} /> : null}
        {bio && bioFailed && !auth.codeDue ? <FormError message="The fingerprint did not open it. Try again, or use your password" /> : null}
        <TextField label="Password" icon="lock" value={password} onChangeText={setPassword} secure autoComplete="current-password" onSubmit={go} />
        <FormError message={error} />
        <PrimaryButton large label={auth.codeDue ? "Continue" : "Unlock"} busyLabel={auth.codeDue ? "Checking your password" : "Opening your data"} loading={busy} disabled={!password} onPress={go} />
        <SecondaryButton label="Sign out of this device" onPress={() => setLeaving(true)} />
        <SignOutSheet visible={leaving} onClose={() => setLeaving(false)} />
        <PrivacyNote text={auth.codeDue ? "Your password never leaves this device." : "Unlocking happens on this device. Your password is not sent."} />
      </View>
    </Screen>
  );
}
