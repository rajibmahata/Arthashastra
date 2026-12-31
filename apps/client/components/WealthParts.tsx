import { View } from "react-native";
import { formatDay, formatINR, maskLast4 } from "../lib/format";
import { IconTile } from "./ScreenParts";
import { TotalLine } from "./PaymentParts";
import { Tappable } from "./Rows";
import { Card } from "./Surfaces";
import { Money, Text } from "./Text";

export interface WorthBar {
  key: string;
  label: string;
  /** Below zero for money you owe. */
  paise: number;
}

/** What you own to the right of one line and what you owe to the left, on one scale (CR-082). The figure and its sign
 * stand beside every bar, so nothing depends on the colour. */
export function OwnOweChart({ bars, ownPaise, owePaise }: { bars: readonly WorthBar[]; ownPaise: number; owePaise: number }) {
  const right = Math.max(0, ...bars.map((b) => b.paise));
  const left = Math.max(0, ...bars.map((b) => 0 - b.paise));
  const scale = right + left;
  if (scale === 0) return null;
  const pct = (paise: number): `${number}%` => `${(Math.abs(paise) * 100) / scale}%`;
  return (
    <Card>
      <View className="gap-3">
        <View className="flex-row flex-wrap gap-x-5 gap-y-1">
          {[
            { key: "own", label: "You own", dot: "bg-primary", on: right > 0 },
            { key: "owe", label: "You owe", dot: "bg-error", on: left > 0 },
          ]
            .filter((l) => l.on)
            .map((l) => (
              <View key={l.key} className="flex-row items-center gap-2">
                <View className={`h-2.5 w-2.5 rounded-full ${l.dot}`} />
                <Text variant="label-md" className="text-on-surface-variant">
                  {l.label}
                </Text>
              </View>
            ))}
        </View>
        {bars.map((b) => (
          <View key={b.key} accessible accessibilityLabel={`${b.label}, ${formatINR(b.paise)}`} className="gap-1">
            <View className="flex-row items-baseline justify-between gap-3">
              <Text variant="body-md" className="flex-1">
                {b.label}
              </Text>
              <Money text={formatINR(b.paise, { compact: true })} variant="label-lg" />
            </View>
            <View className="h-3 flex-row">
              <View style={{ width: pct(left) }} className="items-end">
                {b.paise < 0 ? <View style={{ width: `${(Math.abs(b.paise) * 100) / left}%`, minWidth: 3, borderTopLeftRadius: 4, borderBottomLeftRadius: 4 }} className="h-3 bg-error" /> : null}
              </View>
              <View className="w-px self-stretch bg-outline" />
              <View className="flex-1">{b.paise > 0 ? <View style={{ width: `${(b.paise * 100) / right}%`, minWidth: 3, borderTopRightRadius: 4, borderBottomRightRadius: 4 }} className="h-3 bg-primary" /> : null}</View>
            </View>
          </View>
        ))}
        <View className="border-t border-outline-variant pt-1">
          <TotalLine label="Total you own" paise={ownPaise} />
          <TotalLine label="Total you owe" paise={0 - owePaise} />
          <TotalLine strong label="Net worth" paise={ownPaise - owePaise} />
        </View>
      </View>
    </Card>
  );
}

/** The last line of a section: what its rows add up to. */
export function SectionTotal({ label, paise }: { label: string; paise: number }) {
  return (
    <View className="mt-1 border-t border-outline-variant pt-2">
      <TotalLine strong label={label} paise={paise} />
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

/** One credit card or loan: money you owe, always with a minus (CR-082). */
export function OwedRow({ kind, name, sub, owedPaise, onPress }: { kind: "card" | "loan"; name: string; sub: string; owedPaise: number; onPress?: () => void }) {
  return (
    <Tappable onPress={onPress} className="min-h-[60px] flex-row items-center gap-3 py-2">
      <IconTile icon={kind === "card" ? "credit_card" : "real_estate_agent"} tone="alert" />
      <View className="flex-1">
        <Text variant="title-md" numberOfLines={1}>
          {name}
        </Text>
        <Text variant="body-sm" className="text-on-surface-variant" numberOfLines={1}>
          {sub}
        </Text>
      </View>
      <Money text={formatINR(0 - owedPaise, { compact: true })} className={owedPaise > 0 ? "text-error" : undefined} />
    </Tappable>
  );
}
