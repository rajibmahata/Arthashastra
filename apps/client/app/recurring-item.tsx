import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { rupeesToPaise } from "@arthashastra/core/src/agents/balances";
import { istDay } from "@arthashastra/core/src/agents/ledger";
import {
  addRecurring, detectRecurring, editRecurring, markRecurringPaid, RECURRING_KINDS, removeRecurring, setRecurringStopped,
  type IntervalName, type RecurringInput, type RecurringKind,
} from "@arthashastra/core/src/agents/recurring";
import { recurringDetail, type RecurringDetail } from "@arthashastra/core/src/views/index";
import { Card, EmptyState, FilterChips, FormError, Hero, HeroChip, IconTile, InfoBanner, Money, PrimaryButton, SecondaryButton, SectionHeader, Skeleton, SubScreen, Tappable, Text, TextField } from "../components";
import { useAction } from "../lib/account";
import { useDevice, useView } from "../lib/device";
import { dueWords, formatDay, formatINR } from "../lib/format";
import { backTarget } from "../lib/nav";
import { amountWords, dayOrdinal, EVERY, kindLook } from "../lib/recurring";

const KINDS = RECURRING_KINDS.map((id) => ({ id, label: kindLook(id).label }));
const INTERVALS = (["weekly", "monthly", "quarterly", "halfyearly", "yearly"] as const).map((id) => ({ id, label: EVERY[id]! }));
const SOURCE = { payments: "Found from your payments", tracker: "From your tracker", you: "Added by you" } as const;
/** "I paid this" is offered from this many days before it is due. */
const PAY_EARLY_DAYS = 10;

/** Add or change an entry. */
function EntryForm({ start, saveLabel, onSave, onCancel }: { start: RecurringDetail | null; saveLabel: string; onSave: (v: RecurringInput) => Promise<void>; onCancel: () => void }) {
  const [name, setName] = useState(start?.name ?? "");
  const [kind, setKind] = useState<RecurringKind>((start?.kind as RecurringKind | undefined) ?? "bill");
  const [amount, setAmount] = useState(start && start.amountPaise > 0 ? formatINR(start.amountPaise).replace(/[₹,]/g, "") : "");
  const [interval, setInterval] = useState<IntervalName>((start?.interval as IntervalName | undefined) ?? "monthly");
  const [due, setDue] = useState(start?.dueOn ?? "");
  const { busy, error, setError, run } = useAction();
  const save = () =>
    run(async () => {
      const paise = amount.trim() === "" ? null : rupeesToPaise(amount);
      if (amount.trim() !== "" && paise === null) return void setError("Enter the amount in rupees, for example 12000");
      await onSave({ name, kind, interval, amountPaise: paise, dueOn: due.trim() || null });
    });
  return (
    <View className="gap-4">
      <TextField label="Name" value={name} onChangeText={setName} placeholder="House rent" autoComplete="off" />
      <View className="gap-2">
        <Text variant="label-md" className="text-on-surface-variant">
          What is it?
        </Text>
        <FilterChips options={KINDS} selected={kind} onSelect={setKind} />
      </View>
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
  const router = useRouter();
  const device = useDevice();
  const back = backTarget(from, "/recurring");
  const { data: e } = useView((db, now) => (id ? recurringDetail(db, id, now) : null), [id]);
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
  const act = (words: string, what: () => Promise<void>) => void run(async () => { await what(); await detectRecurring(env(), device.now()); setNote(words); device.refresh(); });
  const today = istDay(new Date(device.now()).toISOString());
  return (
    <SubScreen title={e.name} back={back}>
      <Hero
        label={kindLook(e.kind).label}
        value={amountWords(e.amountPaise)}
        sub={`${EVERY[e.interval] ?? "Repeats"}${e.dayOfMonth !== null && e.interval !== "weekly" ? `, around the ${dayOrdinal(e.dayOfMonth)}` : ""}`}
        side={<IconTile icon={kindLook(e.kind).icon} tone="teal" size={56} />}
      >
        <HeroChip text={e.stopped ? "Stopped" : e.daysUntil === null ? "No due date yet" : e.daysUntil < 0 ? "Not seen yet" : income ? `Expected ${formatDay(e.dueOn!)}` : dueWords(e.daysUntil)} />
      </Hero>
      {note ? <InfoBanner tone="success" text={note} /> : null}
      {e.source === "tracker" && e.dueOn === null ? <InfoBanner tone="info" text="Your tracker gives the EMI but not the day. Tap Change and set the next due date to get a reminder" /> : null}
      {!e.stopped && !income && e.daysUntil !== null && e.daysUntil <= PAY_EARLY_DAYS ? (
        <PrimaryButton label="I paid this" onPress={() => act("Marked as paid. The next due date moved on", () => markRecurringPaid(env(), e.id, today))} />
      ) : null}
      <Card>
        <Line label={income ? "Next expected" : "Next due"} value={e.dueOn && !e.stopped ? formatDay(e.dueOn, true) : "Not set"} />
        <Line label={income ? "Last received" : "Last paid"} value={e.lastPaidOn ? formatDay(e.lastPaidOn, true) : "Not seen yet"} />
        {e.interval !== "monthly" && e.amountPaise > 0 ? <Line label="Comes to, a month" value={formatINR(e.monthlyPaise)} /> : null}
        {e.accountLast4 ? <Line label="Account" value={`xx${e.accountLast4}`} /> : null}
        <Line label="Where it is from" value={SOURCE[e.source]} />
      </Card>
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
