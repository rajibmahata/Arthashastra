import { Linking, Pressable, View } from "react-native";
import { API_URL } from "../lib/config";
import { PUBLIC_PAGES, RAJIBLABS_URL } from "../lib/links";
import { Text } from "./Text";

/** The footer of public pages: privacy, terms, help and account deletion, one tap away. */
export function LegalLinks({ maker, center }: { maker?: boolean; center?: boolean }) {
  const links: [string, string][] = PUBLIC_PAGES.map(([label, path]) => [label, `${API_URL}${path}`]);
  if (maker) links.push(["rajiblabs.com", RAJIBLABS_URL]);
  return (
    <View className={`flex-row flex-wrap items-center gap-x-4 border-t border-outline-variant pt-1 ${center ? "justify-center" : ""}`}>
      {links.map(([label, url]) => (
        <Pressable key={label} accessibilityRole="link" onPress={() => void Linking.openURL(url)} className="min-h-[44px] justify-center">
          <Text variant="label-md" className="text-primary">
            {label}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
