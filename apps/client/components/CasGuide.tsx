// How to get a CAS, on the page where it is uploaded (CR-100).
import { Linking, View } from "react-native";
import { CAS_GUIDE, CAS_WAYS, type CasWay } from "../lib/cas-guide";
import { PrimaryButton, SecondaryButton } from "./Buttons";
import { Icon } from "./Icon";
import { FilterChips } from "./Inputs";
import { GuideStep } from "./SetupParts";
import { Card } from "./Surfaces";
import { Text } from "./Text";

export function CasGuide({ way, onWay }: { way: CasWay | null; onWay: (way: CasWay) => void }) {
  const guide = way ? CAS_GUIDE[way] : null;
  return (
    <Card>
      <View className="gap-4">
        <View className="gap-1">
          <Text variant="title-lg" accessibilityRole="header">
            Do not have the file yet?
          </Text>
          <Text variant="body-md" className="text-on-surface-variant">
            It is free. Tell us what you have, and we show you where to get it.
          </Text>
        </View>
        <FilterChips options={CAS_WAYS.map((id) => ({ id, label: CAS_GUIDE[id].label }))} selected={way ?? ("" as CasWay)} onSelect={onWay} />
        {way !== "funds" ? (
          <Text variant="body-sm" className="text-on-surface-variant">
            CDSL or NSDL? Look at the demat number in your broker app. If it is all digits, it is CDSL. If it starts with IN, it is NSDL. Have both? One CAS covers both, and it comes from the one you opened first.
          </Text>
        ) : null}
        {guide ? (
          <>
            {guide.steps.map((s, i) => (
              <GuideStep key={s.title} n={i + 1} title={s.title} text={s.text} />
            ))}
            <PrimaryButton large label={guide.link.label} icon="open_in_new" onPress={() => void Linking.openURL(guide.link.url)} />
            <View className="flex-row items-start gap-3 rounded-lg bg-warning-container p-4">
              <Icon name="key" tone="on-warning-container" />
              <Text variant="body-md" className="flex-1 text-on-warning-container">
                {guide.password}
              </Text>
            </View>
            <View className="gap-2">
              <Text variant="body-sm" className="text-on-surface-variant">
                {guide.other.text}
              </Text>
              <SecondaryButton label={guide.other.label} icon="open_in_new" onPress={() => void Linking.openURL(guide.other.url)} />
            </View>
            <View className="flex-row items-start gap-2">
              <Icon name="shield_lock" size={20} tone="success" />
              <Text variant="body-sm" className="flex-1 text-on-surface-variant">
                These buttons open the official websites. Arthashastra never asks for a one time code. Check your email too: the newest CAS may already be there.
              </Text>
            </View>
          </>
        ) : null}
      </View>
    </Card>
  );
}
