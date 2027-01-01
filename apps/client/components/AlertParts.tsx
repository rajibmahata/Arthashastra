import { usePathname, useRouter } from "expo-router";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";
import { rupeesToPaise } from "@arthashastra/core/src/agents/balances";
import { dismissAlert, snoozeAlert } from "@arthashastra/core/src/agents/alerts";
import { setHabitChoice } from "@arthashastra/core/src/agents/habits";
import { popupAlerts, type AlertItem, type AlertRegular, type PopupView } from "@arthashastra/core/src/views/index";
import { useAction } from "../lib/account";
import { CHECK_ICON, dayChip, dueLine, lastLine, planLine, rangeWords, visitLine } from "../lib/alerts";
import { useAuth } from "../lib/auth-context";
import { payBill } from "../lib/bills";
import { categoryLook } from "../lib/categoryIcon";
import { useDevice, useView } from "../lib/device";
import { dueWords, formatINR, monthOnly } from "../lib/format";
import { kv } from "../lib/kv";
import { addSeen, claimPopup, freePopup, readSeen } from "../lib/popup";
import { kindLook } from "../lib/recurring";
import { PrimaryButton, SecondaryButton } from "./Buttons";
import { Sheet } from "./Chrome";
import { ChipButton } from "./HomeParts";
import type { IconName } from "./Icon";
import { TextField } from "./Inputs";
import { FormError } from "./Screen";
import { IconTile, type TileTone } from "./ScreenParts";
import { Card } from "./Surfaces";
import { Money, Text } from "./Text";

const DAY_MS = 86_400_000;
const Muted = ({ children }: { children: ReactNode }) => (
  <Text variant="body-md" className="text-on-surface-variant">
    {children}
  </Text>
);

/** When it comes, as a small chip: green for an investment, amber for today and tomorrow, red when the day has passed. */
function WhenChip({ days, invest }: { days: number; invest: boolean }) {
  const look = days < 0 ? "bg-secondary-container text-on-secondary-container" : invest ? "bg-success-container text-on-success-container" : days <= 1 ? "bg-warning-container text-on-warning-container" : "bg-surface-container-high text-on-surface-variant";
  return (
    <Text variant="label-md" className={`self-start rounded-full px-3 py-1 ${look}`}>
      {dayChip(days)}
    </Text>
  );
}

function Top({ icon, tone, name, line, side }: { icon: IconName; tone: TileTone; name: string; line: string; side?: ReactNode }) {
  return (
    <View className="flex-row items-start gap-3">
      <IconTile icon={icon} tone={tone} />
      <View className="flex-1">
        <Text variant="title-md">{name}</Text>
        <Text variant="body-sm" className="text-on-surface-variant">
          {line}
        </Text>
      </View>
      {side}
    </View>
  );
}

/** One alert with what it is about and what you can do. */
export function AlertCard({ a, onManage }: { a: AlertItem; onManage: (r: AlertRegular) => void }) {
  const router = useRouter();
  const device = useDevice();
  const { error, run } = useAction();
  const act = (work: (env: { db: NonNullable<typeof device.db>; engine: NonNullable<typeof device.engine> }) => Promise<void>): void =>
    void run(async () => {
      if (!device.db || !device.engine) return;
      await work({ db: device.db, engine: device.engine });
      device.refresh();
    });
  const open = (pathname: string, id: string): void => router.push({ pathname, params: { id, from: "/alerts" } } as never);
  const bill = a.kind === "due_soon";
  const later = (
    <>
      <ChipButton label="Snooze a day" onPress={() => act((env) => snoozeAlert(env, a.id, new Date(device.now() + DAY_MS).toISOString()))} />
      <ChipButton label={bill ? "Not this time" : "Dismiss"} onPress={() => act((env) => dismissAlert(env, a.id))} />
    </>
  );
  const invest = a.group === "investments";
  const d = a.due;
  const r = a.regular;
  return (
    <Card>
      <View className="gap-3">
        {d ? (
          <>
            <Top icon={kindLook(d.kind).icon} tone={invest ? "success" : d.daysUntil < 0 ? "alert" : "teal"} name={d.name} line={dueLine(d)} side={<WhenChip days={d.daysUntil} invest={invest} />} />
            {d.amountPaise > 0 ? <Money text={formatINR(d.amountPaise)} variant="headline-md" /> : <Muted>The amount is not known</Muted>}
            {lastLine(d) ? <Muted>{lastLine(d)}</Muted> : null}
          </>
        ) : r ? (
          <>
            <Top icon={categoryLook(r.category ?? "").icon} tone="warning" name={r.name} line={`Most ${r.weekday}s`} side={<WhenChip days={r.daysUntil} invest={false} />} />
            <View>
              <Text variant="label-md" className="text-on-surface-variant">
                It usually costs
              </Text>
              <Money text={rangeWords(r.lowPaise, r.highPaise)} variant="headline-md" />
            </View>
            <Muted>{`${visitLine(r)} That is about ${formatINR(r.monthlyPaise)} a month. ${planLine(r)}.`}</Muted>
          </>
        ) : (
          <Top icon={CHECK_ICON[a.kind] ?? "info"} tone="alert" name={a.title} line={a.body} />
        )}
        {device.engine ? (
          <View className="flex-row flex-wrap gap-2">
            {bill && d ? <ChipButton solid label="I paid this" about={d.name} onPress={() => act(async (env) => void (await payBill(env, d.seriesId, device.now())))} /> : null}
            {d ? <ChipButton solid={!bill} label="See details" onPress={() => open("/recurring-item", d.seriesId)} /> : null}
            {r ? <ChipButton solid label="Manage this cost" onPress={() => onManage(r)} /> : null}
            {!d && a.transactionId ? <ChipButton solid label="See the payment" onPress={() => open("/transaction", a.transactionId!)} /> : null}
            {later}
          </View>
        ) : null}
        <FormError message={error} />
      </View>
    </Card>
  );
}

/** What a regular shop cost in the last months, and a plan of your own if you want one. Nothing here tells you to spend less. */
export function ManageCostSheet({ shop, onClose }: { shop: AlertRegular | null; onClose: () => void }) {
  const device = useDevice();
  const { busy, error, setError, run } = useAction();
  const [amount, setAmount] = useState("");
  useEffect(() => {
    setError(null);
    setAmount(shop?.planPaise ? formatINR(shop.planPaise).replace(/[₹,]/g, "") : "");
  }, [shop, setError]);
  const save = (change: Parameters<typeof setHabitChoice>[2]): void =>
    void run(async () => {
      if (!shop || !device.db || !device.engine) return;
      await setHabitChoice({ db: device.db, engine: device.engine }, shop.payeeId, change);
      device.refresh();
      onClose();
    });
  const savePlan = (): void => {
    const paise = rupeesToPaise(amount);
    if (paise === null || paise <= 0) return void setError("Enter the amount in rupees, for example 2500");
    save({ planPaise: paise });
  };
  return (
    <Sheet visible={shop !== null} title={shop?.name ?? ""} onClose={onClose}>
      {shop ? (
        <>
          <Muted>{`Most ${shop.weekday}s, usually ${rangeWords(shop.lowPaise, shop.highPaise)}.`}</Muted>
          <View className="rounded-md bg-surface-container-high px-4 py-2">
            {[...shop.months.map((m) => ({ label: monthOnly(m.month), paise: m.paise })), { label: "This month so far", paise: shop.thisMonthPaise }].map((m) => (
              <View key={m.label} className="min-h-[36px] flex-row items-center justify-between">
                <Text variant="body-md">{m.label}</Text>
                <Money text={formatINR(m.paise)} variant="title-md" />
              </View>
            ))}
          </View>
          <Text variant="title-md">Plan for a month, if you want one</Text>
          <Muted>The alert then shows it next to what you paid. It is only for you, and nothing is blocked.</Muted>
          <TextField label="Amount in rupees" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="2500" autoComplete="off" onSubmit={savePlan} />
          <FormError message={error} />
          <PrimaryButton label="Save my plan" loading={busy} onPress={savePlan} />
          {shop.planPaise !== null ? <SecondaryButton label="Remove my plan" onPress={() => save({ planPaise: null })} /> : null}
          <SecondaryButton label="No alerts for this shop" onPress={() => save({ off: true })} />
        </>
      ) : null}
    </Sheet>
  );
}

const SHOW_AFTER_MS = 1_500;

export function UpcomingPanel({ v, onAll, onClose }: { v: PopupView; onAll: () => void; onClose: () => void }) {
  const invest = v.items.filter((a) => a.group === "investments" && a.due);
  const regular = v.items.filter((a) => a.regular);
  const bills = v.items.filter((a) => a.kind === "due_soon" && a.due);
  return (
    <>
      {bills.length > 0 && bills.length < v.items.length ? <Text variant="title-md">Bills to pay</Text> : null}
      {bills.map((a) => (
        <View key={a.id} className="min-h-[56px] flex-row items-center gap-3">
          <IconTile icon={kindLook(a.due!.kind).icon} tone={a.due!.daysUntil < 0 ? "alert" : "teal"} />
          <View className="flex-1">
            <Text variant="title-md">{a.due!.name}</Text>
            <Text variant="body-sm" className={a.due!.daysUntil < 0 ? "text-error" : "text-on-surface-variant"}>
              {dueWords(a.due!.daysUntil)}
              {a.due!.leastPaise !== null ? ` · at least ${formatINR(a.due!.leastPaise)}` : ""}
            </Text>
          </View>
          {a.due!.amountPaise > 0 ? <Money text={formatINR(a.due!.amountPaise)} /> : null}
        </View>
      ))}
      {invest.length > 0 ? (
        <View className="rounded-lg bg-success-container p-4">
          <Text variant="label-md" className="text-on-success-container">
            {invest.length === 1 ? "Going into your investment" : `Going into ${invest.length} investments`}
          </Text>
          {v.investPaise > 0 ? <Money text={formatINR(v.investPaise)} variant="headline-lg" className="text-on-success-container" /> : null}
        </View>
      ) : null}
      {invest.map((a) => (
        <View key={a.id} className="min-h-[56px] flex-row items-center gap-3">
          <IconTile icon="savings" tone="success" />
          <View className="flex-1">
            <Text variant="title-md">{a.due!.name}</Text>
            <Text variant="body-sm" className="text-on-surface-variant">
              {dueWords(a.due!.daysUntil)}
              {a.due!.accountLast4 ? ` · xx${a.due!.accountLast4}` : ""}
            </Text>
          </View>
          {a.due!.amountPaise > 0 ? <Money text={formatINR(a.due!.amountPaise)} /> : null}
        </View>
      ))}
      {regular.length > 0 && invest.length + bills.length > 0 ? <Text variant="title-md">Your regular expenses</Text> : null}
      {regular.map((a) => (
        <View key={a.id} className="min-h-[56px] flex-row items-center gap-3">
          <IconTile icon={categoryLook(a.regular!.category ?? "").icon} tone="warning" />
          <View className="flex-1">
            <Text variant="title-md">{a.regular!.name}</Text>
            <Text variant="body-sm" className="text-on-surface-variant">
              {dayChip(a.regular!.daysUntil)}, usually {rangeWords(a.regular!.lowPaise, a.regular!.highPaise)}
            </Text>
          </View>
        </View>
      ))}
      <PrimaryButton large label="Got it" onPress={onClose} />
      <SecondaryButton large label="See all alerts" onPress={onAll} />
    </>
  );
}

/** Opens by itself on Home when a bill is due today or tomorrow, or late, an investment goes out in the next 3 days, or a regular shop is tomorrow. Each one is shown once on this
 * device, and never on top of another pop-up. */
export function UpcomingPopup() {
  const router = useRouter();
  const device = useDevice();
  const { session } = useAuth();
  const onHome = usePathname() === "/"; // never over something you are doing on another page
  const key = `arthashastra.alerts.seen.${session?.vault.email ?? ""}`;
  const [seen, setSeen] = useState<string[] | null>(null);
  const [shown, setShown] = useState<PopupView | null>(null);
  const { data: next } = useView((db, now) => (seen === null ? null : popupAlerts(db, now, seen)), [seen]);
  const ids = next?.keys.join("|") ?? "";
  const latest = useRef(next);
  latest.current = next;
  useEffect(() => {
    setSeen(null);
    void kv.get(key).then((v) => setSeen(readSeen(v)), () => setSeen([]));
  }, [key]);
  useEffect(() => {
    if (!session || !onHome || seen === null || ids === "" || device.phase !== "ready") return;
    const timer = setTimeout(() => {
      const v = latest.current;
      if (!v || v.items.length === 0 || !claimPopup("upcoming")) return;
      const all = addSeen(seen, v.keys);
      setShown(v);
      setSeen(all);
      void kv.set(key, JSON.stringify(all)).catch(() => undefined);
    }, SHOW_AFTER_MS);
    return () => clearTimeout(timer);
  }, [session, onHome, seen, ids, device.phase, key]);
  useEffect(() => () => freePopup("upcoming"), []);
  const close = (): void => {
    setShown(null);
    freePopup("upcoming");
  };
  const bills = shown?.items.filter((a) => a.kind === "due_soon").length ?? 0;
  const count = shown?.items.filter((a) => a.group === "investments").length ?? 0;
  return (
    <Sheet visible={shown !== null && session !== null} title={bills > 0 && bills === shown?.items.length ? "Bills to pay" : bills > 0 || count === 0 ? "Coming up" : count === 1 ? "Your upcoming investment" : "Your upcoming investments"} onClose={close}>
      {shown ? (
        <UpcomingPanel
          v={shown}
          onClose={close}
          onAll={() => {
            close();
            router.push("/alerts");
          }}
        />
      ) : null}
    </Sheet>
  );
}
