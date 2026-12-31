import { useState } from "react";
import { Pressable, View } from "react-native";
import { keepBoth, type Suspect, type SuspectSide } from "@arthashastra/core/src/agents/duplicates";
import type { Before } from "@arthashastra/core/src/agents/kind";
import { markAllDuplicates, undoAll } from "@arthashastra/core/src/agents/mark-all";
import { useAction } from "../lib/account";
import { SOURCE_NAME } from "../lib/activity";
import { useDevice } from "../lib/device";
import { formatDay, formatINR, maskLast4 } from "../lib/format";
import { painted, seen } from "../lib/painted";
import { PrimaryButton, SecondaryButton } from "./Buttons";
import { Sheet } from "./Chrome";
import { Icon } from "./Icon";
import { Spinner } from "./Loader";
import { TickBox } from "./Rows";
import { FormError } from "./Screen";
import { InfoBanner } from "./Surfaces";
import { Text } from "./Text";

/** A tap shows its loader at least this long, and its result this long, before the next question takes its place. */
const SAVING_MS = 400;
const SAVED_MS = 900;

/** A statement line has a day and no time. */
const timeOf = (p: SuspectSide): string => (p.sources.length === 1 && p.sources[0] === "statement" ? "no time" : p.time);
const nameOf = (p: SuspectSide): string => (timeOf(p) === "no time" ? "The statement line" : `The one at ${p.time}`);
const pairs = (n: number): string => `${n} ${n === 1 ? "payment" : "payments"}`;

function Side({ title, p }: { title: string; p: SuspectSide }) {
  const lines = [
    `${formatDay(p.day)}, ${timeOf(p)}`,
    p.sources.length > 0 ? `From: ${p.sources.map((s) => SOURCE_NAME[s] ?? s).join(" and ")}` : null,
    p.accountLast4 ? `Account ${maskLast4(p.accountLast4)}` : null,
    p.balanceAfterPaise !== null ? `Balance after ${formatINR(p.balanceAfterPaise)}` : null,
    p.refNo ? `Reference ${p.refNo}` : null,
  ].filter((l): l is string => l !== null);
  return (
    <View className="flex-1 gap-1 rounded-md bg-surface-container-lowest p-3">
      <Text variant="label-md" className="text-on-surface-variant">
        {title}
      </Text>
      {lines.map((l, i) => (
        <Text key={l} variant={i === 0 ? "title-md" : "body-sm"} className={i === 0 ? undefined : "text-on-surface-variant"}>
          {l}
        </Text>
      ))}
    </View>
  );
}

type Step = { s: Suspect; answer: "copy" | "real"; saved: boolean; /** How many were asked about, so the card keeps its size while it saves. */ asked: number };

/** Asks about one likely duplicate at a time, or about all of them in one list. Nothing changes until you answer. */
export function SuspectCard({ suspects }: { suspects: readonly Suspect[] }) {
  const device = useDevice();
  const env = device.db && device.engine ? { db: device.db, engine: device.engine } : null;
  const { error, run } = useAction();
  const [step, setStep] = useState<Step | null>(null);
  const [undo, setUndo] = useState<readonly Before[]>([]);
  const [undoing, setUndoing] = useState(false);
  const [all, setAll] = useState(false);
  // The pair you answered stays on screen until its result was shown, although the list has already moved on.
  const s = step?.s ?? suspects[0];
  const asked = step?.asked ?? suspects.length;
  const saving = (answer: Step["answer"]): boolean => step?.answer === answer && !step.saved;
  const saved = (answer: Step["answer"]): boolean => step?.answer === answer && step.saved;

  const reply = (pair: Suspect, answer: Step["answer"]): void => {
    if (!env || step || undoing) return;
    setStep({ s: pair, answer, saved: false, asked: suspects.length });
    setUndo([]);
    void run(async () => {
      await painted();
      const shown = seen(SAVING_MS);
      const steps: Before[] = [];
      if (answer === "copy") await markAllDuplicates(env, [pair], (_, b) => void (b && steps.push(b)));
      else await keepBoth(env, pair.copy.id, pair.keep.id);
      await shown;
      setStep({ s: pair, answer, saved: true, asked: suspects.length });
      setUndo(steps);
      device.refresh();
      await seen(SAVED_MS);
    }).finally(() => setStep(null));
  };
  const takeBack = (): void => {
    if (!env || undoing || step) return;
    setUndoing(true);
    void run(async () => {
      await painted();
      await undoAll(env, undo);
      setUndo([]);
    }).finally(() => {
      setUndoing(false);
      device.refresh();
    });
  };

  return (
    <>
      {undo.length > 0 && !step ? (
        undoing ? (
          <InfoBanner text={`Putting ${pairs(undo.length)} back`} />
        ) : (
          <InfoBanner tone="success" text={undo.length === 1 ? "Marked as a duplicate. It is counted once now" : `${pairs(undo.length)} marked as duplicates. Each is counted once now`} actionLabel={undo.length === 1 ? "Undo" : "Undo all"} onAction={takeBack} />
        )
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
                {s.payee}, {formatINR(s.amountPaise)}, {s.direction === "credit" ? "received" : "paid"}
              </Text>
            </View>
          </View>
          <View className="flex-row gap-2">
            <Side title="Stays" p={s.keep} />
            <Side title="Looks like a copy" p={s.copy} />
          </View>
          <Text variant="body-sm" className="text-on-warning-container">
            Why the app asks: {s.reasons.join(". ")}.
          </Text>
          <Pressable
            accessibilityRole="checkbox"
            aria-checked={step?.answer === "copy"}
            aria-busy={saving("copy")}
            aria-disabled={step !== null}
            onPress={() => reply(s, "copy")}
            className="min-h-[56px] flex-row items-center gap-3 rounded-md bg-surface-container-lowest px-4 py-2 active:opacity-90"
          >
            <TickBox on={saved("copy")} busy={saving("copy")} />
            <View className="flex-1">
              <Text variant="title-md">{nameOf(s.copy)} is a duplicate</Text>
              <Text variant="body-sm" accessibilityLiveRegion="polite" className="text-on-surface-variant">
                {saving("copy") ? "Marking it as a duplicate" : saved("copy") ? "Marked. The payment is counted once" : "Tick to count this payment once"}
              </Text>
            </View>
          </Pressable>
          <Pressable accessibilityRole="button" aria-busy={saving("real")} aria-disabled={step !== null} onPress={() => reply(s, "real")} className="min-h-[44px] flex-row items-center justify-center gap-2">
            {saving("real") ? <Spinner tone="on-warning-container" /> : saved("real") ? <Icon name="check" size={20} tone="on-warning-container" /> : null}
            <Text variant="label-lg" className="text-on-warning-container">
              {saving("real") ? "Keeping both" : saved("real") ? "Both are counted" : "No, both are real"}
            </Text>
          </Pressable>
          {asked > 1 ? <SecondaryButton icon="content_copy" disabled={step !== null} label={`Mark all ${asked} duplicates`} onPress={() => setAll(true)} /> : null}
        </View>
      ) : null}
      {all ? <MarkAllSheet suspects={suspects} onClose={() => setAll(false)} onMarked={setUndo} /> : null}
      <FormError message={error} />
    </>
  );
}

/** Every likely duplicate in one list, all ticked. The app already knows which payment each one repeats. */
function MarkAllSheet({ suspects, onClose, onMarked }: { suspects: readonly Suspect[]; onClose: () => void; onMarked: (undo: readonly Before[]) => void }) {
  const device = useDevice();
  const { busy, error, run } = useAction();
  const [list] = useState(suspects); // what you review does not change under your finger
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [done, setDone] = useState<ReadonlySet<string>>(new Set());
  const chosen = list.filter((s) => !off.has(s.copy.id));
  const at = chosen.find((s) => !done.has(s.copy.id))?.copy.id;
  const flip = (id: string): void => {
    const next = new Set(off);
    if (!next.delete(id)) next.add(id);
    setOff(next);
  };
  const mark = (): void => {
    if (!device.db || !device.engine) return;
    const env = { db: device.db, engine: device.engine };
    const undo: Before[] = [];
    void run(async () => {
      await painted();
      const shown = seen(SAVING_MS);
      await markAllDuplicates(env, chosen, async (id, before) => {
        if (before) undo.push(before);
        setDone((d) => new Set(d).add(id));
        await painted();
      });
      await shown;
    }).then((ok) => {
      // Also after a failure: what was marked until then can be undone.
      if (undo.length > 0) onMarked(undo);
      setDone(new Set());
      device.refresh();
      if (ok) onClose();
    });
  };
  return (
    <Sheet visible title="Mark all duplicates" onClose={() => (busy ? undefined : onClose())}>
      <Text variant="body-md" className="text-on-surface-variant">
        Each ticked copy stops counting, and the payment it repeats stays. Untick any that is a real payment. You can undo this.
      </Text>
      <PrimaryButton label={`Mark ${chosen.length} as ${chosen.length === 1 ? "a duplicate" : "duplicates"}`} busyLabel={`Marking ${Math.min(done.size + 1, chosen.length)} of ${chosen.length}`} loading={busy} disabled={chosen.length === 0} onPress={mark} />
      <FormError message={error} />
      <View>
        {list.map((s) => {
          const id = s.copy.id;
          const on = !off.has(id);
          return (
            <Pressable key={id} accessibilityRole="checkbox" aria-checked={on} aria-busy={busy && id === at} aria-disabled={busy} disabled={busy} onPress={() => flip(id)} className="min-h-[56px] flex-row items-center gap-3 py-2">
              <TickBox on={on} busy={busy && id === at} />
              <View className="flex-1">
                <Text variant="title-md" numberOfLines={1}>
                  {s.payee}
                </Text>
                <Text variant="body-sm" className="text-on-surface-variant">
                  {busy && done.has(id) ? "Marked" : `${formatDay(s.copy.day)}, copy ${timeOf(s.copy)}, stays ${timeOf(s.keep)}`}
                </Text>
                <Text variant="body-sm" className="text-on-surface-variant">
                  {s.reasons[0]}
                </Text>
              </View>
              <Text variant="title-md" tabular>
                {formatINR(s.amountPaise)}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </Sheet>
  );
}
