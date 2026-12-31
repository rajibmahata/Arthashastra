import { useRef, useState, type ComponentRef } from "react";
import { Modal, Pressable, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { monthWeeks } from "@arthashastra/core/src/agents/days";
import { shiftMonth } from "@arthashastra/core/src/views/index";
import { useThemeVars } from "../design/theme";
import { formatDay, longDay } from "../lib/format";
import { MonthSwitcher } from "./Chrome";
import { Icon } from "./Icon";
import { Text } from "./Text";

const WEEK = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const EDGE = 16;
const WIDTH = 336;
/** Six weeks with the month above and the line below, to keep the whole calendar on a short screen. */
const HEIGHT = 432;

interface DayPickerProps {
  /** The day the list is about, if any. */
  day: string | undefined;
  /** The month the calendar shows, or null when it is closed. */
  month: string | null;
  lastMonth: string;
  today: string;
  /** Days that have payments. Null while they are looked up. */
  busy: ReadonlySet<string> | null;
  onOpen: () => void;
  onMonth: (month: string) => void;
  onClose: () => void;
  /** Null for the whole month. */
  onPick: (day: string | null) => void;
}

/** The small date button of Activity and its calendar (CR-089): a day narrows the list, the cross or Whole month widens it. */
export function DayPicker({ day, month, lastMonth, today, busy, onOpen, onMonth, onClose, onPick }: DayPickerProps) {
  const button = useRef<ComponentRef<typeof View>>(null);
  const [at, setAt] = useState({ top: 0, right: EDGE });
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const colors = useThemeVars();
  const open = (): void => {
    button.current?.measureInWindow((x, y, w, h) => setAt({ top: y + h + 8, right: Math.max(EDGE, width - x - w) }));
    onOpen();
  };
  const pick = (d: string | null): void => {
    onPick(d);
    onClose();
  };
  return (
    <>
      <View ref={button} collapsable={false} className={`flex-row items-center rounded-full ${day ? "bg-primary" : "bg-surface-container-high"}`}>
        <Pressable accessibilityRole="button" accessibilityLabel={day ? `${formatDay(day)}, pick another day` : "Date, pick a day"} onPress={open} className={`min-h-[44px] flex-row items-center gap-2 pl-4 active:opacity-90 ${day ? "pr-1" : "pr-4"}`}>
          <Icon name="calendar_month" size={20} tone={day ? "on-primary" : "on-surface"} />
          <Text variant="label-lg" className={day ? "text-on-primary" : "text-on-surface"}>
            {day ? formatDay(day) : "Date"}
          </Text>
        </Pressable>
        {day ? (
          <Pressable accessibilityRole="button" accessibilityLabel="Show the whole month" onPress={() => onPick(null)} className="h-11 w-11 items-center justify-center active:opacity-90">
            <Icon name="close" size={18} tone="on-primary" />
          </Pressable>
        ) : null}
      </View>
      <Modal visible={month !== null} transparent statusBarTranslucent navigationBarTranslucent animationType="fade" onRequestClose={onClose}>
        <View style={colors} className="flex-1 bg-black/40">
          <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={onClose} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} />
          {month ? (
            <View className="absolute rounded-xl bg-surface-container-lowest p-3" style={{ elevation: 16, width: Math.min(WIDTH, width - 2 * EDGE), right: at.right, top: Math.max(insets.top + 8, Math.min(at.top, height - insets.bottom - HEIGHT)) }}>
              <MonthSwitcher month={month} onPrev={() => onMonth(shiftMonth(month, -1))} onNext={() => onMonth(shiftMonth(month, 1))} canNext={month < lastMonth} />
              <View className="flex-row pt-1">
                {WEEK.map((d) => (
                  <Text key={d} variant="label-sm" className="flex-1 text-center text-on-surface-variant">
                    {d}
                  </Text>
                ))}
              </View>
              {monthWeeks(month).map((week, i) => (
                <View key={i} className="flex-row">
                  {week.map((d, j) => (d ? <Day key={d} day={d} on={d === day} now={d === today} busy={busy?.has(d) ?? false} onPress={() => pick(d)} /> : <View key={j} className="flex-1" />))}
                </View>
              ))}
              <View className="mt-1 flex-row items-center justify-between gap-2 border-t border-surface-container-high pl-2">
                <Text variant="body-sm" className="flex-1 text-on-surface-variant">
                  A dot means payments that day
                </Text>
                <Pressable accessibilityRole="button" onPress={() => pick(null)} className="min-h-[44px] justify-center px-2">
                  <Text variant="label-lg" className="text-primary">
                    Whole month
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>
      </Modal>
    </>
  );
}

function Day({ day, on, now, busy, onPress }: { day: string; on: boolean; now: boolean; busy: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${longDay(day)}${now ? ", today" : ""}${busy ? ", has payments" : ""}`}
      accessibilityState={{ selected: on }}
      onPress={onPress}
      className={`min-h-[44px] flex-1 items-center justify-center gap-1 rounded-md active:bg-surface-container-high ${on ? "bg-primary" : now ? "border border-primary" : ""}`}
    >
      <Text variant={busy || on ? "label-lg" : "body-md"} className={on ? "text-on-primary" : busy ? "text-on-surface" : "text-on-surface-variant"}>
        {String(Number(day.slice(8)))}
      </Text>
      <View className={`h-1 w-1 rounded-full ${busy ? (on ? "bg-on-primary" : "bg-primary") : ""}`} />
    </Pressable>
  );
}
