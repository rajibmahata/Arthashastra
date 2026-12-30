// Parts of the guided first setup (CR-064): numbered steps, the authenticator pictures and the code boxes.
import { useState, type ReactNode } from "react";
import { TextInput, View } from "react-native";
import { canOpenAuthenticator, copySensitive, openAuthenticator } from "../lib/phone";
import { inFours } from "../lib/setup-waiting";
import { PrimaryButton, SecondaryButton } from "./Buttons";
import { Icon, type IconName } from "./Icon";
import { Rupee } from "./IntroArt";
import { StatusChip } from "./ScreenParts";
import { Text } from "./Text";

/** One numbered instruction, with a small picture under it when that helps. */
export function GuideStep({ n, title, text, children }: { n: number; title: string; text?: string; children?: ReactNode }) {
  return (
    <View className="flex-row items-start gap-3">
      <View accessible={false} className="h-7 w-7 items-center justify-center rounded-full bg-primary-container">
        <Text variant="label-lg" className="text-on-primary-container">
          {n}
        </Text>
      </View>
      <View className="flex-1 gap-0.5 pt-0.5">
        <Text variant="title-md">{title}</Text>
        {text ? (
          <Text variant="body-md" className="text-on-surface-variant">
            {text}
          </Text>
        ) : null}
        {children ? <View className="mt-2">{children}</View> : null}
      </View>
    </View>
  );
}

export function TickLine({ text }: { text: string }) {
  return (
    <View className="flex-row items-start gap-2">
      <Icon name="check" size={18} tone="success" />
      <Text variant="body-md" className="flex-1">
        {text}
      </Text>
    </View>
  );
}

/** Copies something secret, and says that it did. */
export function CopyButton({ text, label, done = "Copied" }: { text: string; label: string; done?: string }) {
  const [said, setSaid] = useState<string | null>(null);
  return (
    <SecondaryButton
      label={said ?? label}
      icon={said === done ? "check" : "content_copy"}
      onPress={() => void copySensitive(text).then((ok) => setSaid(ok ? done : "Could not copy"))}
    />
  );
}

export function KeyBox({ secret }: { secret: string }) {
  return (
    <View className="flex-row flex-wrap items-center gap-3 rounded-lg bg-surface-container-low p-3">
      <View className="min-w-[160px] flex-1">
        <Text variant="label-md" className="text-on-surface-variant">
          Your key
        </Text>
        <Text variant="mono-sm" selectable accessibilityLabel="Authenticator key">
          {inFours(secret)}
        </Text>
      </View>
      <CopyButton text={secret} label="Copy" />
    </View>
  );
}

/** Shown in the picture below, and recognised when someone types it by mistake. */
export const SAMPLE_CODE = "123456";

/** A drawing of the row to look for in the authenticator app. Marked as a sample: people typed the code in it. */
export function CodePicture({ email }: { email: string }) {
  return (
    <View accessible accessibilityRole="image" accessibilityLabel="A sample picture, not your code. In your authenticator app, look for the row that says Arthashastra. The 6 digits there are your code" className="gap-2 rounded-lg border-2 border-dashed border-outline-variant p-3">
      <View className="flex-row flex-wrap items-center gap-2">
        <StatusChip tone="warn" text="Sample only" />
        <Text variant="label-md" className="text-on-surface-variant">
          Do not type this code
        </Text>
      </View>
      <View className="flex-row items-center gap-3 rounded-md bg-surface-container-high p-3">
        <View className="flex-1">
          <Text variant="body-sm" numberOfLines={1} className="text-on-surface-variant">
            Arthashastra: {email}
          </Text>
          <Text variant="headline-md" tabular className="text-on-surface-variant line-through">
            123 456
          </Text>
        </View>
        <Icon name="schedule" size={24} />
      </View>
      <Text variant="body-sm" className="text-on-surface-variant">
        Your own code is in your authenticator app, in a row that looks like this.
      </Text>
    </View>
  );
}

/** The next thing to do once a code app is there: the one button that matters, in a frame, at the top of the page. */
export function AddToAuthenticator({ installed, onAdd }: { installed: boolean; onAdd: () => void }) {
  return (
    <View className="gap-4 rounded-xl border-2 border-primary bg-surface-container-lowest p-4">
      <View className="flex-row flex-wrap gap-2">
        {installed ? <StatusChip tone="good" text="Code app found on this phone" /> : null}
        <StatusChip tone="primary" text="Next step" />
      </View>
      <View className="flex-row items-center gap-3">
        <View className="h-12 w-12 items-center justify-center rounded-md bg-primary-container">
          <Rupee size={26} />
        </View>
        <Icon name="arrow_forward" size={24} tone="primary" />
        <View className="h-12 w-12 items-center justify-center rounded-md bg-surface-container-high">
          <Icon name="shield_lock" size={26} tone="primary" />
        </View>
        <Text variant="title-md" className="flex-1">
          Now add Arthashastra to your authenticator
        </Text>
      </View>
      <PrimaryButton large label="Add Arthashastra now" icon="add" onPress={onAdd} />
    </View>
  );
}

/** What the plus menu of the authenticator app looks like, with the line to tap marked. */
export function KeyMenuPicture() {
  const rows: { icon: IconName; text: string; on: boolean }[] = [
    { icon: "qr_code", text: "Scan a QR code", on: false },
    { icon: "edit", text: "Enter a setup key", on: true },
  ];
  return (
    <View className="gap-1 rounded-md bg-surface-container-high p-2">
      {rows.map((r) => (
        <View key={r.text} className={`flex-row items-center gap-3 rounded-md border-2 px-3 py-2 ${r.on ? "border-primary bg-surface-container-lowest" : "border-transparent"}`}>
          <Icon name={r.icon} size={20} tone={r.on ? "primary" : "on-surface-variant"} />
          <Text variant={r.on ? "label-lg" : "body-md"} className={r.on ? "text-primary" : "text-on-surface-variant"}>
            {r.text}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** Six boxes over one real field, so paste, the number keyboard and screen readers work as in any field. */
export function CodeField({ label, value, onChangeText, onSubmit }: { label: string; value: string; onChangeText: (v: string) => void; onSubmit?: () => void }) {
  const [focused, setFocused] = useState(false);
  return (
    <View className="gap-1.5">
      <Text variant="label-md" className="text-on-surface-variant">
        {label}
      </Text>
      <View className="h-[60px]">
        <View pointerEvents="none" importantForAccessibility="no-hide-descendants" aria-hidden className="absolute inset-0 flex-row gap-2">
          {Array.from({ length: 6 }, (_, i) => (
            <View key={i} className={`flex-1 items-center justify-center rounded-md border-[1.5px] bg-surface-container-lowest ${focused && i === Math.min(value.length, 5) ? "border-primary" : "border-outline-variant"}`}>
              <Text variant="headline-md">{value[i] ?? ""}</Text>
            </View>
          ))}
        </View>
        <TextInput
          accessibilityLabel={label}
          value={value}
          onChangeText={(v) => onChangeText(v.replace(/\D/g, "").slice(0, 6))}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onSubmitEditing={onSubmit}
          keyboardType="number-pad"
          autoComplete="one-time-code"
          caretHidden
          className="absolute inset-0"
          style={{ opacity: 0.02, fontSize: 24, color: "transparent" }}
        />
      </View>
    </View>
  );
}

/** Opens the authenticator app where the phone allows it. */
export function OpenAuthenticator() {
  const [missing, setMissing] = useState(false);
  if (!canOpenAuthenticator) return null;
  return missing ? (
    <Text variant="body-md" className="text-center text-on-surface-variant">
      Open your authenticator app from the phone home screen, then come back here.
    </Text>
  ) : (
    <SecondaryButton large label="Open my authenticator" icon="open_in_new" onPress={() => setMissing(!openAuthenticator())} />
  );
}

export function CodeHelp() {
  return (
    <View className="gap-2 border-t border-outline-variant pt-4">
      <Text variant="title-md">Code not accepted?</Text>
      <TickLine text="Use the row that says Arthashastra, and the code it shows now." />
      <TickLine text="In the phone settings, open Date and time and turn on automatic time." />
      <TickLine text="Added it twice? Use the newer row and delete the older one." />
    </View>
  );
}
