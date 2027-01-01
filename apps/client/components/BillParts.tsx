import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { answerDueDay, answerRepeat, billQuestions, type BillQuestion } from "@arthashastra/core/src/agents/bill-questions";
import type { BeforePaid, IntervalName } from "@arthashastra/core/src/agents/recurring";
import { monthBills, type MonthBill } from "@arthashastra/core/src/views/index";
import { useAction } from "../lib/account";
import { billWords, canPay, dayOfMonth } from "../lib/bill-words";
import { followBills, payBill, takeBack } from "../lib/bills";
import { useDevice, useView } from "../lib/device";
import { formatDay, formatINR, monthOnly, percent } from "../lib/format";
import type { WeekDay } from "../lib/home";
import { amountWords, EVERY, kindLook } from "../lib/recurring";
import { SecondaryButton } from "./Buttons";
import { ChipButton, WeekStrip } from "./HomeParts";
import { Icon } from "./Icon";
import { TextField } from "./Inputs";
import { Tappable } from "./Rows";
import { FormError } from "./Screen";
import { IconTile } from "./ScreenParts";
import { Card } from "./Surfaces";
import { Money, Text } from "./Text";

/** Unpaid bills shown before "Show all". */
const FIRST = 5;
const CHOICES: readonly IntervalName[] = ["monthly", "quarterly", "halfyearly", "yearly"];

function BillRow({ b, busy, onOpen, onPaid }: { b: MonthBill; busy: boolean; onOpen: () => void; onPaid: () => void }) {
  const words = billWords(b);
  const late = b.state === "late";
  return (
    <View className="flex-row items-center gap-2">
      <Tappable onPress={onOpen} label={`${b.name}, ${amountWords(b.paise)}, ${words}`} className="min-h-[60px] flex-1 flex-row items-center gap-3 py-2">
        <IconTile icon={b.state === "paid" ? "check" : kindLook(b.kind).icon} tone={b.state === "paid" ? "success" : late ? "alert" : b.state === "skipped" ? "neutral" : "teal"} />
        <View className="flex-1">
          <Text variant="title-md" numberOfLines={2}>
            {b.name}
          </Text>
          <Text variant="body-sm" className={late ? "text-error" : "text-on-surface-variant"}>
            {words}
          </Text>
        </View>
        {b.paise > 0 ? <Money text={formatINR(b.paise, { compact: true })} /> : null}
      </Tappable>
      {canPay(b) ? <ChipButton label="Paid" about={b.name} disabled={busy} onPress={onPaid} /> : null}
    </View>
  );
}

/** The bills of this month on Home (CR-099): how many are paid, what is left, and one tap when you paid one another way. */
export function BillsSection({ week }: { week: WeekDay[] | null }) {
  const router = useRouter();
  const device = useDevice();
  const { data: m } = useView((db, now) => monthBills(db, now));
  const [all, setAll] = useState(false);
  const [done, setDone] = useState<{ name: string; before: BeforePaid } | null>(null);
  const { busy, error, run } = useAction();
  if (!m) return null;
  const open = (id: string): void => router.push({ pathname: "/recurring-item", params: { id, from: "/(tabs)" } } as never);
  const unpaid = [...m.bills.filter((b) => b.state === "late" || b.state === "due"), ...m.next];
  const settled = m.bills.filter((b) => b.state === "paid" || b.state === "skipped");
  const shown = all ? [...unpaid, ...settled] : unpaid.slice(0, FIRST);
  const env = () => ({ db: device.db!, engine: device.engine! });
  const pay = (b: MonthBill): void =>
    void run(async () => {
      const before = await payBill(env(), b.id, device.now());
      setDone({ name: b.name, before });
      device.refresh();
    });
  const undo = (): void =>
    void run(async () => {
      if (done) await takeBack(env(), done.before, device.now());
      setDone(null);
      device.refresh();
    });
  const count = unpaid.length + settled.length;
  return (
    <>
      <View className="flex-row items-center justify-between">
        <Text variant="title-lg" accessibilityRole="header">
          Bills in {monthOnly(m.month)}
        </Text>
        <Pressable accessibilityRole="link" accessibilityLabel="See all recurring" onPress={() => router.push("/recurring")} className="min-h-[44px] justify-center">
          <Text variant="label-lg" className="text-primary">
            See all
          </Text>
        </Pressable>
      </View>
      {week ? <WeekStrip days={week} /> : null}
      <Card>
        {count === 0 ? (
          <Text variant="body-md" className="py-2 text-on-surface-variant">
            No bills yet. They show here once the app finds one in your payments or in a message of your bank. You can also add one in Recurring.
          </Text>
        ) : (
          <>
            <View className="flex-row items-end justify-between gap-3">
              <View>
                <Text variant="label-md" className="text-on-surface-variant">
                  Left to pay
                </Text>
                <Money text={formatINR(m.leftPaise)} variant="headline-md" />
              </View>
              <Text variant="body-md" tabular className={m.lateCount > 0 ? "text-error" : "text-on-surface-variant"}>
                {m.paidCount} of {m.totalCount} paid{m.lateCount > 0 ? `, ${m.lateCount} late` : ""}
              </Text>
            </View>
            <View accessible={false} className="my-2 h-2 overflow-hidden rounded-full bg-surface-container-high">
              <View style={{ width: `${percent(m.paidCount, m.totalCount)}%` }} className="h-2 rounded-full bg-success" />
            </View>
            {done ? (
              <View className="flex-row items-center gap-2 rounded-md bg-success-container px-3 py-1">
                <Icon name="check_circle" size={18} tone="on-success-container" />
                <Text variant="body-sm" className="flex-1 text-on-success-container">
                  {done.name} is marked as paid
                </Text>
                <Pressable accessibilityRole="button" disabled={busy} onPress={undo} className="min-h-[44px] justify-center px-2">
                  <Text variant="label-lg" className="text-on-success-container underline">
                    Undo
                  </Text>
                </Pressable>
              </View>
            ) : null}
            {unpaid.length === 0 ? (
              <Text variant="body-md" className="py-2 text-on-surface-variant">
                Everything the app knows about is paid.
              </Text>
            ) : null}
            {shown.map((b) => (
              <BillRow key={`${b.id} ${b.state} ${b.dueOn ?? ""}`} b={b} busy={busy} onOpen={() => open(b.id)} onPaid={() => pay(b)} />
            ))}
            {count > shown.length || all ? (
              <Pressable accessibilityRole="button" onPress={() => setAll((v) => !v)} className="min-h-[44px] justify-center">
                <Text variant="label-lg" className="text-primary">
                  {all ? "Show fewer" : `Show all ${count}`}
                </Text>
              </Pressable>
            ) : null}
          </>
        )}
        <FormError message={error} />
      </Card>
      <BillQuestions />
    </>
  );
}

/** One question at a time, each asked once, so a bill is followed before three payments show a pattern. */
export function BillQuestions() {
  const { data: list } = useView((db, now) => billQuestions(db, now));
  const q = list?.[0];
  return q ? <QuestionCard key={q.id} q={q} more={list.length - 1} /> : null;
}

function QuestionCard({ q, more }: { q: BillQuestion; more: number }) {
  const device = useDevice();
  const [day, setDay] = useState("");
  const { busy, error, setError, run } = useAction();
  const answer = (work: (env: { db: NonNullable<typeof device.db>; engine: NonNullable<typeof device.engine> }) => Promise<unknown>): void =>
    void run(async () => {
      const env = { db: device.db!, engine: device.engine! };
      await work(env);
      await followBills(env, device.now());
      device.refresh();
    });
  const saveDay = (): void => {
    const n = dayOfMonth(day);
    if (n === null) return void setError("Enter a day from 1 to 31");
    if (q.ask === "day") answer((env) => answerDueDay(env, q.seriesId, n, device.now()));
  };
  return (
    <Card>
      <View className="gap-3">
        <View className="flex-row items-center gap-3">
          <IconTile icon="event_repeat" tone="warning" />
          <View className="flex-1">
            <Text variant="title-md">{q.ask === "repeat" ? `Does ${q.name} come again?` : `Which day is ${q.name} due?`}</Text>
            <Text variant="body-sm" className="text-on-surface-variant">
              {q.ask === "repeat" ? `You paid ${formatINR(q.amountPaise)} on ${formatDay(q.paidOn)}. ` : `${amountWords(q.amountPaise)} every month. `}
              The app then reminds you in time.
            </Text>
          </View>
        </View>
        {q.ask === "repeat" ? (
          <View className="flex-row flex-wrap gap-2">
            {CHOICES.map((c) => (
              <ChipButton key={c} label={EVERY[c]!} disabled={busy} onPress={() => answer((env) => answerRepeat(env, q.payeeId, c, device.now()))} />
            ))}
            <ChipButton label="No, only once" disabled={busy} onPress={() => answer((env) => answerRepeat(env, q.payeeId, null, device.now()))} />
          </View>
        ) : (
          <>
            <TextField label="Day of the month" value={day} onChangeText={setDay} keyboardType="number-pad" placeholder="5" autoComplete="off" onSubmit={saveDay} />
            <SecondaryButton label="Save the day" disabled={busy} onPress={saveDay} />
          </>
        )}
        {more > 0 ? (
          <Text variant="body-sm" className="text-on-surface-variant">
            {more} more {more === 1 ? "question" : "questions"} after this
          </Text>
        ) : null}
        <FormError message={error} />
      </View>
    </Card>
  );
}
