import { ActivityIndicator, View } from "react-native";
import { useTheme } from "../design/theme";
import { useDevice } from "../lib/device";
import { Text } from "./Text";

/** A spinner with words. Used wherever something takes a moment, so the app never looks frozen. */
export function Loader({ label = "Loading", compact = false }: { label?: string; compact?: boolean }) {
  const theme = useTheme();
  return (
    <View accessibilityRole="progressbar" accessibilityLabel={label} accessibilityLiveRegion="polite" className={compact ? "flex-row items-center gap-2" : "flex-row items-center justify-center gap-3 py-6"}>
      <ActivityIndicator color={theme.color("primary")} />
      <Text variant="body-md" className="text-on-surface-variant">
        {label}
      </Text>
    </View>
  );
}

/** Shows what the app is doing in the background (reading messages, syncing) at the top of a screen. */
export function WorkBar() {
  const { working } = useDevice();
  if (!working) return null;
  return (
    <View className="rounded-xl bg-secondary-container px-4 py-2">
      <Loader compact label={`${working}...`} />
    </View>
  );
}
