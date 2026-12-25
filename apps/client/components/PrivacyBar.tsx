import { useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { useAuth } from "../lib/auth-context";
import { API_URL, DEMO } from "../lib/config";
import { useDevice } from "../lib/device";
import { PRIVACY_PATH } from "../lib/links";
import { privacyFacts, privacyLine, SECURITY_TITLE, securityTicks } from "../lib/privacy-words";
import { smsSupported } from "../lib/sms";
import { SecondaryButton } from "./Buttons";
import { Sheet } from "./Chrome";
import { Icon } from "./Icon";
import { Spinner } from "./Loader";
import { IconTile } from "./ScreenParts";
import { Text } from "./Text";

// The demo build makes the pictures of the phone app, so it speaks as the phone app does.
const phone = smsSupported || DEMO;

/** The first line of Home: where the records are and who can open them, also while they sync. Tap for the whole answer. */
export function PrivacyBar() {
  const { sync } = useDevice();
  const recovery = useAuth().session?.recoveryMode ?? "admin";
  const [open, setOpen] = useState(false);
  const line = privacyLine(sync, phone);
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityHint="Shows where your data is kept" onPress={() => setOpen(true)} className="min-h-[56px] flex-row items-center gap-3 rounded-lg bg-success-container px-4 py-2.5 active:opacity-90">
        {sync === "syncing" ? <Spinner size={24} tone="on-success-container" /> : <Icon name="verified_user" tone="on-success-container" />}
        <View className="flex-1">
          <Text variant="label-lg" className="text-on-success-container">
            {line.title}
          </Text>
          <Text variant="body-sm" className="text-on-success-container">
            {line.text}
          </Text>
        </View>
        <Icon name="chevron_right" size={20} tone="on-success-container" />
      </Pressable>
      <Sheet visible={open} title="Where is my data?" onClose={() => setOpen(false)}>
        {privacyFacts(phone, recovery).map((f) => (
          <View key={f.title} className="flex-row items-start gap-3">
            <IconTile icon={f.icon} tone="teal" />
            <View className="flex-1 gap-0.5">
              <Text variant="title-md">{f.title}</Text>
              <Text variant="body-md" className="text-on-surface-variant">
                {f.text}
              </Text>
            </View>
          </View>
        ))}
        <SecondaryButton label="Read the privacy policy" onPress={() => void Linking.openURL(`${API_URL}${PRIVACY_PATH}`)} />
      </Sheet>
    </>
  );
}

/** The same promise with ticks, at registration and before bank messages are read. */
export function SecurityTicks({ where }: { where: "signup" | "messages" }) {
  return (
    <View className="gap-2 rounded-lg bg-success-container p-4">
      <View className="flex-row items-center gap-2">
        <Icon name="verified_user" tone="on-success-container" />
        <Text variant="title-md" className="flex-1 text-on-success-container">
          {SECURITY_TITLE}
        </Text>
      </View>
      {securityTicks(where).map((t) => (
        <View key={t} className="flex-row items-start gap-2">
          <Icon name="check" size={18} tone="on-success-container" />
          <Text variant="body-md" className="flex-1 text-on-success-container">
            {t}
          </Text>
        </View>
      ))}
    </View>
  );
}
