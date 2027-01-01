import { useState } from "react";
import { View } from "react-native";
import { newsWords, type AppNews as News } from "../lib/app-news";
import { appNews, closeNews, openUpdate } from "../lib/app-update";
import { askNotificationPermission, notificationPermission, type Permission } from "../lib/notifier";
import { useOnReturn } from "../lib/use-on-return";
import { PrimaryButton, SecondaryButton } from "./Buttons";
import { IconTile } from "./ScreenParts";
import { Card } from "./Surfaces";
import { Text } from "./Text";

/** On Home: a newer version can be installed, or what changed after an update. Nothing at other times. */
export function AppNews() {
  const [news, setNews] = useState<News | null>(null);
  const [permission, setPermission] = useState<Permission>("unsupported");
  useOnReturn(() => {
    void appNews().then(setNews, () => undefined);
    void notificationPermission().then(setPermission, () => undefined);
  });
  if (!news) return null;
  const { title, text } = newsWords(news);
  const close = (): void => {
    setNews(null);
    void closeNews(news).catch(() => undefined);
  };
  return (
    <Card>
      <View className="gap-4">
        <View className="flex-row gap-3">
          <IconTile icon={news.kind === "ready" ? "download" : "auto_awesome"} tone="teal" />
          <View className="flex-1 gap-1">
            <Text variant="title-lg" accessibilityRole="header">
              {title}
            </Text>
            <Text variant="body-md" className="text-on-surface-variant">
              {text}
            </Text>
          </View>
        </View>
        {news.kind === "ready" ? <PrimaryButton label="Update now" icon="download" onPress={() => void openUpdate(news).catch(() => undefined)} /> : null}
        {/* Without the permission the phone cannot tell about the next version. */}
        {permission === "default" ? <SecondaryButton label="Tell me about updates on this phone" icon="notifications" onPress={() => void askNotificationPermission().then(setPermission, () => undefined)} /> : null}
        <SecondaryButton label={news.kind === "ready" ? "Later" : "Got it"} onPress={close} />
      </View>
    </Card>
  );
}
