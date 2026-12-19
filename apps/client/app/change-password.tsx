import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { passwordProblem } from "@arthashastra/core/src/auth/index";
import { FormError, InfoBanner, PrimaryButton, PrivacyNote, Screen, SecondaryButton, TextField } from "../components";
import { useAuth } from "../lib/auth-context";
import { useSubmit } from "../lib/use-submit";

export default function ChangePassword() {
  const auth = useAuth();
  const router = useRouter();
  const forced = auth.session?.mustChangePassword === true;
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const { busy, error, run } = useSubmit();
  const problem = next ? passwordProblem(next, auth.vault?.email) : null;
  const go = async () => {
    if (await run(() => auth.changePassword(current, next))) router.replace("/(tabs)");
  };
  return (
    <Screen sideTitle="Your password, your lock" sideText="Only the lock on your data changes. The data stays as it is." title={forced ? "Choose a new password" : "Change password"} subtitle={forced ? "You signed in with a temporary password. Set your own now." : undefined}>
      <View className="gap-4">
        {forced ? <InfoBanner tone="warning" text="Your data stays readable. Only the password changes" /> : null}
        <TextField label={forced ? "Temporary password" : "Current password"} icon="lock" value={current} onChangeText={setCurrent} secure autoComplete="current-password" />
        <TextField label="New password" icon="lock" value={next} onChangeText={setNext} secure autoComplete="new-password" {...(problem ? { error: problem } : {})} />
        <TextField label="Repeat new password" icon="lock" value={again} onChangeText={setAgain} secure autoComplete="new-password" {...(again && again !== next ? { error: "The passwords do not match" } : {})} />
        <FormError message={error} />
        <PrimaryButton label="Save password" loading={busy} disabled={!current || !next || next !== again || !!problem} onPress={go} />
        {forced ? null : <SecondaryButton label="Cancel" onPress={() => router.back()} />}
        <PrivacyNote text="Your data is not re-encrypted. Only its lock changes." />
      </View>
    </Screen>
  );
}
