import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { dueWords, formatDay, formatINR, maskLast4 } from "../lib/format";
import { amountWords } from "../lib/recurring";
import { categoryLook } from "../lib/categoryIcon";
import { Icon, type IconName } from "./Icon";
import { Spinner } from "./Loader";
import { IconTile, StatusChip, type TileTone } from "./ScreenParts";
import { Money, Text } from "./Text";
import type { ListName } from "@arthashastra/core/src/views/flow";
import type { TypeStyleName } from "../design/tokens";
import { amountOf, KINDS } from "../lib/kind";
import type { Tone } from "./Surfaces";

const TONE_TEXT: Record<"good" | "warn" | "bad" | "neutral", string> = {
  good: "text-success",
  warn: "text-warning",
  bad: "text-error",
  neutral: "text-on-surface",
};

export interface TxnView {
  id: string;
  payee: string;
  categoryLabel: string;
  day: string;
  amountPaise: number;
  direction: "debit" | "credit";
  accountLast4?: string;
  icon?: IconName;
  needsReview?: boolean;
  /** What it is, which decides the sign. Without it the bank direction does. */
  list?: ListName;
  /** Under a day header, the time is said instead. */
  time?: string;
  /** Crossed out: kept in the log, counted nowhere. */
  duplicate?: boolean;
  notPayment?: boolean;
  /** Said in place of the category: the payment counts in another month. */
  elsewhere?: string;
}

/** The short form of the month a payment counts in: a small button, or only a mark when there is nothing to press. */
export interface MonthTag {
  text: string;
  /** Read by a screen reader. It starts with the short text, so what is said matches what is seen. */
  label: string;
  on: boolean;
  onPress?: () => void;
}

/** An amount with the sign of what it is. The icon is named, so a screen reader hears the kind too. */
export function SignedAmount({ list, paise, struck = false, muted = false, variant = "title-md" }: { list: ListName; paise: number; struck?: boolean; /** Not counted here. */ muted?: boolean; variant?: TypeStyleName }) {
  const k = KINDS[list];
  return (
    <View className="flex-row items-center gap-1">
      {k.icon ? <Icon name={k.icon} size={variant === "title-md" ? 16 : 26} tone={k.tone} label={k.name} /> : null}
      <Text variant={variant} tabular className={muted ? "text-on-surface-variant" : k.className} style={struck ? { textDecorationLine: "line-through" } : undefined}>
        {amountOf(list, paise)}
      </Text>
    </View>
  );
}

/** The square of a check box. The row around it is what can be pressed. */
export function TickBox({ on, busy = false }: { on: boolean; /** The tap is being saved. */ busy?: boolean }) {
  if (busy) return <View className="h-6 w-6 items-center justify-center"><Spinner size={22} /></View>;
  return <View style={{ borderRadius: 6 }} className={`h-6 w-6 items-center justify-center border-2 border-primary ${on ? "bg-primary" : ""}`}>{on ? <Icon name="check" size={18} tone="on-primary" /> : null}</View>;
}

/** A button only when it does something. Its name is its visible text, so it always matches what is on screen. */
export function Tappable({ onPress, className, children, label }: { onPress: (() => void) | undefined; className: string; children: ReactNode; /** Read as one line by a screen reader when it is not a button (a button reads its own text). */ label?: string }) {
  if (!onPress) return <View accessible={label !== undefined} accessibilityLabel={label} className={className}>{children}</View>;
  return (
    <Pressable accessibilityRole="button" onPress={onPress} className={className}>
      {children}
    </Pressable>
  );
}

export function TxnRow({ txn, onPress, quickChips, onChip, hideDay = false, tick, month }: { txn: TxnView; month?: MonthTag; /** A check box at the start of the row. */ tick?: { on: boolean; busy?: boolean; label: string; onToggle: () => void }; /** Under a day header the day is already said. */ hideDay?: boolean; onPress?: () => void; quickChips?: string[]; onChip?: (chip: string) => void }) {
  const credit = txn.direction === "credit";
  const look = categoryLook(txn.categoryLabel, credit);
  return (
    <View>
      <View className="flex-row items-center">
      {tick ? (
        <Pressable accessibilityRole="checkbox" accessibilityLabel={tick.label} aria-checked={tick.on} aria-busy={tick.busy} onPress={tick.onToggle} className="-ml-2 h-11 w-11 items-center justify-center">
          <TickBox on={tick.on} busy={tick.busy} />
        </Pressable>
      ) : null}
      <Tappable onPress={onPress} className={`min-h-[56px] flex-1 flex-row items-center gap-3 py-2 ${month ? "pb-9" : ""}`}>
        <IconTile icon={look.icon} tone={look.tone} />
        <View className="flex-1">
          <Text variant="title-md" numberOfLines={1}>
            {txn.payee}
          </Text>
          <Text variant="body-sm" className="text-on-surface-variant" numberOfLines={1}>
            {txn.duplicate ? "Duplicate, not counted" : txn.notPayment ? "Not a payment, not counted" : (txn.elsewhere ?? txn.categoryLabel)}
            {txn.elsewhere ? "" : hideDay ? (txn.time ? ` · ${txn.time}` : "") : ` · ${formatDay(txn.day)}`}
            {txn.accountLast4 && !txn.elsewhere ? ` · ${maskLast4(txn.accountLast4)}` : ""}
          </Text>
        </View>
        <View className="items-end">
          <SignedAmount list={txn.list ?? (credit ? "income" : "expenses")} paise={txn.amountPaise} struck={txn.duplicate || txn.notPayment} muted={txn.elsewhere !== undefined} />
          {txn.needsReview ? <StatusChip text="Review" tone="warn" /> : null}
        </View>
      </Tappable>
      {month ? (
        // Beside the row button, not inside it: a button in a button cannot be reached with a keyboard or screen reader.
        <Pressable accessibilityRole={month.onPress ? "button" : undefined} accessibilityLabel={month.label} disabled={!month.onPress} onPress={month.onPress} hitSlop={{ bottom: 8, left: 8, right: 8 }} className="absolute bottom-0 right-0 min-h-[36px] justify-center">
          <View className={`flex-row items-center gap-1 rounded-full border px-3 py-1 ${month.on ? "border-primary bg-primary" : month.onPress ? "border-primary" : "border-surface-container-high bg-surface-container-high"}`}>
            {month.on ? <Icon name="check" size={14} tone="on-primary" /> : null}
            <Text variant="label-md" className={month.on ? "text-on-primary" : month.onPress ? "text-primary" : "text-on-surface"}>
              {month.text}
            </Text>
          </View>
        </Pressable>
      ) : null}
      </View>
      {quickChips && quickChips.length > 0 ? (
        <View className="flex-row flex-wrap gap-2 pb-2 pl-[52px]">
          {quickChips.map((c) => (
            <Pressable key={c} accessibilityRole="button" accessibilityLabel={`Label as ${c}`} onPress={() => onChip?.(c)} className="min-h-[36px] justify-center rounded-full bg-surface-container-high px-3">
              <Text variant="label-md" className="text-primary">
                {c}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

export function DueRow({ name, sub, amountPaise, daysUntil, tone = "neutral", icon = "event_repeat", whenText, onPress }: { onPress?: () => void; name: string; sub?: string; amountPaise: number; daysUntil: number; whenText?: string; tone?: "good" | "warn" | "bad" | "neutral"; icon?: IconName }) {
  const when = whenText ?? dueWords(daysUntil);
  return (
    <Tappable onPress={onPress} label={`${name}, ${amountWords(amountPaise)}, ${when}`} className="min-h-[56px] flex-row items-center gap-3 py-2">
      <IconTile icon={icon} tone={daysUntil < 0 ? "alert" : "teal"} />
      <View className="flex-1">
        <Text variant="title-md" numberOfLines={1}>
          {name}
        </Text>
        <Text variant="body-sm" className={daysUntil < 0 ? "text-error" : "text-on-surface-variant"}>
          {sub ? `${sub} · ` : ""}
          {when}
        </Text>
      </View>
      {amountPaise > 0 ? <Money text={formatINR(amountPaise)} className={TONE_TEXT[tone]} /> : <Text variant="body-sm" className="text-on-surface-variant">{amountWords(0)}</Text>}
    </Tappable>
  );
}

export function CommitmentRow({ group, count, amountPaise, icon }: { group: string; count: number; amountPaise: number; icon: IconName }) {
  return (
    <View accessible accessibilityLabel={`${group}, ${count} items, ${formatINR(amountPaise)} a month`} className="min-h-[56px] flex-row items-center gap-3 py-2">
      <IconTile icon={icon} tone="teal" />
      <View className="flex-1">
        <Text variant="title-md">{group}</Text>
        <Text variant="body-sm" className="text-on-surface-variant">
          {count} {count === 1 ? "item" : "items"}
        </Text>
      </View>
      <Money text={formatINR(amountPaise)} />
    </View>
  );
}

export function HoldingRow({ name, source, asOf, valuePaise, onPress, icon = "savings", tone = "success" }: { name: string; source: string; asOf: string; valuePaise: number; onPress?: () => void; icon?: IconName; tone?: TileTone }) {
  return (
    <Tappable onPress={onPress} className="min-h-[56px] flex-row items-center gap-3 py-2">
      <IconTile icon={icon} tone={tone} />
      <View className="flex-1">
        <Text variant="title-md" numberOfLines={1}>
          {name}
        </Text>
        <Text variant="body-sm" className="text-on-surface-variant">
          {asOf ? `${source} · as of ${formatDay(asOf, true)}` : source}
        </Text>
      </View>
      <Money text={formatINR(valuePaise, { compact: true })} />
    </Tappable>
  );
}

export function SourceRow({ title, sub, badge, badgeTone = "info", actionLabel, onAction, icon, tone = "teal" }: { title: string; sub?: string; badge?: string; badgeTone?: Tone; actionLabel?: string; onAction?: () => void; icon?: IconName; tone?: TileTone }) {
  const badgeBg = badgeTone === "success" ? "bg-success-container text-on-success-container" : badgeTone === "warning" ? "bg-warning-container text-on-warning-container" : badgeTone === "alert" ? "bg-secondary-container text-on-secondary-container" : "bg-surface-container-high text-on-surface-variant";
  return (
    <View className="min-h-[56px] flex-row items-center gap-3 py-2">
      {icon ? <IconTile icon={icon} tone={tone} /> : null}
      <View className="flex-1">
        <View className="flex-row items-center gap-2">
          <Text variant="title-md">{title}</Text>
          {badge ? (
            <Text variant="label-sm" className={`rounded-full px-2 ${badgeBg}`}>
              {badge}
            </Text>
          ) : null}
        </View>
        {sub ? (
          <Text variant="body-sm" className="text-on-surface-variant">
            {sub}
          </Text>
        ) : null}
      </View>
      {actionLabel ? (
        <Pressable accessibilityRole="button" onPress={onAction} className="min-h-[44px] justify-center px-3">
          <Text variant="label-lg" className="text-primary">
            {actionLabel}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** A row that opens another page. */
export function NavRow({ icon, title, sub, onPress, badge, tone = "teal", danger }: { icon: IconName; title: string; sub?: string; onPress: () => void; badge?: string; tone?: TileTone; danger?: boolean }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} className="min-h-[56px] flex-row items-center gap-3 py-2">
      <IconTile icon={icon} tone={danger ? "alert" : tone} />
      <View className="flex-1">
        <Text variant="title-md" className={danger ? "text-error" : undefined}>
          {title}
        </Text>
        {sub ? (
          <Text variant="body-sm" className="text-on-surface-variant">
            {sub}
          </Text>
        ) : null}
      </View>
      {badge ? (
        <Text variant="label-sm" className="rounded-full bg-secondary-container px-2 text-on-secondary-container">
          {badge}
        </Text>
      ) : null}
      <Icon name="chevron_right" size={20} />
    </Pressable>
  );
}
