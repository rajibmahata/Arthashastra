import { useRouter } from "expo-router";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";
import { duplicateCandidates, keepBoth, markDuplicate, unmarkDuplicate, type Suspect } from "@arthashastra/core/src/agents/duplicates";
import { countCardBill, kindNow, kindsFor, putBack, remember, setKind, setSpendingCategory, type Before, type Kind } from "@arthashastra/core/src/agents/kind";
import { flowTotals, monthRange, shiftMonth, spendingCategories, transactionDetail, type ActivityItem } from "@arthashastra/core/src/views/index";
import { totalBehind } from "@arthashastra/core/src/views/behind";
import { useAction } from "../lib/account";
import { byDay, dayName, movedAway } from "../lib/activity";
import { categoryLook } from "../lib/categoryIcon";
import { useDevice, useView } from "../lib/device";
import { formatDay, formatINR, formatMonth, monthOnly } from "../lib/format";
import { billWords, CHOICES, KINDS } from "../lib/kind";
import { SecondaryButton } from "./Buttons";
import { Sheet } from "./Chrome";
import { Icon } from "./Icon";
import { CountIn, useMonthMove } from "./MonthEnd";
import { MoveSide } from "./MoveSide";
import { NotPayment } from "./NotPayment";
import { PayeeName } from "./PayeeName";
import { SignedAmount, TickBox, TxnRow, type MonthTag } from "./Rows";
import { DayHeader, IconTile } from "./ScreenParts";
import { Card, InfoBanner } from "./Surfaces";
import { Money, Text } from "./Text";
import { Tip, useTips } from "./Tips";
import { FormError } from "./Screen";

function useEnv() {
  const device = useDevice();
  return { env: device.db && device.engine ? { db: device.db, engine: device.engine } : null, refresh: device.refresh };
}

/** Ticks and unticks a payment as a duplicate. A tick taken back at once is a slip; one taken back later means both are real. */
function useDuplicateTick() {
  const { env, refresh } = useEnv();
  const { run } = useAction();
  const undo = useRef(new Map<string, Before>());
  const [note, setNote] = useState<{ id: string; text: string } | null>(null);
  const toggle = (id: string, on: boolean): void =>
    void run(async () => {
      if (!env) return;
      setNote(null);
      if (on) {
        const original = duplicateCandidates(env.db, id)[0];
        if (!original) return setNote({ id, text: "No other payment of this amount was found within a day, so there is nothing it copies" });
        undo.current.set(id, remember(env, id));
        await markDuplicate(env, id, original.id);
      } else {
        const before = undo.current.get(id);
        undo.current.delete(id);
        await (before ? putBack(env, before) : unmarkDuplicate(env, id));
      }
      refresh();
    });
  return { note, toggle };
}

/** The rows of Activity and of every total: one card a day, tick boxes when you select, and a popup for each payment.
 * `month` is the month the list is about; a search looks through every month and has none. */
export function PaymentList({ rows, today, from, month }: { rows: readonly ActivityItem[]; today: string; from: string; month?: string }) {
  const [selecting, setSelecting] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const { note, toggle } = useDuplicateTick();
  const { error, move } = useMonthMove();
  if (rows.length === 0) return null;
  const tag = (t: ActivityItem): MonthTag | undefined => {
    if (t.duplicate || t.notPayment || selecting) return undefined;
    const own = t.day.slice(0, 7);
    if (t.countsIn !== null && t.countsIn === month) return { text: `From ${monthOnly(own).slice(0, 3)}`, label: `From ${monthOnly(own)}`, on: false };
    const next = monthOnly(shiftMonth(own, 1));
    if (t.countsIn !== null) return { text: `In ${next.slice(0, 3)}`, label: `In ${next.slice(0, 3)}: ${t.payee}. Move it back to ${monthOnly(own)}`, on: true, onPress: () => move([t.id], false) };
    return t.canMove ? { text: `Move to ${next.slice(0, 3)}`, label: `Move to ${next.slice(0, 3)}: ${t.payee}`, on: false, onPress: () => move([t.id], true) } : undefined;
  };
  return (
    <>
      <View className="-my-2 flex-row items-center justify-between gap-3">
        <Text variant="body-sm" className="flex-1 text-on-surface-variant">
          {selecting ? "Tick the copy. The app finds the payment it repeats" : "Tap a payment to change it"}
        </Text>
        <Pressable accessibilityRole="button" onPress={() => setSelecting((v) => !v)} className="min-h-[44px] justify-center px-1">
          <Text variant="label-lg" className="text-primary">
            {selecting ? "Done" : "Select duplicates"}
          </Text>
        </Pressable>
      </View>
      <FormError message={error} />
      {byDay(rows, month).map((d) => (
        <View key={d.movedFrom ? "moved" : d.day} className="gap-4">
          <DayHeader label={d.movedFrom ? `Moved from ${monthOnly(d.movedFrom)}` : dayName(d.day, today)} paise={d.netPaise} />
          <Card>
            {d.items.map((t) => (
              <View key={t.id}>
                <TxnRow
                  hideDay={d.movedFrom === null}
                  month={tag(t)}
                  onPress={() => setOpen(t.id)}
                  tick={(selecting && !t.notPayment) || t.duplicate ? { on: t.duplicate, label: `${t.payee} at ${t.time} is a duplicate`, onToggle: () => toggle(t.id, !t.duplicate) } : undefined}
                  txn={{ ...t, accountLast4: t.accountLast4 ?? undefined, elsewhere: movedAway(t, month) && t.countsIn ? `Counted in ${monthOnly(t.countsIn)}` : undefined }}
                />
                {note?.id === t.id ? <InfoBanner text={note.text} /> : null}
              </View>
            ))}
          </Card>
        </View>
      ))}
      <PaymentSheet id={open} from={from} onClose={() => setOpen(null)} />
    </>
  );
}

/** One payment as a popup: what it is, changed in one tap, with the sign and the totals of its month moving at once. */
export function PaymentSheet({ id, from, onClose }: { id: string | null; from: string; onClose: () => void }) {
  const router = useRouter();
  const { env, refresh } = useEnv();
  const { error, run } = useAction();
  const { note, toggle } = useDuplicateTick();
  const [undo, setUndo] = useState<{ id: string; before: Before } | null>(null);
  const tour = useTips("payment", [id !== null]);
  const { data: t } = useView((db) => (id ? transactionDetail(db, id) : null), [id]);
  const month = t?.day.slice(0, 7) ?? null;
  const countsIn = t?.countsIn ?? null;
  // The month of the payment, and the one it was moved to, so both are seen to change.
  const { data: totals } = useView((db) => {
    if (!month) return null;
    return [month, ...(countsIn ? [countsIn] : [])].map((m) => {
      const { from: a, to } = monthRange(m);
      const f = flowTotals(db, a, to);
      const invested = totalBehind(db, { of: "invested", month: m }).totalPaise;
      return { month: m, lines: [["Expenses", f.spentPaise - invested], ["Invested", invested], ["Income", f.incomePaise]] as const };
    });
  }, [month, countsIn]);
  if (!t) return null;
  const look = categoryLook(t.categoryName ?? "", t.direction === "credit");
  const message = t.origins.find((o) => o.message)?.message;
  const kind = kindNow(t);
  const change = (act: (e: NonNullable<typeof env>) => Promise<Before>) =>
    void run(async () => {
      if (!env) return;
      const before = await act(env);
      setUndo((u) => (u?.id === t.id ? u : { id: t.id, before })); // after several taps, undo goes back to how it was
      refresh();
    });
  const pick = (k: Kind): void => {
    if (k !== kind) change((e) => setKind(e, t.id, k));
  };
  const close = (): void => {
    setUndo(null);
    onClose();
  };
  return (
    <Sheet visible title={t.payee} onClose={close}>
      <View className="flex-row items-center gap-3">
        <IconTile icon={look.icon} tone={look.tone} size={56} />
        <View className="flex-1">
          <SignedAmount list={t.list} paise={t.amountPaise} struck={t.duplicateOf !== null || t.notPayment} variant="display-lg-mobile" />
          <Text variant="body-sm" className="text-on-surface-variant">
            {formatDay(t.day, true)} at {t.time}
            {t.account ? ` · ${t.account}` : ""}
          </Text>
        </View>
      </View>
      <Text variant="body-md" className="text-on-surface-variant">
        {t.duplicateOf ? "A duplicate. It is not counted anywhere" : t.notPayment ? "Not a payment. It is not counted anywhere" : `${kind === "bill" ? billWords(t.list) : KINDS[t.list].words}${t.categoryName && kind !== "bill" ? ` · ${t.categoryName}` : ""}`}
      </Text>
      <PayeeName key={`payee-${t.id}`} t={t} />
      <CountIn key={`month-${t.id}`} t={t} />
      {t.duplicateOf || t.notPayment ? null : (
        <View className="gap-2">
          <Text variant="label-lg">What is this payment?</Text>
          <View accessibilityRole="radiogroup" accessibilityLabel="What is this payment?" className="flex-row flex-wrap gap-2">
            {kindsFor(t.direction).map((k) => {
              const on = kind === k;
              const { icon, name, sign } = CHOICES[k];
              return (
                <Pressable key={k} accessibilityRole="radio" aria-checked={on} onPress={() => pick(k)} className={`min-h-[44px] flex-row items-center gap-1.5 rounded-full px-4 ${on ? "bg-primary" : "bg-surface-container-high"}`}>
                  {icon ? <Icon name={icon} size={16} tone={on ? "on-primary" : "on-surface"} /> : null}
                  <Text variant="label-lg" className={on ? "text-on-primary" : "text-on-surface"}>
                    {sign === "minus" ? "− " : sign === "plus" ? "+ " : ""}
                    {name}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          <Tip tour={tour} n={0} />
          {kind === "expenses" ? <SpentOn selected={t.categoryKey} onPick={(key) => change((e) => setSpendingCategory(e, t.id, key))} /> : null}
          {kind === "bill" ? <CountBill spent={t.list === "expenses"} onChange={(spent) => change((e) => countCardBill(e, t.id, spent))} /> : null}
        </View>
      )}
      {undo?.id === t.id ? (
        <InfoBanner
          tone="success"
          text={`Saved as ${kind === "expenses" && t.categoryName ? `${KINDS.expenses.name}, ${t.categoryName}` : CHOICES[kind].name}`}
          actionLabel="Undo"
          onAction={() => void run(async () => { if (env) await putBack(env, undo.before); setUndo(null); refresh(); })}
        />
      ) : null}
      {t.notPayment ? null : <MoveSide key={t.id} t={t} />}
      {t.pairedWith && !t.duplicateOf ? (
        <Text variant="body-sm" className="text-on-surface-variant">
          {t.direction === "debit" ? "Received in" : "Sent from"} {t.pairedWith.account ?? "another account of yours"}, {formatDay(t.pairedWith.day)}
        </Text>
      ) : null}
      {t.duplicateOf ? null : <NotPayment key={`not-${t.id}`} id={t.id} on={t.notPayment} onChange={() => setUndo(null)} />}
      {t.notPayment ? null : <Pressable accessibilityRole="checkbox" aria-checked={t.duplicateOf !== null} onPress={() => { setUndo(null); toggle(t.id, t.duplicateOf === null); }} className="min-h-[56px] flex-row items-center gap-3 rounded-lg bg-surface-container-low px-4 py-2">
        <TickBox on={t.duplicateOf !== null} />
        <View className="flex-1">
          <Text variant="title-md">This is a duplicate</Text>
          <Text variant="body-sm" className="text-on-surface-variant">
            {t.duplicateOf ? `A copy of ${t.duplicateOf.payee} on ${formatDay(t.duplicateOf.day)}` : "It stays in the log but is not counted"}
          </Text>
        </View>
      </Pressable>}
      {note?.id === t.id ? <InfoBanner text={note.text} /> : null}
      {(totals ?? []).map((x) => (
        <View key={x.month} className="rounded-lg bg-surface-container-low px-4 py-3">
          <Text variant="label-md" className="text-on-surface-variant">
            {formatMonth(x.month)} now
          </Text>
          {x.lines.map(([label, paise]) => (
            <TotalLine key={label} label={label} paise={paise} />
          ))}
        </View>
      ))}
      {message ? (
        <View className="gap-1 rounded-lg bg-surface-container-low px-4 py-3">
          <Text variant="label-md" className="text-on-surface-variant">
            Message from {message.bank ?? message.sender}
          </Text>
          <Text variant="body-sm" selectable>
            {message.text}
          </Text>
        </View>
      ) : null}
      <FormError message={error} />
      <SecondaryButton
        label="Category, notes and all details"
        onPress={() => {
          close();
          router.push({ pathname: "/transaction", params: { id: t.id, from } });
        }}
      />
    </Sheet>
  );
}

const FIRST = 6;

/** What an expense was for, in one tap. The categories you use most come first. */
function SpentOn({ selected, onPick }: { selected: string | null; onPick: (key: string) => void }) {
  const { data } = useView((db) => spendingCategories(db));
  const [all, setAll] = useState(false);
  const [order, setOrder] = useState<readonly { key: string; name: string }[] | null>(null);
  if (!order && data) setOrder(data); // the order is kept while the popup is open, so nothing moves under the finger
  const list = order ?? [];
  const shown = all ? list : list.filter((c, i) => i < FIRST || c.key === selected);
  return (
    <View className="gap-2 pt-1">
      <Text variant="label-lg">What was it for?</Text>
      <View accessibilityRole="radiogroup" accessibilityLabel="What was it for?" className="flex-row flex-wrap gap-2">
        {shown.map((c) => {
          const on = c.key === selected;
          return (
            <Pressable key={c.key} accessibilityRole="radio" aria-checked={on} onPress={() => (on ? undefined : onPick(c.key))} className={`min-h-[44px] justify-center rounded-full px-4 ${on ? "bg-primary" : "bg-surface-container-high"}`}>
              <Text variant="label-lg" className={on ? "text-on-primary" : "text-on-surface"}>
                {c.name}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {list.length > shown.length ? (
        <Pressable accessibilityRole="button" onPress={() => setAll(true)} className="min-h-[44px] justify-center self-start px-1">
          <Text variant="label-lg" className="text-primary">
            More categories
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}

/** The app decides whether a card bill counts, so that nothing counts twice. This is how you say otherwise. */
export function CountBill({ spent, onChange }: { spent: boolean; onChange: (spent: boolean) => void }) {
  return (
    <InfoBanner
      text={spent ? "Counted as spent. If the purchases on this card are in the app too, do not count the bill" : "Not counted, so that your purchases on the card do not count twice. If they are not in the app, count the bill"}
      actionLabel={spent ? "Do not count it" : "Count as spent"}
      onAction={() => onChange(!spent)}
    />
  );
}

export function TotalLine({ label, paise, minus = false, strong = false, muted = false }: { label: string; paise: number; minus?: boolean; strong?: boolean; muted?: boolean }) {
  const tone = muted ? "text-on-surface-variant" : "text-on-surface";
  return (
    <View className="flex-row items-center justify-between gap-3 py-1">
      <Text variant={strong ? "title-md" : "body-md"} className={`flex-1 ${tone}`}>
        {label}
      </Text>
      <Money text={formatINR(minus ? -paise : paise)} variant={strong ? "title-md" : "label-lg"} className={tone} />
    </View>
  );
}

/** Asks about one likely duplicate at a time. Nothing changes until you answer. */
export function SuspectCard({ suspects }: { suspects: readonly Suspect[] }) {
  const { env, refresh } = useEnv();
  const { error, run } = useAction();
  const [undo, setUndo] = useState<Before | null>(null);
  const s = suspects[0];
  return (
    <>
      {undo ? (
        <InfoBanner tone="success" text="Marked as a duplicate. It is counted once now" actionLabel="Undo" onAction={() => void run(async () => { if (env) await putBack(env, undo); setUndo(null); refresh(); })} />
      ) : null}
      {s ? (
        <View className="gap-3 rounded-lg bg-warning-container p-4">
          <View className="flex-row gap-3">
            <Icon name="content_copy" size={22} tone="on-warning-container" />
            <View className="flex-1 gap-1">
              <Text variant="title-md" accessibilityRole="header" className="text-on-warning-container">
                Is this one payment, sent twice?
              </Text>
              <Text variant="body-md" className="text-on-warning-container">
                {s.payee}, {formatINR(s.amountPaise)}, {formatDay(s.copy.day)}. {s.reasons.join(". ")}.
              </Text>
              {suspects.length > 1 ? (
                <Text variant="body-sm" className="text-on-warning-container">
                  {suspects.length - 1} more to check after this
                </Text>
              ) : null}
            </View>
          </View>
          <Pressable
            accessibilityRole="checkbox"
            aria-checked={false}
            onPress={() =>
              void run(async () => {
                if (!env) return;
                const before = remember(env, s.copy.id);
                await markDuplicate(env, s.copy.id, s.keep.id);
                setUndo(before);
                refresh();
              })
            }
            className="min-h-[56px] flex-row items-center gap-3 rounded-md bg-surface-container-lowest px-4 py-2"
          >
            <TickBox on={false} />
            <View className="flex-1">
              <Text variant="title-md">The one at {s.copy.time} is a duplicate</Text>
              <Text variant="body-sm" className="text-on-surface-variant">
                Keep the one at {s.keep.time} and count it once
              </Text>
            </View>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => void run(async () => { if (!env) return; await keepBoth(env, s.copy.id, s.keep.id); setUndo(null); refresh(); })} className="min-h-[44px] items-center justify-center">
            <Text variant="label-lg" className="text-on-warning-container">
              No, both are real
            </Text>
          </Pressable>
        </View>
      ) : null}
      <FormError message={error} />
    </>
  );
}
