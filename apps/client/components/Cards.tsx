import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { formatINR } from "../lib/format";
import { HeroStat } from "./HomeParts";
import { Icon } from "./Icon";
import { Hero } from "./ScreenParts";
import { Card } from "./Surfaces";
import { Text } from "./Text";

export function NetWorthCard({ netPaise, assetsPaise, loansPaise, children }: { netPaise: number; assetsPaise: number; loansPaise: number; children?: ReactNode }) {
  return (
    <Hero label="Net worth" value={formatINR(netPaise, { compact: true })} sub="What you own, minus what you owe">
      <View className="flex-row gap-2">
        <HeroStat label="You own" paise={assetsPaise} />
        <HeroStat label="You owe (loans)" paise={loansPaise} />
      </View>
      {children}
    </Hero>
  );
}

export function AgentCard({ insights, onReview }: { insights: string[]; onReview?: () => void }) {
  return (
    <Card tone="low">
      <View className="flex-row items-center gap-2">
        <Icon name="auto_awesome" size={20} tone="primary" />
        <Text variant="title-md">Your money agent</Text>
      </View>
      <View className="mt-2 gap-1">
        {insights.map((i) => (
          <Text key={i} variant="body-md" className="text-on-surface-variant">
            {i}
          </Text>
        ))}
      </View>
      {onReview ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Review actions" onPress={onReview} className="mt-3 min-h-[44px] self-start justify-center rounded-full bg-primary px-5">
          <Text variant="label-lg" className="text-on-primary">
            Review actions
          </Text>
        </Pressable>
      ) : null}
    </Card>
  );
}

export function RadarAlertCard({ alerts }: { alerts: { id: string; text: string }[] }) {
  return (
    <View className="gap-2 rounded-lg bg-secondary-container p-4">
      <Text variant="title-md" className="text-on-secondary-container">
        Radar
      </Text>
      {alerts.map((a) => (
        <Text key={a.id} variant="body-md" className="text-on-secondary-container">
          {a.text}
        </Text>
      ))}
    </View>
  );
}

export function BiometricCard({ label = "Unlock with biometrics", onPress }: { label?: string; onPress?: () => void }) {
  return (
    <Card tone="low" onPress={onPress} label={label}>
      <View className="flex-row items-center gap-3">
        <Icon name="fingerprint" size={32} tone="primary" />
        <View className="flex-1">
          <Text variant="title-md">{label}</Text>
          <Text variant="body-sm" className="text-on-surface-variant">
            Your fingerprint or face never leaves this device
          </Text>
        </View>
      </View>
    </Card>
  );
}

export function ChatBubble({ from, text }: { from: "user" | "agent"; text: string }) {
  const mine = from === "user";
  return (
    <View className={`max-w-[85%] rounded-lg px-4 py-3 ${mine ? "self-end bg-primary" : "self-start bg-surface-container-low"}`}>
      <Text variant="body-md" className={mine ? "text-on-primary" : "text-on-surface"}>
        {text}
      </Text>
    </View>
  );
}
