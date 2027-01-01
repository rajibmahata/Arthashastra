import { useState, type ReactNode } from "react";
import { Pressable, View } from "react-native";
import { sideOf, type Purpose } from "@arthashastra/core/src/agents/purposes";
import type { RegularShop } from "@arthashastra/core/src/agents/regular-shops";
import type { MonthBar, MonthLine, MonthSection, RecurringEntry, RecurringMonth } from "@arthashastra/core/src/views/index";
import { COLORS } from "../design/tokens";
import { useTheme } from "../design/theme";
import { useAction } from "../lib/account";
import { axisINR } from "../lib/chart";
import { formatINR, monthOnly, percent } from "../lib/format";
import { amountWords, entryWords, kindLook, lineWords, purposeIcon, shopWords, SIDE, sideLook, type StateTone } from "../lib/recurring";
import { SecondaryButton } from "./Buttons";
import { Icon, type IconName } from "./Icon";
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

const Dot = ({ token }: { token: "tertiary" | "success" }) => <View className="h-3 w-3 rounded-full" style={{ backgroundColor: COLORS.dark[token] }} />;

/** One month in one look: the total, how much of it is paid, and how it splits. */
export function MonthHero({ m, change }: { m: RecurringMonth; change: string | null }) {
  const paid = percent(m.paidPaise, m.totalPaise);
  const split = [["tertiary", "Expenses", m.expenses.totalPaise], ["success", "Investments", m.investments.totalPaise]] as const;
  return (
    <Hero label={m.current ? "Recurring this month" : `Recurring in ${monthOnly(m.month)}`} value={formatINR(m.totalPaise, { compact: true })} sub={change ?? undefined}>
      {m.current ? (
        <>
          {m.totalPaise > 0 ? (
            <View accessible accessibilityRole="image" accessibilityLabel={`${paid} percent paid`} className="h-3 flex-row overflow-hidden rounded-full bg-on-primary-container/20">
              <View style={{ flex: m.paidPaise }} className="rounded-full bg-on-primary-container" />
              <View style={{ flex: m.toComePaise }} />
            </View>
          ) : null}
          <View className="flex-row gap-2">
            <HeroStat label="Paid" paise={m.paidPaise} />
            <HeroStat label="Still to come" paise={m.toComePaise} />
          </View>
        </>
      ) : null}
      <View className="flex-row flex-wrap justify-between gap-x-4 gap-y-1">
        {split.map(([token, name, paise]) => (
          <View key={name} className="flex-row items-center gap-2">
            <Dot token={token} />
            <Text variant="body-md" tabular className="text-on-primary-container">
              {name} {formatINR(paise, { compact: true })}
            </Text>
          </View>
        ))}
      </View>
    </Hero>
  );
}

const STATE: Record<StateTone, string> = { late: "text-error", soon: "text-tertiary", paid: "text-success", plain: "text-on-surface-variant" };

/** One item in one line: what it is for, its last payment, and where it stands this month. */
function MonthRow({ l, side, current, before, onPress }: { l: MonthLine; side: SideId; current: boolean; before: string | null; onPress: () => void }) {
  const w = lineWords(l, current, before);
  return (
    <Tappable onPress={onPress} className="min-h-[56px] flex-row items-center gap-3 py-1.5">
      <IconTile icon={purposeIcon(l.purpose)} tone={SIDE[side].tile} />
      <View className="flex-1">
        <Text variant="title-md" numberOfLines={1}>
          {l.name}
        </Text>
        <Text variant="body-sm" className="text-on-surface-variant">
          {w.sub}
        </Text>
      </View>
      <View className="items-end">
        {w.paise > 0 || l.state === "shop" ? <Money text={formatINR(w.paise, { compact: true })} /> : <Text variant="body-sm" className="text-on-surface-variant">{amountWords(0)}</Text>}
        {w.state ? (
          <View className="flex-row items-center gap-1">
            {w.tone === "paid" ? <Icon name="check" size={14} tone="success" /> : null}
            <Text variant="label-sm" tabular className={STATE[w.tone]}>
              {w.state}
            </Text>
          </View>
        ) : null}
      </View>
    </Tappable>
  );
}

/** Everything on one side for a month, in its own colour: still to come, shops, then paid. */
export function MonthSide({ side, section, current, before, empty, onOpen }: { side: SideId; section: MonthSection; current: boolean; before: string | null; empty: string; onOpen: (id: string) => void }) {
  const of = (...states: MonthLine["state"][]): MonthLine[] => section.lines.filter((l) => states.includes(l.state));
  const add = (list: MonthLine[], what: "paidPaise" | "toComePaise" | "usualPaise"): string => formatINR(list.reduce((a, l) => a + (l[what] ?? 0), 0), { compact: true });
  const [open, shops, paid] = [of("late", "due"), of("shop"), of("paid")];
  const groups = [
    { title: "Still to come", value: add(open, "toComePaise"), lines: open },
    { title: "Shops so far", value: `${add(shops, "paidPaise")} of about ${add(shops, "usualPaise")}`, lines: shops },
    { title: "Paid", value: add(paid, "paidPaise"), lines: paid },
  ].filter((g) => g.lines.length > 0);
  return (
    <View className="overflow-hidden rounded-xl bg-surface-container-lowest">
      <View className={`flex-row items-center gap-3 px-4 py-3 ${PAINT[side].box}`}>
        <Icon name={SIDE[side].icon} tone={side === "expense" ? "on-tertiary-container" : "on-success-container"} />
        <Text variant="title-lg" accessibilityRole="header" className={`flex-1 ${PAINT[side].on}`}>
          {SIDE[side].title}
        </Text>
        <Money text={formatINR(section.totalPaise, { compact: true })} variant="title-lg" className={PAINT[side].on} />
      </View>
      <View className="px-4 py-2">
        {groups.length === 0 ? (
          <Text variant="body-md" className="py-2 text-on-surface-variant">
            {empty}
          </Text>
        ) : null}
        {groups.map((g) => (
          <View key={g.title} className="pb-1">
            {current ? (
              <View className="flex-row justify-between pt-2">
                <Text variant="label-md" className="text-on-surface-variant">
                  {g.title}
                </Text>
                <Text variant="label-md" tabular className="text-on-surface-variant">
                  {g.value}
                </Text>
              </View>
            ) : null}
            {g.lines.map((l) => (
              <MonthRow key={`${l.id} ${l.state}`} l={l} side={side} current={current} before={before} onPress={() => onOpen(l.id)} />
            ))}
          </View>
        ))}
        {open.some((l) => l.state === "late") ? (
          <Text variant="body-sm" className="pb-2 text-on-surface-variant">
            Not seen yet: the day has passed. If you paid it another way, open it and tap I paid this.
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const BAR = 120;

/** The last months next to each other. Tap one to open it. */
export function RecurringBars({ history, selected, onPick }: { history: MonthBar[]; selected: string; onPick: (month: string) => void }) {
  const { color } = useTheme();
  const top = Math.max(1, ...history.map((h) => h.expensesPaise + h.investmentsPaise));
  const high = (paise: number): number => (paise === 0 ? 0 : Math.max(4, Math.round((paise / top) * BAR)));
  return (
    <Card>
      <View className="flex-row items-end gap-1">
        {history.map((h) => {
          const total = h.expensesPaise + h.investmentsPaise;
          const on = h.month === selected;
          return (
            <Pressable key={h.month} accessibilityRole="button" accessibilityState={{ selected: on }} onPress={() => onPick(h.month)} className={`flex-1 items-center gap-1 rounded-md px-1 py-2 ${on ? "bg-surface-container-high" : ""}`}>
              <Text variant="label-sm" tabular numberOfLines={1}>
                {axisINR(total)}
              </Text>
              <View className="w-full max-w-[56px] gap-0.5">
                <View style={{ height: high(h.investmentsPaise), backgroundColor: color("success") }} className="rounded-t-sm" />
                <View style={{ height: high(h.expensesPaise), backgroundColor: color("tertiary") }} className={h.investmentsPaise === 0 ? "rounded-t-sm" : ""} />
              </View>
              <Text variant="label-sm" className={on ? "text-primary" : "text-on-surface-variant"}>
                {monthOnly(h.month).slice(0, 3)}
              </Text>
            </Pressable>
          );
        })}
      </View>
      <View className="flex-row flex-wrap items-center gap-x-4 gap-y-1 pt-3">
        {([["tertiary", "Expenses"], ["success", "Investments"]] as const).map(([token, name]) => (
          <View key={name} className="flex-row items-center gap-2">
            <View className="h-3 w-3 rounded-full" style={{ backgroundColor: color(token) }} />
            <Text variant="body-sm" className="text-on-surface-variant">
              {name}
            </Text>
          </View>
        ))}
        <Text variant="body-sm" className="text-on-surface-variant">
          Tap a month to open it
        </Text>
      </View>
    </Card>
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
