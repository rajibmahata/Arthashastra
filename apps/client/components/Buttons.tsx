import { Pressable } from "react-native";
import { Icon, type IconName } from "./Icon";
import { Spinner } from "./Loader";
import { Text } from "./Text";

interface ButtonProps {
  label: string;
  onPress?: () => void;
  icon?: IconName;
  loading?: boolean;
  /** Said instead of the label while it works, such as "Signing in". */
  busyLabel?: string;
  disabled?: boolean;
  /** Taller, for the main button of a sign in or sign up page. */
  large?: boolean;
}

/** Minimum touch target 44 x 44; pill shape; presses respond in 100 ms. */
export function PrimaryButton({ label, onPress, icon, loading, busyLabel, disabled, large }: ButtonProps) {
  const off = disabled || loading;
  const said = loading && busyLabel ? busyLabel : label;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={said}
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      disabled={off}
      onPress={onPress}
      className={`${large ? "min-h-[54px]" : "min-h-[48px]"} flex-row items-center justify-center gap-2 rounded-full bg-primary px-6 active:opacity-90 ${off && !loading ? "opacity-50" : ""}`}
    >
      {loading ? <Spinner tone="on-primary" /> : icon ? <Icon name={icon} size={20} tone="on-primary" /> : null}
      <Text variant="label-lg" className="text-on-primary">
        {said}
      </Text>
    </Pressable>
  );
}

export function SecondaryButton({ label, onPress, icon, loading, busyLabel, disabled, large }: ButtonProps) {
  const off = disabled || loading;
  const said = loading && busyLabel ? busyLabel : label;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={said}
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      disabled={off}
      onPress={onPress}
      className={`${large ? "min-h-[54px]" : "min-h-[48px]"} flex-row items-center justify-center gap-2 rounded-full bg-surface-container-high px-6 active:opacity-90 ${off && !loading ? "opacity-50" : ""}`}
    >
      {loading ? <Spinner tone="primary" /> : icon ? <Icon name={icon} size={20} tone="primary" /> : null}
      <Text variant="label-lg" className="text-primary">
        {said}
      </Text>
    </Pressable>
  );
}

/** Icon-only: the label is required, it is what a screen reader says. */
export function IconButton({ icon, label, onPress, badge }: { icon: IconName; label: string; onPress?: () => void; badge?: number }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={badge ? `${label}, ${badge > 9 ? "9+" : badge} new` : label}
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
