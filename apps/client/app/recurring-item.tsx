import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { rupeesToPaise } from "@arthashastra/core/src/agents/balances";
import { leastToPay } from "@arthashastra/core/src/agents/bill-notices";
import { istDay } from "@arthashastra/core/src/agents/ledger";
import {
  addRecurring, detectRecurring, editRecurring, markRecurringPaid, removeRecurring, setRecurringStopped,
  type IntervalName, type RecurringInput,
} from "@arthashastra/core/src/agents/recurring";
import { investmentPurposes, kindOfPurpose, purposeName, type RecurringKind } from "@arthashastra/core/src/agents/purposes";
import { isShopId, regularShops } from "@arthashastra/core/src/agents/regular-shops";
import { canBeDaily, setPurpose, setShopStopped } from "@arthashastra/core/src/agents/set-purpose";
import type { SqlDb } from "@arthashastra/core/src/db/types";
import { recurringDetail, type RecurringDetail } from "@arthashastra/core/src/views/index";
import { Card, ChangePurpose, EmptyState, FilterChips, FormError, Hero, HeroChip, IconTile, InfoBanner, Money, PrimaryButton, PurposeHero, PurposePicker, SecondaryButton, SectionHeader, Skeleton, SubScreen, Tappable, Text, TextField } from "../components";
import { useAction } from "../lib/account";
import { useDevice, useView } from "../lib/device";
import { followBills } from "../lib/bills";
import { dueWords, formatDay, formatINR, formatMonth } from "../lib/format";
import { backTarget } from "../lib/nav";
import { amountWords, dayOrdinal, EVERY, expenseChoices, kindLook, shopWords } from "../lib/recurring";

/** What is not an expense or an investment. */
const APART = [{ id: "card", label: "Card bill" }, { id: "income", label: "Money in" }] as const;
const INTERVALS = (["weekly", "monthly", "quarterly", "halfyearly", "yearly"] as const).map((id) => ({ id, label: EVERY[id]! }));
const SOURCE = { payments: "Found from your payments", tracker: "From your tracker", you: "Added by you", bank: "From a message of your bank" } as const;
/** "I paid this" is offered from this many days before it is due. */
const PAY_EARLY_DAYS = 10;

const investmentChoices = (db: SqlDb) => investmentPurposes(db).map((p) => ({ id: p.id, label: p.name }));

/** Add an entry, or change one. What it is for is changed on the page of the entry itself. */
function EntryForm({ start, saveLabel, onSave, onCancel }: { start: RecurringDetail | null; saveLabel: string; onSave: (v: RecurringInput) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState(start?.name ?? "");
  const [what, setWhat] = useState<string>("bills");
  const { data: investments } = useView((db) => investmentChoices(db));
  const [amount, setAmount] = useState(start && start.amountPaise > 0 ? formatINR(start.amountPaise).replace(/[₹,]/g, "") : "");
  const [interval, setInterval] = useState<IntervalName>((start?.interval as IntervalName | undefined) ?? "monthly");
  const [due, setDue] = useState(start?.dueOn ?? "");
  const { busy, error, setError, run } = useAction();
  const save = () =>
    run(async () => {
      const paise = amount.trim() === "" ? null : rupeesToPaise(amount);
      if (amount.trim() !== "" && paise === null) return void setError("Enter the amount in rupees, for example 12000");
      const apart = what === "card" || what === "income";
      const kind: RecurringKind = start ? (start.kind as RecurringKind) : apart ? what : kindOfPurpose(what);
      await onSave({ name, kind, ...(start || apart ? {} : { purpose: what }), interval, amountPaise: paise, dueOn: due.trim() || null });
    });
  return (
    <View className="gap-4">
      <TextField label="Name" value={name} onChangeText={setName} placeholder="House rent" autoComplete="off" />
      {start ? null : (
        <View className="gap-2">
          <Text variant="label-md" className="text-on-surface-variant">
            What is it for?
          </Text>
          <PurposePicker expenses={expenseChoices(false)} investments={investments ?? []} selected={what} onSelect={setWhat} />
          <FilterChips options={APART} selected={what as "card" | "income"} onSelect={setWhat} />
        </View>
      )}
      <TextField label="Amount in rupees (leave empty if it changes)" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="12000" autoComplete="off" />
      <View className="gap-2">
        <Text variant="label-md" className="text-on-surface-variant">
          How often?
        </Text>
        <FilterChips options={INTERVALS} selected={interval} onSelect={setInterval} />
      </View>
      <TextField label="Next due date (year-month-day)" value={due} onChangeText={setDue} placeholder="2027-01-05" autoComplete="off" />
      <FormError message={error} />
      <PrimaryButton label={saveLabel} loading={busy} onPress={() => void save()} />
      <SecondaryButton label="Cancel" onPress={onCancel} />
    </View>
  );
}

const Line = ({ label, value }: { label: string; value: string }) => (
  <View className="flex-row justify-between gap-4 py-1">
    <Text variant="body-sm" className="text-on-surface-variant">
      {label}
    </Text>
    <Text variant="body-md" className="flex-1 text-right">
      {value}
    </Text>
  </View>
);

/** One repeating payment: what it is, when it is due, the payments behind it, and everything you can change. Without an id,
 * the form to add one yourself. */
export default function RecurringItem() {
  const { id, from } = useLocalSearchParams<{ id?: string; from?: string }>();
  return id && isShopId(id) ? <ShopItem key={id} id={id} from={from} /> : <EntryItem key={id ?? "new"} id={id} from={from} />;
}

/** Saves the purpose, and stays on the item when it is kept under another id afterwards. */
function usePurpose(id: string | undefined, from: string | undefined) {
  const device = useDevice();
  const router = useRouter();
  const { data: investments } = useView((db) => investmentChoices(db));
  const { data: daily } = useView((db) => (id ? canBeDaily(db, id) : false), [id]);
  const save = async (purpose: string): Promise<void> => {
    const now = await setPurpose(device.env!, id!, purpose, device.now());
    device.refresh();
    if (now !== id) router.replace({ pathname: "/recurring-item", params: { id: now, from: from ?? "/recurring" } } as never);
  };
  return { expenses: expenseChoices(daily ?? false), investments: investments ?? [], save };
}

/** A shop you go to every month: what a month there costs, and the visits behind it. */
function ShopItem({ id, from }: { id: string; from: string | undefined }) {
  const router = useRouter();
  const device = useDevice();
  const back = backTarget(from, "/recurring");
  const { data } = useView((db, now) => { const s = regularShops(db, now, id)[0]; return s ? { ...s, purposeName: purposeName(db, s.purpose) } : null; }, [id]);
  const { expenses, investments, save } = usePurpose(id, from);
  const [note, setNote] = useState<string | null>(null);
  const { error, run } = useAction();
  if (data === null && device.phase === "ready") return <SubScreen title="Regular shop" back={back}><EmptyState icon="storefront" title="Not found" text="This shop has no payments in the last months." /></SubScreen>;
  if (!data) return <SubScreen title="Regular shop" back={back}><Skeleton height={160} /><Skeleton height={96} /></SubScreen>;
  const stop = (stopped: boolean) => void run(async () => { await setShopStopped(device.env!, id, stopped); setNote(stopped ? "Stopped. It is in no total. Your payments stay as they are" : "Followed again"); device.refresh(); });
  return (
    <SubScreen title={data.name} back={back}>
      <PurposeHero purpose={data.purpose} name={data.purposeName} value={`About ${formatINR(data.monthlyPaise)}`} sub={`a month. ${data.stopped ? "Stopped" : shopWords(data)}`} />
      {note ? <InfoBanner tone="success" text={note} /> : null}
      <ChangePurpose expenses={expenses} investments={investments} selected={data.purpose} onSave={save} />
      <SectionHeader title="Each month" />
      <Card>
        {[data.thisMonth, ...data.months].map((m) => (
          <View key={m.month} className="min-h-[52px] flex-row items-center justify-between gap-3 py-2">
            <View className="flex-1">
              <Text variant="title-md">{formatMonth(m.month)}</Text>
              <Text variant="body-sm" className="text-on-surface-variant">
                {m === data.thisMonth ? "So far, " : ""}
                {m.visits} {m.visits === 1 ? "visit" : "visits"}
              </Text>
            </View>
            <Money text={formatINR(m.paise)} />
          </View>
        ))}
      </Card>
      <Text variant="body-sm" className="text-on-surface-variant">
        The usual month is the average of the last full months. There is no due date. If you pay here on the same day of most weeks, Alerts tells you the evening before.
      </Text>
      <SectionHeader title="Payments" trailing={String(data.payments.length)} />
      <Card>
        {data.payments.map((p) => (
          <Tappable key={p.id} onPress={() => router.push({ pathname: "/transaction", params: { id: p.id, from: `/recurring-item?id=${encodeURIComponent(id)}` } })} className="min-h-[52px] flex-row items-center justify-between gap-3 py-2">
            <Text variant="title-md">{formatDay(p.day, true)}</Text>
            <Money text={formatINR(p.amountPaise)} />
          </Tappable>
        ))}
      </Card>
      <FormError message={error} />
      <SecondaryButton label={data.stopped ? "Follow it again" : "Stop following"} onPress={() => stop(!data.stopped)} />
    </SubScreen>
  );
}

function EntryItem({ id, from }: { id: string | undefined; from: string | undefined }) {
  const router = useRouter();
  const device = useDevice();
  const back = backTarget(from, "/recurring");
  const { data: e } = useView((db, now) => (id ? recurringDetail(db, id, now) : null), [id]);
  const { data: purpose } = useView((db) => (e?.purpose ? purposeName(db, e.purpose) : null), [e?.purpose]);
  const { expenses, investments, save } = usePurpose(id, from);
  const [editing, setEditing] = useState(false);
  const [sure, setSure] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const { error, run } = useAction();
  const env = () => ({ db: device.db!, engine: device.engine! });
  const leave = (): void => router.replace(back as never);

  if (!id)
    return (
      <SubScreen title="Add a repeating payment" subtitle="Rent, a bill, an EMI or anything that comes again. When a payment that fits arrives, it is marked as paid." back={back}>
        {device.phase === "ready" ? (
          <EntryForm
            start={null}
            saveLabel="Add it"
            onCancel={leave}
            onSave={async (v) => {
              await addRecurring(env(), v);
              await detectRecurring(env(), device.now());
              device.refresh();
              leave();
            }}
          />
        ) : (
          <Skeleton height={160} />
        )}
      </SubScreen>
    );
  if (e === null && device.phase === "ready") return <SubScreen title="Repeating payment" back={back}><EmptyState icon="event_repeat" title="Not found" text="This entry is no longer here." /></SubScreen>;
  if (!e) return <SubScreen title="Repeating payment" back={back}><Skeleton height={160} /><Skeleton height={96} /></SubScreen>;

  if (editing)
    return (
      <SubScreen title="Change this entry" back={back}>
        <EntryForm
          start={e}
          saveLabel="Save changes"
          onCancel={() => setEditing(false)}
          onSave={async (v) => {
            await editRecurring(env(), e.id, v);
            setEditing(false);
            setNote("Saved. Your changes stay when new payments arrive");
            device.refresh();
          }}
        />
      </SubScreen>
    );

  const income = e.kind === "income";
  const every = `${EVERY[e.interval] ?? "Repeats"}${e.dayOfMonth !== null && e.interval !== "weekly" ? `, around the ${dayOrdinal(e.dayOfMonth)}` : ""}`;
  const least = e.dueOn && device.db ? leastToPay(device.db, e.dueOn, e.amountPaise) : null;
  const state = e.stopped ? "Stopped" : e.daysUntil === null ? "No due date yet" : e.daysUntil < 0 ? "Not seen yet" : income ? `Expected ${formatDay(e.dueOn!)}` : dueWords(e.daysUntil);
  const act = (words: string, what: () => Promise<void>) => void run(async () => { await what(); await followBills(env(), device.now()); setNote(words); device.refresh(); });
  const today = istDay(new Date(device.now()).toISOString());
  return (
    <SubScreen title={e.name} back={back}>
      {e.purpose ? (
        <PurposeHero purpose={e.purpose} name={purpose ?? ""} value={amountWords(e.amountPaise)} sub={`${every}. ${state}`} />
      ) : (
        <Hero label={e.list === "unsorted" ? "Not sorted yet" : kindLook(e.kind).label} value={amountWords(e.amountPaise)} sub={every} side={<IconTile icon={kindLook(e.kind).icon} tone="teal" size={56} />}>
          <HeroChip text={state} />
        </Hero>
      )}
      {note ? <InfoBanner tone="success" text={note} /> : null}
      {e.source === "tracker" && e.dueOn === null ? <InfoBanner tone="info" text="Your tracker gives the EMI but not the day. Tap Change and set the next due date to get a reminder" /> : null}
      {!e.stopped && !income && e.daysUntil !== null && e.daysUntil <= PAY_EARLY_DAYS ? (
        <PrimaryButton label="I paid this" onPress={() => act("Marked as paid. The next due date moved on", async () => void (await markRecurringPaid(env(), e.id, today)))} />
      ) : null}
      <Card>
        <Line label={income ? "Next expected" : "Next due"} value={e.dueOn && !e.stopped ? formatDay(e.dueOn, true) : "Not set"} />
        {least ? <Line label="Least to pay" value={formatINR(least)} /> : null}
        <Line label={income ? "Last received" : "Last paid"} value={e.lastPaidOn ? `${e.payments[0]?.day === e.lastPaidOn ? `${formatINR(e.payments[0].amountPaise)} on ` : ""}${formatDay(e.lastPaidOn, true)}` : "Not seen yet"} />
        {e.interval !== "monthly" && e.amountPaise > 0 ? <Line label="Comes to, a month" value={formatINR(e.monthlyPaise)} /> : null}
        {e.accountLast4 ? <Line label="Account" value={`xx${e.accountLast4}`} /> : null}
        <Line label="Where it is from" value={SOURCE[e.source]} />
      </Card>
      {e.list === "card" || income ? null : <ChangePurpose expenses={expenses} investments={investments} selected={e.purpose} onSave={save} />}
      <SectionHeader title="Payments" trailing={e.payments.length > 0 ? String(e.payments.length) : undefined} />
      <Card>
        {e.payments.length === 0 ? (
          <Text variant="body-md" className="py-2 text-on-surface-variant">
            No payment for this yet. When one that fits arrives, it shows here.
          </Text>
        ) : null}
        {e.payments.map((p) => (
          <Tappable key={p.id} onPress={() => router.push({ pathname: "/transaction", params: { id: p.id, from: `/recurring-item?id=${encodeURIComponent(e.id)}` } })} className="min-h-[52px] flex-row items-center justify-between gap-3 py-2">
            <View className="flex-1">
              <Text variant="title-md">{formatDay(p.day, true)}</Text>
              {p.account ? (
                <Text variant="body-sm" className="text-on-surface-variant">
                  {p.account}
                </Text>
              ) : null}
            </View>
            <Money text={formatINR(p.amountPaise)} />
          </Tappable>
        ))}
      </Card>
      <FormError message={error} />
      <SecondaryButton label="Change" icon="edit" onPress={() => { setNote(null); setEditing(true); }} />
      {e.stopped ? (
        <SecondaryButton label="Follow it again" onPress={() => act("Followed again", () => setRecurringStopped(env(), e.id, false))} />
      ) : (
        <SecondaryButton label="Stop following" onPress={() => act("Stopped. It is in no total and gives no reminder. Your payments stay as they are", () => setRecurringStopped(env(), e.id, true))} />
      )}
      {e.source !== "you" ? null : sure ? (
        <Card>
          <Text variant="body-md">Remove this entry? Your payments stay as they are.</Text>
          <View className="mt-3 gap-3">
            <PrimaryButton label="Yes, remove it" onPress={() => void run(async () => { await removeRecurring(env(), e.id); device.refresh(); leave(); })} />
            <SecondaryButton label="Keep it" onPress={() => setSure(false)} />
          </View>
        </Card>
      ) : (
        <SecondaryButton label="Remove this entry" onPress={() => setSure(true)} />
      )}
    </SubScreen>
  );
}
