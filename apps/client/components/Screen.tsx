import type { ReactNode } from "react";
import { View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Icon, type IconName } from "./Icon";
import { KeyboardScroll } from "./KeyboardScroll";
import { LegalLinks } from "./LegalLinks";
import { Text } from "./Text";

const TRUST = [
  { icon: "phone_locked", text: "Your password never leaves this device" },
  { icon: "shield_lock", text: "The server only holds locked data it cannot open" },
  { icon: "verified_user", text: "A code from your authenticator keeps others out" },
] as const;

/** "Step 2 of 3" becomes segments of a progress bar. */
function stepSegments(step?: string): { on: number; total: number } | null {
  const m = step ? /step (\d+) of (\d+)/i.exec(step) : null;
  return m ? { on: Number(m[1]), total: Number(m[2]) } : null;
}

function StepBar({ step, light }: { step?: string; light?: boolean }) {
  const seg = stepSegments(step);
  if (!seg) return null;
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={step} accessibilityValue={{ min: 0, max: seg.total, now: seg.on }} className="flex-row gap-1.5">
      {Array.from({ length: seg.total }, (_, i) => (
        <View key={i} className={`h-1.5 flex-1 rounded-full ${i < seg.on ? (light ? "bg-inverse-primary" : "bg-primary") : light ? "bg-on-primary-container/20" : "bg-surface-container-high"}`} />
      ))}
    </View>
  );
}

function Brand({ light }: { light?: boolean }) {
  return (
    <View className="flex-row items-center gap-3">
      <View className={`h-10 w-10 items-center justify-center rounded-md ${light ? "bg-on-primary-container/15" : "bg-primary-container"}`}>
        <Icon name="account_balance_wallet" tone="on-primary-container" />
      </View>
      <Text variant="title-lg" className={light ? "text-on-primary-container" : "text-primary"}>
        Arthashastra
      </Text>
    </View>
  );
}

/**
 * Page frame of every sign in, sign up and recovery page. On a laptop it is a teal trust panel beside the form; on a phone
 * a teal header above a rounded sheet. The form column is never wider than 420 px.
 */
export function Screen({ title, subtitle, step, children, footer, sideTitle, sideText }: { title: string; subtitle?: string; step?: string; children: ReactNode; footer?: ReactNode; brand?: boolean; sideTitle?: string; sideText?: string }) {
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const wide = width >= 900;
  const form = (
    <View className="w-full max-w-[420px] gap-5">
      {wide ? <StepBar step={step} /> : null}
      <View className="gap-1">
        {wide ? (
          <>
            {step ? (
              <Text variant="label-md" className="uppercase text-primary">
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
          </>
        ) : null}
      </View>
      {children}
      {footer ? <View className="pt-2">{footer}</View> : null}
      <LegalLinks center />
    </View>
  );
  if (wide) {
    return (
      <View className="flex-1 flex-row bg-background">
        <View className="w-[46%] justify-between gap-10 overflow-hidden bg-primary-container p-12" style={{ paddingTop: insets.top + 40 }}>
          <Brand light />
          <View className="gap-4">
            <Text variant="display-lg" className="text-on-primary-container">
              {sideTitle ?? title}
            </Text>
            <Text variant="body-lg" className="max-w-[420px] text-on-primary-container">
              {sideText ?? "Your money, read on your own device."}
            </Text>
            <View className="gap-3 pt-3">
              {TRUST.map((t) => (
                <View key={t.text} className="flex-row items-center gap-3">
                  <View className="h-8 w-8 items-center justify-center rounded-md bg-on-primary-container/15">
                    <Icon name={t.icon} size={18} tone="on-primary-container" />
                  </View>
                  <Text variant="body-md" className="flex-1 text-on-primary-container">
                    {t.text}
                  </Text>
                </View>
              ))}
            </View>
          </View>
          <View className="flex-row items-center gap-2">
            <Icon name="lock" size={16} tone="on-primary-container" />
            <Text variant="body-sm" className="text-on-primary-container">
              Encrypted on this device. Your password never leaves it
            </Text>
          </View>
        </View>
        <KeyboardScroll contentContainerClassName="flex-grow items-center justify-center px-8 py-10" keyboardShouldPersistTaps="handled" style={{ flex: 1 }}>
          {form}
        </KeyboardScroll>
      </View>
    );
  }
  return (
    <View className="flex-1 bg-primary-container" style={{ paddingTop: insets.top }}>
      <KeyboardScroll contentContainerClassName="flex-grow" keyboardShouldPersistTaps="handled">
        <View className="gap-3 px-5 pb-8 pt-5">
          <Brand light />
          <StepBar step={step} light />
          {step ? (
            <Text variant="label-md" className="pt-1 uppercase text-on-primary-container">
              {step}
            </Text>
          ) : null}
          <Text variant="headline-lg" accessibilityRole="header" className="pt-2 text-on-primary-container">
            {title}
          </Text>
          {subtitle ? (
            <Text variant="body-md" className="text-on-primary-container">
              {subtitle}
            </Text>
          ) : null}
        </View>
        <View className="flex-1 items-center rounded-t-xl bg-background px-5 pt-6" style={{ paddingBottom: insets.bottom + 24 }}>
          {form}
        </View>
      </KeyboardScroll>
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

/** A quiet box with a lock or check icon: the reassurance under a form. */
export function PrivacyNote({ text, icon = "verified_user" }: { text: string; icon?: IconName }) {
  return (
    <View className="flex-row items-start gap-3 rounded-lg bg-surface-container-low p-3">
      <Icon name={icon} size={20} tone="success" />
      <Text variant="body-sm" className="flex-1 text-on-surface-variant">
        {text}
      </Text>
    </View>
  );
}
