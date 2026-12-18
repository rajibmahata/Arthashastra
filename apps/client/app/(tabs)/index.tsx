import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { reportMonthFor } from "@arthashastra/core/src/insights/index";
import { homeView, monthOf, shiftMonth, type FlowGroup } from "@arthashastra/core/src/views/index";
import { dismissSuggestion, needsAndWants, setWantsTarget, suggestionsFor } from "@arthashastra/core/src/agents/savings";
import { categoryDetail, categorySpend, dailySpend, dayDetail } from "@arthashastra/core/src/views/spend";
import { findUnusual, markFine } from "@arthashastra/core/src/agents/unusual";
import { istDay } from "@arthashastra/core/src/agents/ledger";
import { AgentCard, BiggestDays, CategoryBars, Card, DailyBars, DueRow, EmptyState, FormError, MoneyFlowBar, MonthSwitcher, NeedsWantsBar, PrimaryButton, SecondaryButton, Sheet, TabScreen, TargetBar, Text, TextField, Money, type Segment, type SegmentTone } from "../../components";
import { useAction } from "../../lib/account";
import { useDevice, useView } from "../../lib/device";
import { formatDay, formatINR, percent } from "../../lib/format";
import { splitPercent } from "../../lib/split";

const LABEL: Record<FlowGroup, { flow: string; tone: SegmentTone }> = {
  fixed: { flow: "Fixed costs", tone: "primary" },
  investments: { flow: "Investments", tone: "tertiary" },
  daily: { flow: "Food and daily", tone: "secondary" },
  lifestyle: { flow: "Shopping and fun", tone: "warning" },
  transfers: { flow: "Transfers", tone: "outline" },
  other: { flow: "Other", tone: "neutral" },
};
const ORDER: FlowGroup[] = ["fixed", "investments", "daily", "lifestyle", "transfers", "other"];

const ICON = { emi: "real_estate_agent", subscription: "subscriptions", bill: "bolt" } as const;

export default function Home() {
  const router = useRouter();
  const device = useDevice();
  const current = monthOf(new Date(device.now()).toISOString());
  const [month, setMonth] = useState(current);
  const { data: h } = useView((db, now) => homeView(db, month, now), [month]);
  const { data: daily } = useView((db, now) => dailySpend(db, month, now), [month]);
  const { data: cats } = useView((db) => categorySpend(db, month), [month]);
  const { data: nw } = useView((db) => needsAndWants(db, month), [month]);
  const { data: tips } = useView((db, now) => suggestionsFor(db, month, now), [month]);
  const [settingTarget, setSettingTarget] = useState(false);
  const [targetText, setTargetText] = useState("");
  const { error: targetError, setError: setTargetError, run } = useAction();
  const [pickedDay, setPickedDay] = useState<string | null>(null);
  const [pickedCategory, setPickedCategory] = useState<{ key: string | null } | null>(null);
  const { data: unusual } = useView((db, now) => findUnusual(db, now));
  const { data: catDetail } = useView((db) => (pickedCategory ? categoryDetail(db, month, pickedCategory.key) : null), [pickedCategory, month]);
  const { data: detail } = useView((db) => (pickedDay ? dayDetail(db, pickedDay) : null), [pickedDay]);

  const segments: Segment[] = [];
  if (h) {
    const parts = [...ORDER.map((g) => h.groups[g]), Math.max(0, h.leftPaise)];
    const pct = splitPercent(parts);
    ORDER.forEach((g, i) => {
      if (h.groups[g] > 0) segments.push({ ...LABEL[g], paise: h.groups[g], pct: pct[i] ?? 0 });
    });
    if (h.leftPaise > 0) segments.push({ flow: "Left over", paise: h.leftPaise, pct: pct[ORDER.length] ?? 0, tone: "success" });
  }
  const saved = h && h.incomePaise > 0 ? percent(Math.max(0, h.leftPaise), h.incomePaise) : null;

  return (
    <TabScreen title="Home">
      {h?.empty ? (
        <EmptyState icon="account_balance_wallet" title="No money moves yet" text="Add a bank statement or let the Android app read your bank messages. Everything stays on your devices.">
          <PrimaryButton label="Add a source" onPress={() => router.push("/sources")} />
        </EmptyState>
      ) : h ? (
        <>
          <MonthSwitcher month={month} onPrev={() => setMonth(shiftMonth(month, -1))} onNext={() => setMonth(shiftMonth(month, 1))} canNext={month < current} />
          <Card>
            <View className="flex-row items-start justify-between">
              <View>
                <Text variant="label-md" className="text-on-surface-variant">
                  Spent this month
                </Text>
                <Money text={formatINR(h.spentPaise)} variant="display-lg-mobile" />
              </View>
              {saved !== null ? (
                <Text variant="label-md" className="rounded-full bg-success-container px-3 py-1 text-on-success-container">
                  Saved {saved}%
                </Text>
              ) : null}
            </View>
            <View className="mt-3 flex-row gap-3">
              <View className="flex-1 rounded-md bg-surface-container-low px-3 py-2">
                <Text variant="label-sm" className="text-on-surface-variant">
                  Income
                </Text>
                <Money text={formatINR(h.incomePaise, { compact: true })} variant="title-md" />
              </View>
              <View className="flex-1 rounded-md bg-surface-container-low px-3 py-2">
                <Text variant="label-sm" className="text-on-surface-variant">
                  {h.leftPaise >= 0 ? "Left to spend" : "Over income by"}
                </Text>
                <Money text={formatINR(Math.abs(h.leftPaise), { compact: true })} variant="title-md" />
              </View>
            </View>
            <View className="mt-4">
              <MoneyFlowBar segments={segments} />
            </View>
            {h.movedPaise > 0 ? (
              <View className="mt-2 flex-row items-center justify-between px-1">
                <Text variant="body-md" className="text-on-surface-variant">
                  Moved between your accounts
                </Text>
                <Money text={formatINR(h.movedPaise)} variant="body-md" />
              </View>
            ) : null}
          </Card>
          <View className="flex-row gap-3">
            <View className="flex-1">
              <PrimaryButton label="Add cash spend" icon="add" onPress={() => router.push("/cash")} />
            </View>
            <View className="flex-1">
              <SecondaryButton label="Upload statement" onPress={() => router.push({ pathname: "/upload", params: { kind: "statement" } })} />
            </View>
          </View>
          {unusual && unusual.length > 0 ? (
            <>
              <Text variant="title-lg" accessibilityRole="header">
                Worth a look
              </Text>
              {unusual.map((u) => (
                <Card key={u.id}>
                  <View className="flex-row items-start justify-between">
                    <View className="flex-1 pr-2">
                      <Text variant="title-md">{u.payee ?? "Unknown payee"}</Text>
                      <Text variant="body-sm" className="text-on-surface-variant">
                        {formatDay(u.occurredAt)}
                      </Text>
                    </View>
                    <Money text={formatINR(u.amountPaise)} variant="title-md" />
                  </View>
                  {u.reasons.map((r) => (
                    <Text key={r.kind} variant="body-md" className="mt-1">
                      {r.text.replace(/\bRs /g, "₹")}
                    </Text>
                  ))}
                  <View className="mt-2 flex-row gap-3">
                    <SecondaryButton label="See the payment" onPress={() => router.push({ pathname: "/transaction", params: { id: u.id, from: "/(tabs)" } })} />
                    <SecondaryButton label="This is fine" onPress={() => void run(async () => { await markFine({ db: device.db!, engine: device.engine! }, u.id); device.refresh(); })} />
                  </View>
                </Card>
              ))}
              <Text variant="body-sm" className="text-on-surface-variant">
                These look different from your usual pattern. That does not mean something is wrong. If a payment is not yours, contact your bank straight away.
              </Text>
            </>
          ) : null}
          {daily && daily.totalPaise > 0 ? (
            <>
              <Text variant="title-lg" accessibilityRole="header">
                Daily spend
              </Text>
              <Card>
                <DailyBars data={daily} onPick={setPickedDay} selected={pickedDay} today={istDay(new Date(device.now()).toISOString())} />
                <BiggestDays data={daily} onPick={setPickedDay} />
              </Card>
            </>
          ) : null}
          {cats && cats.length > 0 ? (
            <>
              <Text variant="title-lg" accessibilityRole="header">
                Where it went
              </Text>
              <Card>
                <CategoryBars items={cats} onPick={(key) => setPickedCategory({ key })} />
              </Card>
            </>
          ) : null}
          {nw ? (
            <>
              <Text variant="title-lg" accessibilityRole="header">
                Needs and wants
              </Text>
              <Card>
                {nw.incomePaise > 0 ? (
                <NeedsWantsBar
                  parts={[
                    { label: "Needs", pct: nw.needsPct, tone: "bg-primary" },
                    { label: "Wants", pct: nw.wantsPct, tone: "bg-warning" },
                    { label: "Sent to people", pct: nw.peoplePct, tone: "bg-secondary" },
                    { label: "Other", pct: nw.otherPct, tone: "bg-outline" },
                    { label: "Investing", pct: nw.investingPct, tone: "bg-tertiary" },
                    { label: "Left", pct: nw.leftPct, tone: "bg-success" },
                  ]}
                />
                ) : null}
                {nw.incomePaise === 0 ? (
                  <Text variant="body-sm" className="mt-2 text-on-surface-variant">
                    No income is recorded this month yet, so shares are not shown. Amounts: wants {formatINR(nw.wantsPaise)}, needs {formatINR(nw.needsPaise)}.
                  </Text>
                ) : nw.overspent ? (
                  <Text variant="body-sm" className="mt-2 text-error">
                    You spent {formatINR(Math.abs(nw.leftPaise))} more than you earned this month.
                  </Text>
                ) : null}
                <View className="mt-4 gap-2">
                  {nw.targetPaise !== null && nw.targetUsedPct !== null ? (
                    <>
                      <View className="flex-row items-center justify-between">
                        <Text variant="body-md">Limit for wants</Text>
                        <Money text={`${formatINR(nw.wantsPaise)} of ${formatINR(nw.targetPaise)}`} variant="label-lg" />
                      </View>
                      <TargetBar usedPct={nw.targetUsedPct} />
                      <Text variant="body-sm" className="text-on-surface-variant">
                        {nw.overTargetPaise > 0 ? `${formatINR(nw.overTargetPaise)} over your limit` : `${formatINR(nw.targetPaise - nw.wantsPaise)} still free this month`}
                      </Text>
                    </>
                  ) : (
                    <Text variant="body-sm" className="text-on-surface-variant">
                      Set a monthly limit for wants (eating out, shopping, travel, fun and subscriptions) and watch it here.
                    </Text>
                  )}
                  <View className="self-start">
                    <SecondaryButton
                      label={nw.targetPaise !== null ? "Change limit" : "Set a limit"}
                      onPress={() => {
                        setTargetText(nw.targetPaise !== null ? String(Math.round(nw.targetPaise / 100)) : "");
                        setTargetError(null);
                        setSettingTarget(true);
                      }}
                    />
                  </View>
                </View>
              </Card>
            </>
          ) : null}
          {tips && tips.length > 0 ? (
            <>
              <Text variant="title-lg" accessibilityRole="header">
                Could you cut this?
              </Text>
              {tips.map((t) => (
                <Card key={t.id}>
                  <Text variant="title-md">{t.title}</Text>
                  <Text variant="body-md" className="mt-1 text-on-surface-variant">
                    {t.detail}
                  </Text>
                  <Text variant="body-sm" className="mt-1 text-on-surface-variant">
                    Worked out from {t.basedOn} {t.basedOn === 1 ? "payment" : "payments"} this month
                  </Text>
                  <View className="mt-2 self-start">
                    <SecondaryButton label="I need this, hide it" onPress={() => void run(async () => { await dismissSuggestion({ db: device.db!, engine: device.engine! }, t.id); device.refresh(); })} />
                  </View>
                </Card>
              ))}
            </>
          ) : null}
          {h.insights.length > 0 ? <AgentCard insights={h.insights} onReview={h.needsReview > 0 ? () => router.push({ pathname: "/activity", params: { filter: "review" } }) : undefined} /> : null}
          <Pressable accessibilityRole="link" onPress={() => router.push({ pathname: "/report", params: { month: reportMonthFor(device.now()) } })} className="min-h-[44px] justify-center">
            <Text variant="label-lg" className="text-primary">
              See your monthly report
            </Text>
          </Pressable>
          <View className="flex-row items-center justify-between">
            <Text variant="title-lg" accessibilityRole="header">
              Due soon
            </Text>
            <Pressable accessibilityRole="link" accessibilityLabel="View radar" onPress={() => router.push("/recurring")} className="min-h-[44px] justify-center">
              <Text variant="label-lg" className="text-primary">
                View radar
              </Text>
            </Pressable>
          </View>
          <Card>
            {h.dues.length === 0 ? (
              <Text variant="body-md" className="py-2 text-on-surface-variant">
                Nothing due in the next 2 weeks.
              </Text>
            ) : (
              h.dues.map((d) => <DueRow key={d.id} name={d.name} sub={d.accountLast4 ? `xx${d.accountLast4}` : undefined} amountPaise={d.amountPaise} daysUntil={d.daysUntil} icon={ICON[d.kind as keyof typeof ICON] ?? "event_repeat"} tone={d.daysUntil < 0 ? "bad" : "neutral"} />)
            )}
          </Card>
        </>
      ) : null}
      <Sheet visible={settingTarget} title="Monthly limit for wants" onClose={() => setSettingTarget(false)}>
        <View className="gap-3">
          <Text variant="body-md" className="text-on-surface-variant">
            Wants are eating out, shopping, travel, fun and subscriptions. Needs such as rent, bills, EMIs and groceries do not count against it, and neither does money sent to people.
          </Text>
          <TextField label="Amount in rupees" value={targetText} onChangeText={(v) => setTargetText(v.replace(/\D/g, "").slice(0, 9))} keyboardType="number-pad" placeholder="15000" />
          <FormError message={targetError} />
          <PrimaryButton
            label="Save limit"
            onPress={() =>
              void run(async () => {
                const rupees = Number(targetText);
                if (!Number.isInteger(rupees) || rupees <= 0) return void setTargetError("Enter an amount in whole rupees above zero");
                await setWantsTarget({ db: device.db!, engine: device.engine! }, rupees * 100);
                setSettingTarget(false);
                device.refresh();
              })
            }
          />
          {nw?.targetPaise !== null ? (
            <SecondaryButton label="Remove the limit" onPress={() => void run(async () => { await setWantsTarget({ db: device.db!, engine: device.engine! }, null); setSettingTarget(false); device.refresh(); })} />
          ) : null}
        </View>
      </Sheet>
      <Sheet visible={pickedCategory !== null} title={catDetail?.name ?? ""} onClose={() => setPickedCategory(null)}>
        {catDetail ? (
          <View className="gap-3">
            <View className="flex-row items-center justify-between">
              <Text variant="body-md" className="text-on-surface-variant">
                {catDetail.items.length} {catDetail.items.length === 1 ? "payment" : "payments"} this month
              </Text>
              <Money text={formatINR(catDetail.totalPaise)} variant="title-lg" />
            </View>
            {catDetail.items.map((i) => (
              <Pressable
                key={i.id}
                accessibilityRole="button"
                onPress={() => {
                  setPickedCategory(null);
                  router.push({ pathname: "/transaction", params: { id: i.id, from: "/(tabs)" } });
                }}
                className="min-h-[44px] flex-row items-center justify-between border-t border-outline-variant pt-2"
              >
                <View className="flex-1 pr-2">
                  <Text variant="body-md">{i.payee}</Text>
                  <Text variant="body-sm" className="text-on-surface-variant">
                    {formatDay(i.day)} {i.time}
                    {i.accountLast4 ? ` · xx${i.accountLast4}` : ""}
                  </Text>
                </View>
                <Money text={formatINR(i.amountPaise)} variant="title-md" />
              </Pressable>
            ))}
            <SecondaryButton label="Close" onPress={() => setPickedCategory(null)} />
          </View>
        ) : null}
      </Sheet>
      <Sheet visible={pickedDay !== null} title={pickedDay ? formatDay(pickedDay, true) : ""} onClose={() => setPickedDay(null)}>
        {detail ? (
          <View className="gap-3">
            <View className="flex-row items-center justify-between">
              <Text variant="body-md" className="text-on-surface-variant">
                Spent this day
              </Text>
              <Money text={formatINR(detail.totalPaise)} variant="title-lg" />
            </View>
            {detail.items.length === 0 ? (
              <Text variant="body-md" className="text-on-surface-variant">
                Nothing was spent on this day.
              </Text>
            ) : (
              <>
                {detail.categories.map((c) => (
                  <View key={c.name} className="flex-row items-center justify-between">
                    <Text variant="body-sm" className="text-on-surface-variant">
                      {c.name}
                    </Text>
                    <Money text={formatINR(c.paise)} variant="body-md" />
                  </View>
                ))}
                {detail.items.map((i) => (
                  <Pressable
                    key={i.id}
                    accessibilityRole="button"
                    onPress={() => {
                      setPickedDay(null);
                      router.push({ pathname: "/transaction", params: { id: i.id, from: "/(tabs)" } });
                    }}
                    className="min-h-[44px] flex-row items-center justify-between border-t border-outline-variant pt-2"
                  >
                    <View className="flex-1 pr-2">
                      <Text variant="body-md">{i.payee}</Text>
                      <Text variant="body-sm" className="text-on-surface-variant">
                        {i.time} · {i.categoryLabel}
                        {i.accountLast4 ? ` · xx${i.accountLast4}` : ""}
                      </Text>
                    </View>
                    <Money text={formatINR(i.amountPaise)} variant="title-md" />
                  </Pressable>
                ))}
              </>
            )}
            <SecondaryButton label="Close" onPress={() => setPickedDay(null)} />
          </View>
        ) : null}
      </Sheet>
    </TabScreen>
  );
}
