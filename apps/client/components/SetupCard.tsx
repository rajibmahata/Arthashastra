import { useRouter } from "expo-router";
import { useCallback, useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { useAuth } from "../lib/auth-context";
import { biometrics } from "../lib/biometrics";
import { useView } from "../lib/device";
import { kv } from "../lib/kv";
import { notificationPermission } from "../lib/notifier";
import { setupSteps } from "../lib/setup";
import { useOnReturn } from "../lib/use-on-return";
import { Icon } from "./Icon";
import { Card } from "./Surfaces";
import { Text } from "./Text";

type Facts = { alertsOn: boolean; alertsPossible: boolean; fingerprintOn: boolean; fingerprintPossible: boolean; hidden: boolean };

/** Get started: what is left to set up, one tap each. Goes away when all is done, or when it is hidden. */
export function SetupCard() {
  const router = useRouter();
  const email = useAuth().vault?.email;
  const { data: has } = useView((db) => ({
    hasPayments: db.all("SELECT 1 FROM transactions WHERE deleted = 0 LIMIT 1").length > 0,
    hasAccounts: db.all("SELECT 1 FROM accounts WHERE deleted = 0 LIMIT 1").length > 0,
  }));
  const [facts, setFacts] = useState<Facts | null>(null);
  const hiddenKey = `arthashastra.setup.hidden.${email ?? ""}`;
  const look = useCallback(async () => {
    if (!email) return;
    const [perm, fingerprintPossible, fingerprintOn, hidden] = await Promise.all([notificationPermission(), biometrics.supported(), biometrics.enabled(email), kv.get(hiddenKey)]);
    setFacts({ alertsOn: perm === "granted", alertsPossible: perm !== "unsupported", fingerprintOn, fingerprintPossible, hidden: hidden === "1" });
  }, [email, hiddenKey]);
  useOnReturn(() => void look().catch(() => undefined));

  if (!facts || !has || facts.hidden) return null;
  const steps = setupSteps({ phone: Platform.OS !== "web", ...has, ...facts });
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length) return null;
  const hide = (): void => {
    setFacts({ ...facts, hidden: true });
    void kv.set(hiddenKey, "1").catch(() => undefined);
  };
  return (
    <Card>
      <View className="flex-row items-center justify-between">
        <Text variant="title-lg" accessibilityRole="header">
          Get started
        </Text>
        <Text variant="label-md" className="text-on-surface-variant">
          {done} of {steps.length} done
        </Text>
      </View>
      <View accessible={false} className="mb-1 mt-2 flex-row gap-1.5">
        {steps.map((s) => (
          <View key={s.id} className={`h-1.5 flex-1 rounded-full ${s.done ? "bg-primary" : "bg-surface-container-high"}`} />
        ))}
      </View>
      {steps.map((s) => (
        <Pressable key={s.id} accessibilityRole="button" disabled={s.done} onPress={() => router.push(s.path as never)} className="min-h-[56px] flex-row items-center gap-3 py-2">
          <Icon name={s.done ? "check_circle" : "radio_button_unchecked"} tone={s.done ? "success" : "outline"} label={s.done ? "Done" : "To do"} />
          <View className="flex-1">
            <Text variant="title-md" className={s.done ? "text-on-surface-variant" : undefined}>
              {s.title}
            </Text>
            {s.done ? null : (
              <Text variant="body-sm" className="text-on-surface-variant">
                {s.text}
              </Text>
            )}
          </View>
          {s.done ? null : <Icon name="chevron_right" size={20} />}
        </Pressable>
      ))}
      <Pressable accessibilityRole="button" onPress={hide} className="min-h-[44px] justify-center self-start">
        <Text variant="label-lg" className="text-primary">
          Hide this
        </Text>
      </Pressable>
    </Card>
  );
}
