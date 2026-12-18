import { View } from "react-native";
import { formatDay, formatINR, maskLast4 } from "../lib/format";
import { Icon } from "./Icon";
import { Tappable } from "./Rows";
import { Money, Text } from "./Text";

const TONE: Record<string, string> = { cash: "bg-primary", investments: "bg-tertiary", other: "bg-secondary" };

/** What you own, split into bank and cash, investments and other assets, as one bar with a legend. */
export function MixBar({ mix }: { mix: { key: string; label: string; paise: number; pct: number }[] }) {
  if (mix.length === 0) return null;
  return (
    <View className="mt-4">
      <View
        accessibilityRole="image"
        accessibilityLabel={mix.map((m) => `${m.label} ${m.pct} percent`).join(", ")}
        className="h-3 flex-row overflow-hidden rounded-full bg-surface-container"
      >
        {mix.map((m) => (
          <View key={m.key} style={{ flex: m.pct }} className={TONE[m.key] ?? "bg-outline"} />
        ))}
      </View>
      <View className="mt-3 gap-2">
        {mix.map((m) => (
          <View key={m.key} className="flex-row items-center gap-2">
            <View className={`h-2.5 w-2.5 rounded-full ${TONE[m.key] ?? "bg-outline"}`} />
            <Text variant="body-sm" className="flex-1 text-on-primary-container">
              {m.label} {m.pct}%
            </Text>
            <Money text={formatINR(m.paise, { compact: true })} variant="body-sm" className="text-on-primary-container" />
          </View>
        ))}
      </View>
    </View>
  );
}

/** One bank or wallet account with its latest balance and the day that balance was given. */
export function AccountBalanceRow({
  name,
  last4,
  balancePaise,
  balanceDay,
  needsReview,
  cash = false,
  onPress,
}: {
  name: string;
  last4: string | null;
  balancePaise: number | null;
  balanceDay: string | null;
  needsReview: boolean;
  /** The Cash wallet: a figure of cash in hand, or not tracked yet. */
  cash?: boolean;
  onPress?: () => void;
}) {
  const sub = [last4 ? maskLast4(last4) : null, balanceDay ? `as of ${formatDay(balanceDay)}` : null, needsReview ? "check this account" : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <Tappable onPress={onPress} className="min-h-[60px] flex-row items-center gap-3 py-2">
      <View className="h-10 w-10 items-center justify-center rounded-full bg-primary-container">
        <Icon name="account_balance" size={20} />
      </View>
      <View className="flex-1">
        <Text variant="title-md" numberOfLines={1}>
          {name}
        </Text>
        <Text variant="body-sm" className="text-on-surface-variant" numberOfLines={1}>
          {cash ? "Cash in hand. Tap to add a cash spend" : sub || "Bank account"}
        </Text>
      </View>
      {balancePaise === null ? (
        <Text variant="body-sm" className="text-on-surface-variant">
          {cash ? "Not tracked" : "No balance yet"}
        </Text>
      ) : (
        <Money text={formatINR(balancePaise, { compact: true })} />
      )}
    </Tappable>
  );
}
