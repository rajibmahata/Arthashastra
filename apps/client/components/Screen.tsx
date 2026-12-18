import type { ReactNode } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon } from "./Icon";
import { KeyboardScroll } from "./KeyboardScroll";
import { Text } from "./Text";

/** Page frame: safe area, 16 px margins, content no wider than 480 px so the laptop view stays readable. */
export function Screen({ title, subtitle, step, children, footer, brand }: { title: string; subtitle?: string; step?: string; children: ReactNode; footer?: ReactNode; brand?: boolean }) {
  const insets = useSafeAreaInsets();
  return (
    <View className="flex-1 bg-background" style={{ paddingTop: insets.top, paddingBottom: insets.bottom }}>
      <KeyboardScroll contentContainerClassName="items-center px-4 py-6" keyboardShouldPersistTaps="handled">
        <View className="w-full max-w-[480px] gap-5">
          <View className="gap-1">
            {brand ? (
              <View className="mb-3 flex-row items-center gap-3">
                <View className="h-10 w-10 items-center justify-center rounded-md bg-primary-container">
                  <Icon name="account_balance_wallet" tone="on-primary-container" />
                </View>
                <Text variant="title-lg">Arthashastra</Text>
              </View>
            ) : (
              <Text variant="headline-md" className="text-primary">
                Arthashastra
              </Text>
            )}
            {step ? (
              <Text variant="label-md" className="text-on-surface-variant">
                {step}
              </Text>
            ) : null}
            <Text variant="headline-lg" accessibilityRole="header">
              {title}
            </Text>
            {subtitle ? (
              <Text variant="body-md" className="text-on-surface-variant">
                {subtitle}
              </Text>
            ) : null}
          </View>
          {children}
        </View>
      </KeyboardScroll>
      {footer ? <View className="items-center px-4 pb-4"><View className="w-full max-w-[480px]">{footer}</View></View> : null}
    </View>
  );
}

export function FormError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <View accessibilityRole="alert" accessibilityLiveRegion="polite">
      <Text variant="body-md" className="text-error">
        {message}
      </Text>
    </View>
  );
}

export function PrivacyNote({ text }: { text: string }) {
  return (
    <Text variant="body-sm" className="text-on-surface-variant">
      {text}
    </Text>
  );
}
