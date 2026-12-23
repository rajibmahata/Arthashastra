import { Redirect, useRouter } from "expo-router";
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";
import { confirmMatches, newRecoveryCode, pickConfirmPositions, type RecoveryCode } from "@arthashastra/core/src/auth/index";
import { Card, FormError, Icon, InfoBanner, PrimaryButton, PrivacyNote, Screen, SecondaryButton, Text, TextField } from "../../components";
import { useAuth } from "../../lib/auth-context";
import { useSubmit } from "../../lib/use-submit";

type Phase = "choose" | "show" | "confirm";

function Option({ title, text, selected, disabled, onPress }: { title: string; text: string; selected: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="radio"
      aria-checked={selected}
      accessibilityState={{ checked: selected, disabled: !!disabled }}
      disabled={disabled}
      onPress={onPress}
      className={`gap-1 rounded-lg border-[1.5px] p-4 ${selected ? "border-primary bg-primary-container" : "border-outline-variant bg-surface-container-lowest"} ${disabled ? "opacity-50" : ""}`}
    >
      <View className="flex-row items-center gap-2">
        <Icon name={selected ? "check_circle" : "radio_button_unchecked"} tone={selected ? "on-primary-container" : "on-surface-variant"} />
        <Text variant="title-md" className={selected ? "text-on-primary-container" : "text-on-surface"}>
          {title}
        </Text>
      </View>
      <Text variant="body-md" className={selected ? "text-on-primary-container" : "text-on-surface-variant"}>
        {text}
      </Text>
    </Pressable>
  );
}

export default function RecoveryChoice() {
  const auth = useAuth();
  const router = useRouter();
  const [mode, setMode] = useState<"admin" | "code">(auth.adminKeySet ? "admin" : "code");
  const [phase, setPhase] = useState<Phase>("choose");
  const [code, setCode] = useState<RecoveryCode | null>(null);
  const [typed, setTyped] = useState(["", "", ""]);
  const positions = useMemo(() => pickConfirmPositions(), [code]);
  const { busy, error, setError, run } = useSubmit();

  if (!auth.draft && !auth.signedUp) return <Redirect href="/create-account" />;
  if (auth.signedUp) return <Redirect href="/setup-2fa" />;

  const choose = async () => {
    if (mode === "admin") {
      if (await run(() => auth.signUp("admin"))) router.replace("/setup-2fa");
      return;
    }
    setCode(await newRecoveryCode());
    setPhase("show");
  };
  const finish = async () => {
    if (!code) return;
    if (!confirmMatches(code.words, positions, typed)) {
      setError("One of those words does not match. Check your copy and try again");
      return;
    }
    if (await run(() => auth.signUp("code", code))) router.replace("/setup-2fa");
  };

  if (phase === "show" && code) {
    return (
      <Screen sideTitle="Create your account" sideText="Pick how you get back in if you forget your password." step="Step 2 of 3" title="Write down your recovery code" subtitle="These 24 words are the only way back in if you forget your password. Write them on paper, in order, and keep them safe.">
        <Card tone="low">
          <View accessibilityLabel="Your 24 recovery words" className="flex-row flex-wrap gap-2">
            {code.words.map((w, i) => (
              <View key={i} className="w-[31%] flex-row items-center gap-1 rounded-md bg-surface-container-lowest px-2 py-2">
                <Text variant="mono-sm" className="text-on-surface-variant">
                  {i + 1}
                </Text>
                <Text variant="body-md">{w}</Text>
              </View>
            ))}
          </View>
        </Card>
        <InfoBanner tone="warning" text="Never take a screenshot or share these words. Anyone who has them can open your data" />
        <PrimaryButton label="I wrote it down" onPress={() => setPhase("confirm")} />
      </Screen>
    );
  }
  if (phase === "confirm" && code) {
    return (
      <Screen sideTitle="Create your account" sideText="Pick how you get back in if you forget your password." step="Step 2 of 3" title="Check your copy" subtitle="Type the words at these positions from your paper copy.">
        <View className="gap-4">
          {positions.map((p, i) => (
            <TextField key={p} label={`Word ${p}`} value={typed[i] ?? ""} onChangeText={(v) => setTyped((t) => t.map((x, j) => (j === i ? v : x)))} mono />
          ))}
          <FormError message={error} />
          <PrimaryButton large label="Create my account" busyLabel="Creating your account" loading={busy} disabled={typed.some((t) => !t.trim())} onPress={finish} />
          <SecondaryButton label="Show the words again" onPress={() => setPhase("show")} />
        </View>
      </Screen>
    );
  }
  return (
    <Screen sideTitle="Create your account" sideText="Pick how you get back in if you forget your password." step="Step 2 of 3" title="How should we help you recover?" subtitle="If you forget your password, you need one of these. You can not change this later.">
      <View accessibilityRole="radiogroup" className="gap-3">
        <Option
          title="Admin can help me recover"
          text={auth.adminKeySet ? "The admin can restore your access after checking it is you. The admin still cannot read your data." : "Not available on this server yet. The admin recovery key is not set up."}
          selected={mode === "admin"}
          disabled={!auth.adminKeySet}
          onPress={() => setMode("admin")}
        />
        <Option title="Only I can recover" text="You get a 24 word code. Nobody else can restore your access, not even the admin." selected={mode === "code"} onPress={() => setMode("code")} />
      </View>
      <FormError message={error} />
      <PrimaryButton large label="Continue" busyLabel="Creating your account" loading={busy} onPress={choose} />
      <PrivacyNote text="Lose your password and your recovery option, and your data is gone for good. That is what keeps it private." />
    </Screen>
  );
}
