import { useState } from "react";
import { Pressable, View } from "react-native";
import { answerMonthEnd, countInNextMonth, countInOwnMonth, monthEndQuestion, type MonthEndQuestion } from "@arthashastra/core/src/agents/month";
import { shiftMonth } from "@arthashastra/core/src/views/index";
import { useAction } from "../lib/account";
import { useDevice, useView } from "../lib/device";
import { formatDay, monthOnly } from "../lib/format";
import { PrimaryButton } from "./Buttons";
import { SignedAmount, TickBox } from "./Rows";
import { InfoBanner } from "./Surfaces";
import { Text } from "./Text";
import { FormError } from "./Screen";

export function useMonthMove() {
  const device = useDevice();
  const { error, run } = useAction();
  const move = (ids: readonly string[], next: boolean, after?: () => void): void =>
    void run(async () => {
      if (!device.db || !device.engine) return;
      await (next ? countInNextMonth : countInOwnMonth)({ db: device.db, engine: device.engine }, ids);
      after?.();
      device.refresh();
    });
  return { error, move };
}

/** Which month a payment of the last two days of a month counts in (CR-080). Nothing for any other payment. */
export function CountIn({ t }: { t: { id: string; day: string; countsIn: string | null; canMove: boolean } }) {
  const { error, move } = useMonthMove();
  const [said, setSaid] = useState(false);
  if (!t.canMove && t.countsIn === null) return null;
  const own = t.day.slice(0, 7);
  const next = shiftMonth(own, 1);
  const now = t.countsIn ?? own;
  const pick = (month: string): void => {
    if (month !== now) move([t.id], month === next, () => setSaid(true));
  };
  return (
    <View className="gap-2">
      <Text variant="label-lg">Count it in</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="Count it in" className="flex-row flex-wrap gap-2">
        {[own, next].map((m) => (
          <Pressable key={m} accessibilityRole="radio" aria-checked={m === now} onPress={() => pick(m)} className={`min-h-[44px] justify-center rounded-full px-4 ${m === now ? "bg-primary" : "bg-surface-container-high"}`}>
            <Text variant="label-lg" className={m === now ? "text-on-primary" : "text-on-surface"}>
              {monthOnly(m)}
            </Text>
          </Pressable>
        ))}
      </View>
      {said ? <InfoBanner tone="success" text={`Counted in ${monthOnly(now)}. The bank date stays ${formatDay(t.day)}`} actionLabel="Undo" onAction={() => move([t.id], now === own, () => setSaid(false))} /> : null}
      <FormError message={error} />
    </View>
  );
}

const SHORT = 5;

/** Asks once, at the end of a month, which of its last payments belong to the next one. Nothing moves without a tick. */
export function MonthEndCard() {
  const device = useDevice();
  const { data: q } = useView((db, now) => monthEndQuestion(db, now));
  const { error, run } = useAction();
  const { move } = useMonthMove();
  const [ticked, setTicked] = useState<readonly string[]>([]);
  const [all, setAll] = useState(false);
  const [moved, setMoved] = useState<{ ids: readonly string[]; next: string } | null>(null);
  const answer = (question: MonthEndQuestion, ids: readonly string[]): void =>
    void run(async () => {
      if (!device.db || !device.engine) return;
      await answerMonthEnd({ db: device.db, engine: device.engine }, question, ids);
      setMoved(ids.length > 0 ? { ids, next: question.next } : null);
      setTicked([]);
      device.refresh();
    });
  const chosen = q ? q.items.filter((t) => ticked.includes(t.id)).map((t) => t.id) : [];
  const count = q?.items.length ?? 0;
  return (
    <>
      {moved ? (
        <InfoBanner tone="success" text={`${moved.ids.length} ${moved.ids.length === 1 ? "payment" : "payments"} counted in ${monthOnly(moved.next)}`} actionLabel="Undo" onAction={() => move(moved.ids, false, () => setMoved(null))} />
      ) : null}
      {q ? (
        <View className="gap-3 rounded-lg bg-warning-container p-4">
          <View className="gap-1">
            <Text variant="title-md" accessibilityRole="header" className="text-on-warning-container">
              Do any of these belong to {monthOnly(q.next)}?
            </Text>
            <Text variant="body-md" className="text-on-warning-container">
              {count} {count === 1 ? "payment" : "payments"} came in the last two days of {monthOnly(q.month)}. Tick the ones to count in {monthOnly(q.next)}.
            </Text>
          </View>
          <View className="rounded-md bg-surface-container-lowest px-4 py-1">
            {(all ? q.items : q.items.slice(0, SHORT)).map((t) => {
              const on = ticked.includes(t.id);
              return (
                <Pressable key={t.id} accessibilityRole="checkbox" aria-checked={on} onPress={() => setTicked(on ? ticked.filter((x) => x !== t.id) : [...ticked, t.id])} className="min-h-[56px] flex-row items-center gap-3 py-2">
                  <TickBox on={on} />
                  <View className="flex-1">
                    <Text variant="title-md" numberOfLines={1}>
                      {t.payee}
                    </Text>
                    <Text variant="body-sm" className="text-on-surface-variant" numberOfLines={1}>
                      {t.categoryLabel} · {formatDay(t.day)}
                    </Text>
                  </View>
                  <SignedAmount list={t.list} paise={t.amountPaise} />
                </Pressable>
              );
            })}
            {!all && count > SHORT ? (
              <Pressable accessibilityRole="button" onPress={() => setAll(true)} className="min-h-[44px] justify-center">
                <Text variant="label-lg" className="text-primary">
                  Show {count - SHORT} more
                </Text>
              </Pressable>
            ) : null}
          </View>
          <PrimaryButton label={chosen.length > 0 ? `Count ${chosen.length} in ${monthOnly(q.next)}` : `Count in ${monthOnly(q.next)}`} disabled={chosen.length === 0} onPress={() => answer(q, chosen)} />
          <Pressable accessibilityRole="button" onPress={() => answer(q, [])} className="min-h-[44px] items-center justify-center">
            <Text variant="label-lg" className="text-on-warning-container">
              Keep all in {monthOnly(q.month)}
            </Text>
          </Pressable>
        </View>
      ) : null}
      <FormError message={error} />
    </>
  );
}
