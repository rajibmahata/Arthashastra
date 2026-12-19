import { ActivityIndicator, Pressable } from "react-native";
import { Icon, type IconName } from "./Icon";
import { Text } from "./Text";

interface ButtonProps {
  label: string;
  onPress?: () => void;
  icon?: IconName;
  loading?: boolean;
  disabled?: boolean;
  /** Taller, for the main button of a sign in or sign up page. */
  large?: boolean;
}

/** Minimum touch target 44 x 44; pill shape; presses respond in 100 ms. */
export function PrimaryButton({ label, onPress, icon, loading, disabled, large }: ButtonProps) {
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      disabled={off}
      onPress={onPress}
      className={`${large ? "min-h-[54px]" : "min-h-[48px]"} flex-row items-center justify-center gap-2 rounded-full bg-primary px-6 active:opacity-90 ${off ? "opacity-50" : ""}`}
    >
      {loading ? <ActivityIndicator color="#FFFFFF" /> : icon ? <Icon name={icon} size={20} tone="on-primary" /> : null}
      <Text variant="label-lg" className="text-on-primary">
        {label}
      </Text>
    </Pressable>
  );
}

export function SecondaryButton({ label, onPress, icon, loading, disabled, large }: ButtonProps) {
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      disabled={off}
      onPress={onPress}
      className={`${large ? "min-h-[54px]" : "min-h-[48px]"} flex-row items-center justify-center gap-2 rounded-full bg-surface-container-high px-6 active:opacity-90 ${off ? "opacity-50" : ""}`}
    >
      {icon ? <Icon name={icon} size={20} tone="primary" /> : null}
      <Text variant="label-lg" className="text-primary">
        {label}
      </Text>
    </Pressable>
  );
}

/** Icon-only: the label is required, it is what a screen reader says. */
export function IconButton({ icon, label, onPress, badge }: { icon: IconName; label: string; onPress?: () => void; badge?: number }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={badge ? `${label}, ${badge} new` : label}
      onPress={onPress}
      className="h-11 w-11 items-center justify-center rounded-full active:bg-surface-container-high"
    >
      <Icon name={icon} />
      {badge ? (
        <Text variant="label-sm" className="absolute right-1 top-1 min-w-[16px] rounded-full bg-secondary px-1 text-center text-on-secondary">
          {badge > 9 ? "9+" : String(badge)}
        </Text>
      ) : null}
    </Pressable>
  );
}
