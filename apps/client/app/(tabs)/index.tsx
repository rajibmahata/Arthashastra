import { useRouter } from "expo-router";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { reportMonthFor } from "@arthashastra/core/src/insights/index";
import { homeView, monthOf, shiftMonth, upcomingDues, type FlowGroup } from "@arthashastra/core/src/views/index";
import { dismissSuggestion, needsAndWants, setWantsTarget, suggestionsFor } from "@arthashastra/core/src/agents/savings";
import { categoryDetail, categorySpend, dailySpend, dayDetail } from "@arthashastra/core/src/views/spend";
import { findUnusual, markFine } from "@arthashastra/core/src/agents/unusual";
import { istDay } from "@arthashastra/core/src/agents/ledger";
import { BiggestDays, CategoryBars, CategoryTiles, Card, ChipButton, DailyBars, DueRow, EmptyState, FormError, HeroCard, InsightCard, InsightRow, MonthSwitcher, NeedsWantsBar, PrimaryButton, QuickActions, SavingsCard, SecondaryButton, Sheet, TabScreen, TargetBar, Text, TextField, Money, WeekStrip, type Segment, type SegmentTone } from "../../components";
import { useAction } from "../../lib/account";
import { useDevice, useView } from "../../lib/device";
import { formatDay, formatINR, formatMonth } from "../../lib/format";
import { monthPace, savingsChange, weekAhead } from "../../lib/home";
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
  const { data: h, loading } = useView((db, now) => homeView(db, month, now), [month]);
  const { data: daily } = useView((db, now) => dailySpend(db, month, now), [month]);
  const { data: cats } = useView((db) => categorySpend(db, month), [month]);
  const { data: nw } = useView((db) => needsAndWants(db, month), [month]);
  const { data: tips } = useView((db, now) => suggestionsFor(db, month, now), [month]);
  const { data: before } = useView((db, now) => homeView(db, shiftMonth(month, -1), now), [month]);
  const { data: week } = useView((db, now) => {
    const day = istDay(new Date(now).toISOString());
    return weekAhead(day, upcomingDues(db, day, 6).map((d) => d.dueOn));
  });
  const [allCats, setAllCats] = useState(false);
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
  const today = istDay(new Date(device.now()).toISOString());
  const pace = monthPace({ month, today, incomePaise: h?.incomePaise ?? 0, spentPaise: h?.spentPaise ?? 0 });
  const saving = h ? savingsChange(h, before ?? null) : { savedPct: null, changePoints: null };
  const spotted = (unusual?.length ?? 0) + (h?.insights.length ?? 0) + (tips?.length ?? 0);

  return (
    <TabScreen title="Home" loading={loading && !h}>
      {h?.empty ? (
        <EmptyState icon="account_balance_wallet" title="No money moves yet" text="Add a bank statement or let the Android app read your bank messages. Everything stays on your devices.">
          <PrimaryButton label="Add a source" onPress={() => router.push("/sources")} />
        </EmptyState>
      ) : h ? (
        <>
          <MonthSwitcher month={month} onPrev={() => setMonth(shiftMonth(month, -1))} onNext={() => setMonth(shiftMonth(month, 1))} canNext={month < current} />
          <HeroCard leftPaise={h.leftPaise} incomePaise={h.incomePaise} spentPaise={h.spentPaise} investedPaise={h.groups.investments} pace={pace} segments={segments}>
            {h.movedPaise > 0 ? (
              <View className="flex-row items-center justify-between">
                <Text variant="body-sm" className="text-on-primary-container">
                  Moved between your accounts
                </Text>
                <Money text={formatINR(h.movedPaise)} variant="body-md" className="text-on-primary-container" />
              </View>
            ) : null}
          </HeroCard>
          <QuickActions
            actions={[
              { label: "Add cash", icon: "add", tone: "primary", onPress: () => router.push("/cash") },
              { label: "Upload", icon: "upload_file", tone: "primary", onPress: () => router.push({ pathname: "/upload", params: { kind: "statement" } }) },
              { label: "Review", icon: "check_circle", tone: "alert", badge: h.needsReview, onPress: () => router.push({ pathname: "/activity", params: { filter: "review" } }) },
              { label: "Ask", icon: "auto_awesome", tone: "warning", onPress: () => router.navigate("/ask") },
            ]}
          />
          <View className="flex-row flex-wrap items-center gap-2">
            <Text variant="label-md" className="text-on-surface-variant">
              See all
            </Text>
            <ChipButton label="Expenses" onPress={() => router.push({ pathname: "/activity", params: { filter: "spending" } })} />
            <ChipButton label="Income" onPress={() => router.push({ pathname: "/activity", params: { filter: "income" } })} />
            <ChipButton label="Investments" onPress={() => router.push({ pathname: "/activity", params: { filter: "investments" } })} />
          </View>
          {spotted > 0 ? (
            <>
              <View className="flex-row items-center justify-between">
                <Text variant="title-lg" accessibilityRole="header">
                  Agent spotted
                </Text>
                <Text variant="label-md" className="rounded-full bg-secondary-container px-3 py-1 text-on-secondary-container">
                  {spotted} to look at
                </Text>
              </View>
              <InsightRow>
                {(unusual ?? []).map((u) => (
                  <InsightCard key={u.id} icon="warning" tone="alert" title={u.payee ?? "Unknown payee"} amount={formatINR(u.amountPaise)} text={u.reasons.map((r) => r.text.replace(/\bRs /g, "₹")).join(" ")} note={formatDay(u.occurredAt)}>
                    <ChipButton solid label="See it" onPress={() => router.push({ pathname: "/transaction", params: { id: u.id, from: "/(tabs)" } })} />
                    <ChipButton label="This is fine" onPress={() => void run(async () => { await markFine({ db: device.db!, engine: device.engine! }, u.id); device.refresh(); })} />
                  </InsightCard>
                ))}
                {h.insights.map((text, i) => (
                  <InsightCard key={text} icon="auto_awesome" tone="info" title={text}>
                    {i === 0 && h.needsReview > 0 ? <ChipButton solid label="Review" onPress={() => router.push({ pathname: "/activity", params: { filter: "review" } })} /> : null}
                  </InsightCard>
                ))}
                {(tips ?? []).map((t) => (
                  <InsightCard key={t.id} icon="lightbulb" tone="warning" title={t.title} text={t.detail} note={`Worked out from ${t.basedOn} ${t.basedOn === 1 ? "payment" : "payments"} this month`}>
                    <ChipButton label="I need this, hide it" onPress={() => void run(async () => { await dismissSuggestion({ db: device.db!, engine: device.engine! }, t.id); device.refresh(); })} />
                  </InsightCard>
                ))}
              </InsightRow>
              {unusual && unusual.length > 0 ? (
                <Text variant="body-sm" className="text-on-surface-variant">
                  Payments marked here look different from your usual pattern. That does not mean something is wrong. If a payment is not yours, contact your bank straight away.
                </Text>
              ) : null}
            </>
          ) : null}
          {cats && cats.length > 0 ? (
            <>
              <View className="flex-row items-center justify-between">
                <Text variant="title-lg" accessibilityRole="header">
                  Where it went
                </Text>
                <Pressable accessibilityRole="button" onPress={() => setAllCats((v) => !v)} className="min-h-[44px] justify-center">
                  <Text variant="label-lg" className="text-primary">
                    {allCats ? "Show tiles" : "All categories"}
                  </Text>
                </Pressable>
              </View>
              {allCats ? (
                <Card>
                  <CategoryBars items={cats} onPick={(key) => setPickedCategory({ key })} />
                </Card>
              ) : (
                <CategoryTiles items={cats} onPick={(key) => setPickedCategory({ key })} />
              )}
            </>
          ) : null}
          {daily && daily.totalPaise > 0 ? (
            <>
              <Text variant="title-lg" accessibilityRole="header">
                Daily spend
              </Text>
              <Card>
                <DailyBars data={daily} onPick={setPickedDay} selected={pickedDay} today={today} />
                <BiggestDays data={daily} onPick={setPickedDay} />
              </Card>
            </>
          ) : null}
          {saving.savedPct !== null ? <SavingsCard savedPct={saving.savedPct} leftPaise={h.leftPaise} changePoints={saving.changePoints} previousMonth={formatMonth(shiftMonth(month, -1)).split(" ")[0]!} /> : null}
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
          <View className="flex-row items-center justify-between">
            <Text variant="title-lg" accessibilityRole="header">
              {month === current ? "Next 7 days" : "Due soon"}
            </Text>
            <Pressable accessibilityRole="link" accessibilityLabel="View radar" onPress={() => router.push("/recurring")} className="min-h-[44px] justify-center">
              <Text variant="label-lg" className="text-primary">
                View radar
              </Text>
            </Pressable>
          </View>
          {month === current && week ? <WeekStrip days={week} /> : null}
          <Card>
            {h.dues.length === 0 ? (
              <Text variant="body-md" className="py-2 text-on-surface-variant">
                Nothing due in the next 2 weeks.
              </Text>
            ) : (
              h.dues.map((d) => <DueRow key={d.id} name={d.name} sub={d.accountLast4 ? `xx${d.accountLast4}` : undefined} amountPaise={d.amountPaise} daysUntil={d.daysUntil} icon={ICON[d.kind as keyof typeof ICON] ?? "event_repeat"} tone={d.daysUntil < 0 ? "bad" : "neutral"} />)
            )}
          </Card>
          <Pressable accessibilityRole="link" onPress={() => router.push({ pathname: "/report", params: { month: reportMonthFor(device.now()) } })} className="min-h-[44px] justify-center">
            <Text variant="label-lg" className="text-primary">
              See your monthly report
            </Text>
          </Pressable>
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
