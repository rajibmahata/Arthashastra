import { useLocalSearchParams, useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { correctLabel, ensureInvestmentCategory, MAX_CATEGORY_NAME, OTHER_INVESTMENT, saveNote, suggestFromMemory } from "@arthashastra/core/src/agents/label";
import { listOf } from "@arthashastra/core/src/views/flow";
import { cardBillCategory } from "@arthashastra/core/src/agents/card-bills";
import { countCardBill, kindNow } from "@arthashastra/core/src/agents/kind";
import { unpairOwnMove } from "@arthashastra/core/src/agents/own-moves";
import { duplicateCandidates, markDuplicate, unmarkDuplicate } from "@arthashastra/core/src/agents/duplicates";
import { previewRemember } from "@arthashastra/core/src/agents/rules";
import { categoryOptions, transactionDetail } from "@arthashastra/core/src/views/index";
import { Card, CountBill, CountIn, EmptyState, FormError, Hero, HeroChip, IconTile, InfoBanner, MoveSide, NotPayment, PayeeName, PrimaryButton, SecondaryButton, SectionHeader, ShareRing, Sheet, Skeleton, SubScreen, Text, TextField, ToggleRow } from "../components";
import { useAction } from "../lib/account";
import { useDevice, useView } from "../lib/device";
import { SOURCE_NAME } from "../lib/activity";
import { formatDay, formatINR } from "../lib/format";
import { categoryLook } from "../lib/categoryIcon";
import { amountOf, CHOICES } from "../lib/kind";
import { backTarget } from "../lib/nav";

const LIST_WORDS = { expenses: "Expenses", investments: "Investments", income: "Income", own: "Own", lent: "All", refund: "All" } as const;

/** Shown once, under Spending. Whether it counts is worked out when it is saved. */
const BILL = "spending.credit_card_bill";
const BILL_MOVE = "own_move.credit_card_bill";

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

/** S2 and the review step of S1: what the app knows about one payment, why it is labelled so, and a one-tap fix that can be remembered. */
export default function Transaction() {
  const { id, from } = useLocalSearchParams<{ id?: string; from?: string }>();
  const router = useRouter();
  const back = backTarget(from, "/activity");
  const device = useDevice();
  const { data: t } = useView((db) => (id ? transactionDetail(db, id) : null), [id]);
  const { data: options } = useView((db) => categoryOptions(db));
  const { data: maybeSame } = useView((db) => (id ? duplicateCandidates(db, id) : []), [id]);
  const [pick, setPick] = useState(false);
  const [remember, setRemember] = useState(true);
  const [chosen, setChosen] = useState<string | null>(null);
  const [ownName, setOwnName] = useState("");
  const [note, setNote] = useState<string | null>(null);
  const [notes, setNotes] = useState<string | null>(null);
  const { busy, error, run } = useAction();

  if (t === null && device.phase === "ready") return <SubScreen title="Transaction" back={back}><EmptyState icon="receipt_long" title="Not found" text="This transaction is no longer on this device." /></SubScreen>;
  if (!t) return <SubScreen title="Transaction" back={back}><Skeleton height={160} /><Skeleton height={96} /></SubScreen>;

  const preview = chosen && remember && device.env ? previewRemember(device.env, t.id, chosen) : null;
  const autopay = device.env ? previewRemember(device.env, t.id, chosen ?? OTHER_INVESTMENT).autopay : false;
  const nameOf = (key: string) => options?.find((o) => o.key === key)?.name ?? "";
  const typedName = chosen === OTHER_INVESTMENT ? ownName.replace(/\s+/g, " ").trim() : "";
  const chosenName = typedName || (chosen ? nameOf(chosen) : "");
  const suggestion = t.ruleId !== "user.manual" && device.db ? suggestFromMemory(device.db, t.id) : null;
  const save = () =>
    run(async () => {
      if (!chosen) return;
      // Other investment with a name you typed becomes your own investment category, ready to pick next time
      const key = (typedName ? await ensureInvestmentCategory(device.env!, typedName) : null) ?? chosen;
      const saved = key === BILL ? cardBillCategory(device.db!, t.id) : key;
      const r = await correctLabel(device.env!, t.id, key, { remember });
      const list = LIST_WORDS[listOf(t.direction, saved.split(".")[0]!, "user", `cat:${saved}`, "user.manual")];
      setPick(false);
      setChosen(null);
      setOwnName("");
      device.refresh();
      const parts = [`Saved as ${chosenName}. It now shows in ${list} in Activity${saved.startsWith("own_move.credit") ? " and is not counted as spent, because the purchases on the card are" : ""}`];
      if (remember && r.relabelled > 0) parts.push(`${r.relabelled} earlier ${r.relabelled === 1 ? "payment" : "payments"} ${autopay ? "of the same amount" : `to ${t.payee}`} ${r.relabelled === 1 ? "was" : "were"} labelled the same way`);
      if (r.learned > 0) parts.push(`the app learned from it and labelled ${r.learned} more waiting for a label`);
      setNote(parts.join(", "));
    });
  const saveNotes = () =>
    run(async () => {
      const r = await saveNote({ db: device.db!, engine: device.engine! }, t.id, notes ?? "");
      setNotes(null);
      device.refresh();
      const parts = ["Note saved. The app learns from it"];
      if (r.category) parts.push(`it matched an earlier note, so this is now ${nameOf(r.category)}`);
      if (r.learned > 0) parts.push(`${r.learned} more payments waiting for a label were labelled from it`);
      setNote(parts.join(", "));
    });
  const look = categoryLook(t.categoryName ?? "", t.direction === "credit");
  const groups = [...new Set(options?.map((o) => o.group) ?? [])];

  return (
    <SubScreen title={t.payee} back={back}>
      <Hero label={t.categoryName ?? "Not labelled yet"} value={amountOf(t.list, t.amountPaise)} sub={`${formatDay(t.day, true)} at ${t.time}`} side={<IconTile icon={look.icon} tone={look.tone} size={56} />}>
        {t.account ? <HeroChip text={`${CHOICES[kindNow(t)].name} · ${t.mode} · ${t.account}`} /> : <HeroChip text={`${CHOICES[kindNow(t)].name} · ${t.mode}`} />}
      </Hero>
      {t.needsReview ? <InfoBanner tone="warning" text="The app is not sure about this one. Choose a category below" /> : null}
      {note ? <InfoBanner tone="success" text={note} /> : null}
      {t.notPayment ? <InfoBanner tone="info" text="Not a payment. It is not counted anywhere" /> : null}
      <PayeeName key={`payee-${t.id}`} t={t} />
      <CountIn key={t.id} t={t} />
      {kindNow(t) === "bill" && !t.duplicateOf && !t.notPayment ? <CountBill spent={t.list === "expenses" || t.pairedWith?.counted === true} there={t.pairedWith?.counted === true} onChange={(spent) => void run(async () => { await countCardBill({ db: device.db!, engine: device.engine! }, t.id, spent); setNote(spent ? "The card bill is counted as spent" : "The card bill is not counted"); device.refresh(); })} /> : null}
      <SectionHeader title="How it was labelled" />
      <Card>
        <View className="flex-row items-center gap-4">
          {t.confidence !== null ? <ShareRing pct={Math.round(t.confidence * 100)} tone={t.confidence >= 0.9 ? "success" : t.confidence >= 0.7 ? "primary" : "warning"} size={58} /> : <IconTile icon="help" tone="neutral" size={56} />}
          <View className="flex-1">
            <Text variant="label-sm" className="text-on-surface-variant">
              Labelled by
            </Text>
            <Text variant="title-md">{t.labelledBy}</Text>
            <Text variant="body-sm" className="text-on-surface-variant">
              {t.ruleId === "memory.note" ? "Same as a note you wrote before" : t.ruleId === "memory.nearest" ? "Like earlier payments you labelled" : t.ruleId ? `Rule ${t.ruleId}` : "No rule matched"}
              {t.confidence !== null ? `, ${Math.round(t.confidence * 100)} percent sure` : ""}
            </Text>
          </View>
        </View>
      </Card>
      <SectionHeader title="Details" />
      <Card>
        <Line label="Category" value={t.categoryName ?? "Not labelled yet"} />
        {t.account ? <Line label="Account" value={t.account} /> : null}
        <Line label="How it was paid" value={t.mode} />
        {t.codes.length > 0 ? <Line label="Bank codes" value={t.codes.join(", ")} /> : null}
        {t.sources.length > 0 ? <Line label="Seen in" value={t.sources.join(" and ")} /> : null}
        {t.balancePaise !== null ? <Line label="Balance after" value={formatINR(t.balancePaise)} /> : null}
      </Card>
      {t.origins.length > 0 ? (
        <Card>
          <Text variant="title-md">{t.origins.length > 1 ? `Read from ${t.origins.length} sources` : "Where this came from"}</Text>
          {t.origins.length > 1 ? (
            <Text variant="body-sm" className="mt-1 text-on-surface-variant">
              The same payment was reported more than once, so these were joined into one
            </Text>
          ) : null}
          {t.origins.map((o, i) => (
            <View key={i} className={`py-2 ${i > 0 ? "mt-2 border-t border-outline-variant" : ""}`}>
              <Line label="Source" value={o.kind} />
              {o.message ? (
                <>
                  <Line label="Sent by" value={o.message.bank ? `${o.message.bank} (${o.message.sender})` : o.message.sender} />
                  <Line label="Received" value={`${formatDay(o.message.day, true)} at ${o.message.time}`} />
                  <View className="mt-2 rounded-lg bg-surface-container-high p-3">
                    <Text variant="body-md" selectable>
                      {o.message.text}
                    </Text>
                  </View>
                </>
              ) : o.kind === "Bank message" ? (
                <Text variant="body-sm" className="mt-1 text-on-surface-variant">
                  The message text is kept only on the phone that read it. Open this payment there to see it
                </Text>
              ) : null}
            </View>
          ))}
        </Card>
      ) : null}
      {t.duplicateOf ? null : <NotPayment id={t.id} on={t.notPayment} onChange={() => setNote(null)} />}
      <MoveSide t={t} from={`/transaction?id=${encodeURIComponent(t.id)}${from ? `&from=${encodeURIComponent(from)}` : ""}`} onPick={(act, name) => { if (!busy) void run(async () => { await act({ db: device.db!, engine: device.engine! }); setNote(`Linked with ${name}`); device.refresh(); }); }} />
      {t.pairedWith ? (
        <Card>
          <Text variant="title-md">{t.pairedWith.counted ? "Paid from your own account" : "Moved between your own accounts"}</Text>
          <Text variant="body-md" className="mt-1 text-on-surface-variant">
            {t.direction === "debit" ? "Received in" : "Sent from"} {t.pairedWith.account ?? "another account of yours"} on {formatDay(t.pairedWith.day, true)}. {t.pairedWith.counted ? "The bill is counted once, on that payment." : "This is not spending and not income."}{t.pairedWith.named ? " You named this account. When its bank reports the money too, it is joined and not counted twice." : ""}
          </Text>
          <View className="mt-3 self-start">
            <SecondaryButton
              label="Not my own account"
              onPress={() => void run(async () => { await unpairOwnMove({ db: device.db!, engine: device.engine! }, t.id); setNote("Both sides are back as normal transactions"); device.refresh(); })}
            />
          </View>
        </Card>
      ) : null}
      {t.duplicateOf ? (
        <Card>
          <Text variant="title-md">Marked as a duplicate</Text>
          <Text variant="body-md" className="mt-1 text-on-surface-variant">
            This is a copy of the payment to {t.duplicateOf.payee} on {formatDay(t.duplicateOf.day, true)}. It is kept here but not counted, so that payment counts once.
          </Text>
          <View className="mt-3 flex-row gap-3">
            <SecondaryButton label="See the original" onPress={() => router.push({ pathname: "/transaction", params: { id: t.duplicateOf!.id } })} />
            <SecondaryButton label="Not a duplicate" onPress={() => void run(async () => { await unmarkDuplicate({ db: device.db!, engine: device.engine! }, t.id); setNote("It counts again"); device.refresh(); })} />
          </View>
        </Card>
      ) : null}
      {t.duplicates.length > 0 ? (
        <Card>
          <Text variant="title-md">{t.duplicates.length === 1 ? "1 copy is hidden" : `${t.duplicates.length} copies are hidden`}</Text>
          <Text variant="body-md" className="mt-1 text-on-surface-variant">
            The same payment was seen again. Only this record counts.
          </Text>
          {t.duplicates.map((d) => (
            <View key={d.id} className="mt-2 min-h-[44px] flex-row items-center justify-between">
              <Text variant="body-md">
                {formatDay(d.day, true)} at {d.time}
              </Text>
              <SecondaryButton label="Not a duplicate" onPress={() => void run(async () => { await unmarkDuplicate({ db: device.db!, engine: device.engine! }, d.id); setNote("It counts again"); device.refresh(); })} />
            </View>
          ))}
        </Card>
      ) : null}
      {!t.duplicateOf && !t.notPayment && maybeSame && maybeSame.length > 0 ? (
        <Card>
          <Text variant="title-md">Seen twice?</Text>
          <Text variant="body-md" className="mt-1 text-on-surface-variant">
            These have the same amount on the same account, close in time. If it is one payment reported twice, mark this one as the copy so it counts once.
          </Text>
          {maybeSame.map((c) => (
            <View key={c.id} className="mt-3 gap-2 border-t border-outline-variant pt-3">
              <Text variant="body-md">
                {c.payee}, {formatDay(c.day, true)} at {c.time}
                {c.sources.length > 0 ? ` (${c.sources.map((x) => SOURCE_NAME[x] ?? x).join(" and ")})` : ""}
              </Text>
              <View className="self-start">
                <SecondaryButton label="Mark this as its duplicate" onPress={() => void run(async () => { await markDuplicate({ db: device.db!, engine: device.engine! }, t.id, c.id); setNote("Marked as a duplicate. It no longer counts"); device.refresh(); })} />
              </View>
            </View>
          ))}
        </Card>
      ) : null}
      {t.notPayment ? null : <PrimaryButton label={t.categoryName ? "Change category" : "Choose a category"} onPress={() => setPick(true)} />}
      <FormError message={error} />
      <Card>
        <TextField label="Notes" value={notes ?? t.notes} onChangeText={setNotes} multiline placeholder="Add a note" />
        <View className="mt-2 self-start">
          <SecondaryButton
            label="Save note"
            disabled={notes === null || notes === t.notes}
            onPress={() => void saveNotes()}
          />
        </View>
      </Card>
      <Sheet visible={pick} title="Choose a category" onClose={() => setPick(false)}>
        {suggestion && suggestion.category !== t.categoryKey && nameOf(suggestion.category) ? (
          <InfoBanner tone="info" text={`From what you taught it, this looks like ${nameOf(suggestion.category)}. Tap it below to use it`} />
        ) : null}
        <ToggleRow icon="sync" title={autopay ? "Remember for this automatic debit" : `Remember for ${t.payee}`} sub={autopay ? `The bank does not say who it goes to. Every debit of ${formatINR(t.amountPaise)} from this account gets the same label, other amounts do not` : "Label this and every other payment to this payee the same way"} value={remember} onChange={setRemember} />
        {groups.map((g) => (
          <View key={g} className="py-1">
            <Text variant="label-md" className="text-on-surface-variant">
              {g}
            </Text>
            <View className="flex-row flex-wrap gap-2 py-1">
              {options!.filter((o) => o.group === g && o.key !== BILL_MOVE).map((o) => (
                <Pressable key={o.key} accessibilityRole="button" accessibilityState={{ selected: chosen === o.key }} onPress={() => setChosen(o.key)} className={`min-h-[44px] justify-center rounded-full px-4 ${chosen === o.key ? "bg-primary-container" : "bg-surface-container-high"}`}>
                  <Text variant="label-lg" className="text-primary">
                    {o.name}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        ))}
        {chosen ? (
          <View className="gap-3 pt-3">
            {chosen === OTHER_INVESTMENT ? (
              <TextField
                label="Name of the investment (optional)"
                value={ownName}
                onChangeText={(v) => setOwnName(v.slice(0, MAX_CATEGORY_NAME))}
                placeholder="For example Sukanya Samriddhi or chit fund"
                autoComplete="off"
              />
            ) : null}
            <InfoBanner
              tone="info"
              text={
                preview
                  ? `This will label this payment ${chosenName}, and make a rule: ${preview.willChange} other ${preview.willChange === 1 ? "payment" : "payments"} ${preview.autopay ? "of the same amount from this account" : `to ${preview.payee ?? "this payee"}`} will change${preview.stay > 0 ? `, ${preview.stay} you labelled yourself will stay` : ""}. Future ones will follow it`
                  : `This will label only this payment ${chosenName}`
              }
            />
            <FormError message={error} />
            <PrimaryButton label="Save label" onPress={() => void save()} />
          </View>
        ) : null}
      </Sheet>
    </SubScreen>
  );
}
