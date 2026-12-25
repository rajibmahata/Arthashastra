import { useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { API_URL } from "../lib/config";
import { useDevice } from "../lib/device";
import { PRIVACY_PATH } from "../lib/links";
import { privacyFacts, privacyLine } from "../lib/privacy-words";
import { smsSupported } from "../lib/sms";
import { SecondaryButton } from "./Buttons";
import { Sheet } from "./Chrome";
import { Icon } from "./Icon";
import { Spinner } from "./Loader";
import { IconTile } from "./ScreenParts";
import { Text } from "./Text";

/** The first line of Home: where the records are and who can open them, also while they sync. Tap for the whole answer. */
export function PrivacyBar() {
  const { sync } = useDevice();
  const [open, setOpen] = useState(false);
  const line = privacyLine(sync, smsSupported);
  return (
    <>
      <Pressable accessibilityRole="button" accessibilityHint="Shows where your data is kept" onPress={() => setOpen(true)} className="min-h-[56px] flex-row items-center gap-3 rounded-lg bg-success-container px-4 py-2.5 active:opacity-90">
        {sync === "syncing" ? <Spinner size={24} tone="on-success-container" /> : <Icon name="lock" tone="on-success-container" />}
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
        {privacyFacts(smsSupported).map((f) => (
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
