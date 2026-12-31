import { View } from "react-native";
import { COLORS } from "../design/tokens";
import { formatDay, formatINR, maskLast4 } from "../lib/format";
import { IconTile } from "./ScreenParts";
import { Tappable } from "./Rows";
import { Money, Text } from "./Text";

// The bar sits on the teal hero, which is dark in both themes, so it uses the colours made for dark surfaces.
const TONE: Record<string, string> = { cash: COLORS.dark.primary, investments: COLORS.dark.success, other: COLORS.dark.secondary };
const toneOf = (key: string): string => TONE[key] ?? COLORS.dark.outline;

/** What you own, split into bank and cash, investments and other assets, as one bar with a legend. */
export function MixBar({ mix }: { mix: { key: string; label: string; paise: number; pct: number }[] }) {
  if (mix.length === 0) return null;
  return (
    <View className="mt-4">
      <View
        accessibilityRole="image"
        accessibilityLabel={mix.map((m) => `${m.label} ${m.pct} percent`).join(", ")}
        className="h-3 flex-row overflow-hidden rounded-full bg-on-primary-container/15"
      >
        {mix.map((m) => (
          <View key={m.key} style={{ flex: m.pct, backgroundColor: toneOf(m.key) }} />
        ))}
      </View>
      <View className="mt-3 gap-2">
        {mix.map((m) => (
          <View key={m.key} className="flex-row items-center gap-2">
            <View className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: toneOf(m.key) }} />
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
      <IconTile icon={cash ? "wallet" : "account_balance"} tone={cash ? "neutral" : "teal"} />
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

/** What is owed on one credit card. */
export function CardOwedRow({ name, last4, owedPaise, setDay, onPress }: { name: string; last4: string | null; owedPaise: number; setDay: string | null; onPress?: () => void }) {
  return (
    <Tappable onPress={onPress} className="min-h-[60px] flex-row items-center gap-3 py-2">
      <IconTile icon="credit_card" tone="alert" />
      <View className="flex-1">
        <Text variant="title-md" numberOfLines={1}>
          {name}
        </Text>
        <Text variant="body-sm" className="text-on-surface-variant" numberOfLines={1}>
          {[last4 ? maskLast4(last4) : null, setDay ? `set by you on ${formatDay(setDay)}` : "from your payments"].filter(Boolean).join(" · ")}
        </Text>
      </View>
      <Money text={formatINR(owedPaise, { compact: true })} />
    </Tappable>
  );
}
