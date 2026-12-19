import { View } from "react-native";
import { MIN_PASSWORD } from "@arthashastra/core/src/auth/password";
import { Icon } from "./Icon";
import { Text } from "./Text";

/** Live strength bar and the same rules passwordProblem enforces, so nothing is a surprise on Continue. */
export function PasswordChecklist({ password, email }: { password: string; email?: string }) {
  const long = password.length >= MIN_PASSWORD;
  const notEmail = !!password && password.toLowerCase() !== (email ?? "").toLowerCase();
  const varied = !!password && !/^(.)\1+$/.test(password);
  const rules = [
    { ok: long, text: `At least ${MIN_PASSWORD} characters` },
    { ok: notEmail, text: "Not the same as your email" },
    { ok: varied, text: "More than one repeated character" },
  ];
  const score = rules.filter((r) => r.ok).length + (password.length >= 14 ? 1 : 0);
  const label = !password ? "" : score <= 1 ? "Weak" : score === 2 ? "Fair" : score === 3 ? "Good" : "Strong";
  return (
    <View className="gap-2" accessibilityLabel={label ? `Password strength: ${label}` : "Password rules"}>
      <View className="flex-row items-center gap-1.5">
        {[1, 2, 3, 4].map((i) => (
          <View key={i} className={`h-1.5 flex-1 rounded-full ${i <= score && password ? (score <= 1 ? "bg-error" : "bg-primary") : "bg-surface-container-high"}`} />
        ))}
        <Text variant="label-md" className="ml-2 w-12 text-on-surface-variant">
          {label}
        </Text>
      </View>
      {rules.map((r) => (
        <View key={r.text} className="flex-row items-center gap-2">
          <Icon name={r.ok ? "check_circle" : "radio_button_unchecked"} size={16} tone={r.ok ? "success" : "on-surface-variant"} />
          <Text variant="body-sm" className="text-on-surface-variant">
            {r.text}
          </Text>
        </View>
      ))}
    </View>
  );
}
