import { Link, useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { passwordProblem } from "@arthashastra/core/src/auth/index";
import { PasswordChecklist, PrimaryButton, PrivacyNote, Screen, SecurityTicks, Text, TextField } from "../../components";
import { useAuth } from "../../lib/auth-context";

export default function CreateAccount() {
  const auth = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [touched, setTouched] = useState(false);
  const rule = touched && password ? passwordProblem(password, email) : null;
  const mismatch = touched && again && again !== password ? "The passwords do not match" : undefined;
  const valid = email.includes("@") && !passwordProblem(password, email) && password === again;
  const next = () => {
    setTouched(true);
    if (!valid) return;
    auth.setDraft({ email, password });
    router.push("/recovery-choice");
  };
  return (
    <Screen sideTitle="Create your account" sideText="Your password locks your data on this device. We never see it." step="Step 1 of 3" title="Create your account" subtitle="Choose a password you will remember. It locks your data on this device.">
      <View className="gap-4">
        <SecurityTicks where="signup" />
        <TextField label="Email" icon="mail" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" autoComplete="email" />
        <TextField label="Password" icon="lock" value={password} onChangeText={(v) => { setPassword(v); setTouched(true); }} secure autoComplete="new-password" {...(rule ? { error: rule } : {})} />
        <TextField label="Repeat password" icon="lock" value={again} onChangeText={setAgain} secure autoComplete="new-password" {...(mismatch ? { error: mismatch } : {})} onSubmit={next} />
        <PasswordChecklist password={password} email={email} />
        <PrimaryButton large label="Continue" disabled={!email || !password || !again} onPress={next} />
        <PrivacyNote text="If you lose your password and the recovery option you pick next, your data cannot be opened by anyone." />
      </View>
      <Link href="/sign-in" accessibilityRole="link">
        <Text variant="label-lg" className="text-primary">
          I already have an account
        </Text>
      </Link>
    </Screen>
  );
}
