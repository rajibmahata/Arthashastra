import { useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { passwordProblem } from "@arthashastra/core/src/auth/index";
import { FormError, InfoBanner, PrimaryButton, PrivacyNote, Screen, SecondaryButton, TextField } from "../../components";
import { useAuth } from "../../lib/auth-context";
import { useSubmit } from "../../lib/use-submit";

type Phase = "email" | "code" | "waiting" | "words" | "done";

const WAITING: Record<string, string> = {
  approved: "Approved. The admin is making your temporary password.",
  done: "Done. Sign in with the temporary password the admin gave you.",
  rejected: "The admin did not approve this request. Speak to the admin, then ask again.",
  expired: "This request has run out. Go back to sign in and ask again.",
};

export default function ResetPassword() {
  const auth = useAuth();
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [words, setWords] = useState("");
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [state, setState] = useState("pending");
  const { busy, error, run } = useSubmit();

  if (phase === "email") {
    const send = async () => {
      if (await run(() => auth.recoveryRequest(email))) setPhase("code");
    };
    return (
      <Screen sideTitle="Locked out?" sideText="We will check it is you, then help you set a new password." step="Step 1 of 2" title="Reset your password" subtitle="Enter your registered email. We will send a 6 digit code to it.">
        <View className="gap-4">
          <TextField label="Registered email" icon="mail" value={email} onChangeText={setEmail} placeholder="you@example.com" keyboardType="email-address" autoComplete="email" onSubmit={send} />
          <FormError message={error} />
          <PrimaryButton large label="Send code" loading={busy} disabled={!email.includes("@")} onPress={send} />
          <SecondaryButton label="Back to sign in" onPress={() => router.replace("/sign-in")} />
          <PrivacyNote text="We show the same message whether or not the email has an account." />
        </View>
      </Screen>
    );
  }
  if (phase === "code") {
    const verify = async () => {
      const answer: { mode: "admin" | "code" } = { mode: "admin" };
      const ok = await run(async () => {
        answer.mode = (await auth.recoveryVerify(email, code)).mode;
      });
      if (ok) setPhase(answer.mode === "code" ? "words" : "waiting");
    };
    return (
      <Screen sideTitle="Locked out?" sideText="We will check it is you, then help you set a new password." step="Step 2 of 2" title="Check your email" subtitle="If that email has an account, a code is on its way. It works for 15 minutes.">
        <View className="gap-4">
          <TextField label="6 digit code" icon="mail" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" mono big onSubmit={verify} />
          <FormError message={error} />
          <PrimaryButton large label="Continue" loading={busy} disabled={code.trim().length !== 6} onPress={verify} />
          <SecondaryButton label="Use a different email" onPress={() => setPhase("email")} />
        </View>
      </Screen>
    );
  }
  if (phase === "waiting") {
    const check = async () => {
      await run(async () => setState(await auth.recoveryStatus()));
    };
    return (
      <Screen sideTitle="Locked out?" sideText="We will check it is you, then help you set a new password." title="Waiting for approval" subtitle="The admin has been asked to check that this is you. The admin gives you a temporary password when it is done, and an email tells you to sign in with it.">
        <View className="gap-4">
          <InfoBanner tone={state === "done" ? "success" : state === "rejected" || state === "expired" ? "warning" : "info"} text={WAITING[state] ?? "Not approved yet. You can close this page: an email tells you when it is done."} />
          <FormError message={error} />
          <SecondaryButton label="Check again" loading={busy} onPress={check} />
          <PrimaryButton label="Go to sign in" onPress={() => { auth.clearRecovery(); router.replace("/sign-in"); }} />
        </View>
      </Screen>
    );
  }
  if (phase === "words") {
    const problem = password ? passwordProblem(password, email) : null;
    const save = async () => {
      if (await run(() => auth.recoverWithCode(words, password))) setPhase("done");
    };
    return (
      <Screen sideTitle="Locked out?" sideText="We will check it is you, then help you set a new password." title="Use your recovery code" subtitle="Type your 24 words, then choose a new password.">
        <View className="gap-4">
          <TextField label="24 recovery words" value={words} onChangeText={setWords} multiline mono />
          <TextField label="New password" icon="lock" value={password} onChangeText={setPassword} secure autoComplete="new-password" {...(problem ? { error: problem } : {})} />
          <TextField label="Repeat new password" icon="lock" value={again} onChangeText={setAgain} secure autoComplete="new-password" {...(again && again !== password ? { error: "The passwords do not match" } : {})} />
          <FormError message={error} />
          <PrimaryButton label="Set new password" loading={busy} disabled={!words.trim() || !password || password !== again || !!passwordProblem(password, email)} onPress={save} />
        </View>
      </Screen>
    );
  }
  return (
    <Screen sideTitle="All done" sideText="Your data is exactly as you left it." title="Password changed" subtitle="Your data is exactly as you left it. Sign in with your new password.">
      <PrimaryButton label="Go to sign in" onPress={() => router.replace("/sign-in")} />
    </Screen>
  );
}
