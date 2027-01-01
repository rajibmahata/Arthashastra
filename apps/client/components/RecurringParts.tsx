import { useState, type ReactNode } from "react";
import { View } from "react-native";
import { sideOf, type Purpose } from "@arthashastra/core/src/agents/purposes";
import type { RegularShop } from "@arthashastra/core/src/agents/regular-shops";
import type { PurposeGroup, RecurringEntry, RecurringSection } from "@arthashastra/core/src/views/index";
import { COLORS } from "../design/tokens";
import { useAction } from "../lib/account";
import { formatINR, percent } from "../lib/format";
import { amountWords, entryWords, kindLook, purposeIcon, shopWords, SIDE, sideLook } from "../lib/recurring";
import { SecondaryButton } from "./Buttons";
import type { IconName } from "./Icon";
import { FilterChips } from "./Inputs";
import { FormError } from "./Screen";
import { Tappable } from "./Rows";
import { Hero, IconTile, type TileTone } from "./ScreenParts";
import { HeroStat } from "./HomeParts";
import { Card } from "./Surfaces";
import { Money, Text } from "./Text";

type SideId = keyof typeof SIDE;
/** Class names stand here because Tailwind only looks in app and components. */
const PAINT: Record<SideId, { box: string; on: string }> = {
  expense: { box: "bg-tertiary-container", on: "text-on-tertiary-container" },
  investment: { box: "bg-success-container", on: "text-on-success-container" },
};

/** What leaves every month, and how much of it is spent or invested. */
export function RecurringHero({ expensesPaise, investmentsPaise }: { expensesPaise: number; investmentsPaise: number }) {
  const total = expensesPaise + investmentsPaise;
  const spent = percent(expensesPaise, total);
  return (
    <Hero label="Goes out every month" value={formatINR(total, { compact: true })}>
      {total > 0 ? (
        <View accessible accessibilityRole="image" accessibilityLabel={`${spent} percent expenses, ${100 - spent} percent investments`} className="h-3 flex-row gap-1 overflow-hidden rounded-full">
          {expensesPaise > 0 ? <View style={{ flex: expensesPaise, backgroundColor: COLORS.dark["tertiary"] }} /> : null}
          {investmentsPaise > 0 ? <View style={{ flex: investmentsPaise, backgroundColor: COLORS.dark["success"] }} /> : null}
        </View>
      ) : null}
      <View className="flex-row gap-2">
        <HeroStat label="Expenses" paise={expensesPaise} />
        <HeroStat label="Investments" paise={investmentsPaise} />
      </View>
    </Hero>
  );
}

function Row({ icon, tone, name, sub, late = false, amount, about = false, label, onPress }: { icon: IconName; tone: TileTone; name: string; sub: string; late?: boolean; amount: number; about?: boolean; label: string; onPress: () => void }) {
  return (
    <Tappable onPress={onPress} label={label} className="min-h-[60px] flex-row items-center gap-3 py-2">
      <IconTile icon={icon} tone={tone} />
      <View className="flex-1">
        <Text variant="title-md" numberOfLines={1}>
          {name}
        </Text>
        <Text variant="body-sm" className={late ? "text-error" : "text-on-surface-variant"}>
          {sub}
        </Text>
      </View>
      {amount > 0 ? (
        <View className="items-end">
          <Money text={formatINR(amount)} />
          {about ? (
            <Text variant="label-sm" className="text-on-surface-variant">
              about
            </Text>
          ) : null}
        </View>
      ) : (
        <Text variant="body-sm" className="text-on-surface-variant">
          {amountWords(0)}
        </Text>
      )}
    </Tappable>
  );
}

/** A payment with a due date. */
export function EntryRow({ e, onPress }: { e: RecurringEntry; onPress: () => void }) {
  const late = !e.stopped && e.daysUntil !== null && e.daysUntil < 0;
  const words = e.stopped ? "Stopped" : entryWords(e);
  const look = e.purpose ? { icon: purposeIcon(e.purpose), tone: sideLook(e.purpose).tile } : { icon: kindLook(e.kind).icon, tone: "neutral" as const };
  return <Row icon={look.icon} tone={late ? "alert" : e.stopped ? "neutral" : look.tone} name={e.name} sub={words} late={late} amount={e.amountPaise} label={`${e.name}, ${amountWords(e.amountPaise)}, ${words}`} onPress={onPress} />;
}

/** A shop you go to every month: a usual total, no due date. */
export function ShopRow({ s, onPress }: { s: RegularShop; onPress: () => void }) {
  const words = s.stopped ? "Stopped" : shopWords(s);
  return <Row icon={purposeIcon(s.purpose)} tone={s.stopped ? "neutral" : SIDE[s.side].tile} name={s.name} sub={words} amount={s.monthlyPaise} about label={`${s.name}, about ${formatINR(s.monthlyPaise)} a month, ${words}`} onPress={onPress} />;
}

function Group({ g, on, onOpen }: { g: PurposeGroup; on: string; onOpen: (id: string) => void }) {
  return (
    <View className="gap-2">
      <View className="flex-row justify-between px-1">
        <Text variant="label-lg" className={on} accessibilityRole="header">
          {g.name}
        </Text>
        <Text variant="label-lg" tabular className={on}>
          {formatINR(g.monthlyPaise)}
        </Text>
      </View>
      <View className="rounded-lg bg-surface-container-lowest px-4 py-1">
        {g.entries.map((e) => (
          <EntryRow key={e.id} e={e} onPress={() => onOpen(e.id)} />
        ))}
        {g.shops.map((s) => (
          <ShopRow key={s.id} s={s} onPress={() => onOpen(s.id)} />
        ))}
      </View>
    </View>
  );
}

/** Everything on one side, in its own colour, grouped by what it is for. */
export function SideSection({ side, section, empty, note, onOpen }: { side: SideId; section: RecurringSection; empty: string; note?: string; onOpen: (id: string) => void }) {
  const look = { ...SIDE[side], ...PAINT[side] };
  return (
    <View className={`gap-3 rounded-xl p-3 ${look.box}`}>
      <View className="flex-row items-center gap-3 px-1 pt-1">
        <View className="flex-1">
          <Text variant="title-lg" accessibilityRole="header" className={look.on}>
            {look.title}
          </Text>
          <Text variant="body-sm" className={look.on}>
            {look.note}
          </Text>
        </View>
        <View className="items-end">
          <Money text={formatINR(section.monthlyPaise)} variant="title-lg" className={look.on} />
          <Text variant="body-sm" className={look.on}>
            a month
          </Text>
        </View>
      </View>
      {section.groups.length === 0 ? (
        <Text variant="body-md" className={`px-1 pb-1 ${look.on}`}>
          {empty}
        </Text>
      ) : null}
      {section.groups.map((g) => (
        <Group key={g.id} g={g} on={look.on} onOpen={onOpen} />
      ))}
      {note ? (
        <Text variant="body-sm" className={`px-1 pb-1 ${look.on}`}>
          {note}
        </Text>
      ) : null}
    </View>
  );
}

/** A repeating payment the app could not label: one tap says which section it belongs to. */
export function UnsortedCard({ e, onChoose, onOpen }: { e: RecurringEntry; onChoose: (side: SideId) => Promise<void>; onOpen: () => void }) {
  const { busy, error, run } = useAction();
  const choose = (side: SideId) => () => void run(() => onChoose(side));
  return (
    <Card>
      <EntryRow e={e} onPress={onOpen} />
      <Text variant="body-sm" className="pb-3 text-on-surface-variant">
        The app does not know what this is for. It is not in either total until you choose.
      </Text>
      <View className="flex-row gap-2">
        <View className="flex-1">
          <SecondaryButton label="Expense" icon={SIDE.expense.icon} disabled={busy} onPress={choose("expense")} />
        </View>
        <View className="flex-1">
          <SecondaryButton label="Investment" icon={SIDE.investment.icon} disabled={busy} onPress={choose("investment")} />
        </View>
      </View>
      <FormError message={error} />
    </Card>
  );
}

/** The top of one item, in the colour of its side. */
export function PurposeHero({ purpose, name, value, sub, children }: { purpose: Purpose; name: string; value: string; sub: string; children?: ReactNode }) {
  const look = { ...sideLook(purpose), ...PAINT[sideOf(purpose)] };
  return (
    <View className={`gap-3 rounded-xl p-5 ${look.box}`}>
      <View className="flex-row items-start justify-between gap-3">
        <View className="flex-1">
          <Text variant="label-md" className={look.on}>
            {look.one} · {name}
          </Text>
          <Money text={value} variant="display-lg-mobile" className={look.on} />
          <Text variant="body-md" className={look.on}>
            {sub}
          </Text>
        </View>
        <View className="rounded-lg bg-surface-container-lowest p-2">
          <IconTile icon={purposeIcon(purpose)} tone={look.tile} />
        </View>
      </View>
      {children}
    </View>
  );
}

/** What it is for, in two lists: spent, or invested. */
export function PurposePicker({ expenses, investments, selected, onSelect }: { expenses: readonly { id: Purpose; label: string }[]; investments: readonly { id: Purpose; label: string }[]; selected: Purpose | null; onSelect: (p: Purpose) => void }) {
  return (
    <View className="gap-3">
      {([["expense", expenses], ["investment", investments]] as const).map(([side, options]) => (
        <View key={side} className={`gap-2 rounded-lg p-3 ${PAINT[side].box}`}>
          <Text variant="label-md" className={PAINT[side].on}>
            {SIDE[side].one}
          </Text>
          <FilterChips options={options} selected={selected ?? ""} onSelect={onSelect} />
        </View>
      ))}
    </View>
  );
}

/** The picker on an item: closed it is one line, a choice is saved at once. */
export function ChangePurpose({ expenses, investments, selected, onSave }: { expenses: readonly { id: Purpose; label: string }[]; investments: readonly { id: Purpose; label: string }[]; selected: Purpose | null; onSave: (p: Purpose) => Promise<void> }) {
  const [picked, setPicked] = useState<Purpose | null>(null);
  const { busy, error, run } = useAction();
  const choose = (p: Purpose): void => {
    if (busy || p === selected) return;
    setPicked(p);
    void run(() => onSave(p)).then(() => setPicked(null));
  };
  return (
    <View className="gap-2">
      <Text variant="title-lg" accessibilityRole="header">
        What is it for?
      </Text>
      <PurposePicker expenses={expenses} investments={investments} selected={picked ?? selected} onSelect={choose} />
      <Text variant="body-sm" className="text-on-surface-variant">
        {busy ? "Saving" : "Your choice is remembered. The payments behind it change in Activity too."}
      </Text>
      <FormError message={error} />
    </View>
  );
}
