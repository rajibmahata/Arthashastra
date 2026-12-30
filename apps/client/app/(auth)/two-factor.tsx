import { Redirect, useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { CodeHelp, CodePicture, FormError, OpenAuthenticator, PrimaryButton, PrivacyNote, SecondaryButton, Screen, TextField } from "../../components";
import { useAuth } from "../../lib/auth-context";
import { useSubmit } from "../../lib/use-submit";

export default function TwoFactor() {
  const auth = useAuth();
  const router = useRouter();
  const [code, setCode] = useState("");
  const [recovery, setRecovery] = useState(false);
  const [help, setHelp] = useState(false);
  const { busy, error, run } = useSubmit();
  if (!auth.pending) return auth.status === "signed-in" ? null : <Redirect href="/sign-in" />;
  const go = async () => {
    await run(() => auth.verifyCode(code));
  };
  return (
    <Screen sideTitle="One more check" sideText="A code from your authenticator app proves it is really you." title="Enter your code" subtitle="Open your authenticator app and type the 6 digit code.">
      <View className="gap-4">
        {recovery ? (
          <TextField label="Recovery code" icon="key" value={code} onChangeText={setCode} placeholder="abcde-12345" autoComplete="off" mono onSubmit={go} />
        ) : (
          <TextField label="Code" icon="shield_lock" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" mono big onSubmit={go} />
        )}
        <FormError message={error} />
        <PrimaryButton large label="Verify" busyLabel="Checking your code" loading={busy} disabled={code.trim().length < 6} onPress={go} />
        {recovery ? null : <OpenAuthenticator />}
        {recovery ? null : help ? (
          <>
            <CodePicture email={auth.pending.email} />
            <CodeHelp />
          </>
        ) : (
          <SecondaryButton label="Where do I find the code?" onPress={() => setHelp(true)} />
        )}
        <SecondaryButton
          label={recovery ? "Use my authenticator app" : "Use a recovery code"}
          onPress={() => {
            setRecovery((r) => !r); // recovery codes have letters, which the number keyboard cannot type
            setCode("");
          }}
        />
        <SecondaryButton label="Back" onPress={() => router.replace(auth.status === "locked" ? "/unlock" : "/sign-in")} />
        <PrivacyNote text="Codes are checked once and cannot be reused." />
      </View>
    </Screen>
  );
}
