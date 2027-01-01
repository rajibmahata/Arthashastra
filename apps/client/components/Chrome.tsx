import { useEffect, useRef, type ReactNode } from "react";
import { Animated, Modal, Pressable, View, KeyboardAvoidingView, ScrollView, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useThemeVars } from "../design/theme";
import { MOTION } from "../design/tokens";
import { formatMonth } from "../lib/format";
import { IconButton } from "./Buttons";
import { Icon, type IconName } from "./Icon";
import { Text } from "./Text";

export function AppHeader({ hideTitle = false, title = "Arthashastra", alertCount = 0, avatarInitials, onAlerts, onAvatar }: { hideTitle?: boolean; title?: string; alertCount?: number; avatarInitials: string; onAlerts?: () => void; onAvatar?: () => void }) {
  return (
    <View className="flex-row items-center justify-between px-4 py-2">
      {hideTitle ? (
        <View />
      ) : (
        <Text variant="headline-md" accessibilityRole="header" className="text-primary">
          {title}
        </Text>
      )}
      <View className="flex-row items-center gap-1">
        <IconButton icon="notifications" label="Alerts" badge={alertCount} onPress={onAlerts} />
        <Pressable accessibilityRole="button" accessibilityLabel={`Account ${avatarInitials}, menu`} onPress={onAvatar} className="h-11 w-11 items-center justify-center rounded-full bg-primary-container">
          <Text variant="label-lg" className="text-on-primary-container">
            {avatarInitials}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

export function MonthSwitcher({ month, onPrev, onNext, canPrev = true, canNext = true }: { month: string; onPrev: () => void; onNext: () => void; canPrev?: boolean; canNext?: boolean }) {
  return (
    <View className="flex-row items-center justify-between">
      {canPrev ? <IconButton icon="chevron_left" label="Previous month" onPress={onPrev} /> : <View className="h-11 w-11" />}
      <Text variant="title-lg" accessibilityRole="header">
        {formatMonth(month)}
      </Text>
      {canNext ? <IconButton icon="chevron_right" label="Next month" onPress={onNext} /> : <View className="h-11 w-11" />}
    </View>
  );
}

export interface TabDef {
  id: string;
  label: string;
  icon: IconName;
}

export function BottomTabBar({ tabs, active, onSelect }: { tabs: readonly TabDef[]; active: string; onSelect: (id: string) => void }) {
  // Android draws the app behind its home and back buttons or gesture bar: keep the tabs above them.
  const insets = useSafeAreaInsets();
  return (
    <View accessibilityRole="tablist" className="flex-row bg-surface-container-lowest pt-1" style={{ elevation: 8, paddingBottom: Math.max(insets.bottom, 8) }}>
      {tabs.map((t) => {
        const on = t.id === active;
        return (
          <Pressable key={t.id} accessibilityRole="tab" accessibilityLabel={t.label} accessibilityState={{ selected: on }} onPress={() => onSelect(t.id)} className="min-h-[56px] flex-1 items-center justify-center gap-1">
            <View className={`rounded-full px-4 py-1 ${on ? "bg-primary-container" : ""}`}>
              <Icon name={t.icon} size={22} tone={on ? "on-primary-container" : "on-surface-variant"} />
            </View>
            <Text variant="label-sm" className={on ? "text-primary" : "text-on-surface-variant"}>
              {t.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** From this width (a laptop) the tabs are a list on the left and the page is wider. */
export const WIDE = 1000;

/** The tabs of a laptop window: always in view, close to the page, with their names beside the icons. */
export function SideTabBar({ tabs, active, onSelect, footer }: { tabs: readonly TabDef[]; active: string; onSelect: (id: string) => void; footer?: ReactNode }) {
  return (
    <View className="w-[232px] gap-6 bg-surface-container-lowest px-4 py-6">
      <View className="flex-row items-center gap-3 px-3">
        <View className="h-9 w-9 items-center justify-center rounded-md bg-primary-container">
          <Icon name="account_balance_wallet" size={20} tone="on-primary-container" />
        </View>
        <Text variant="title-lg" className="text-primary">
          Arthashastra
        </Text>
      </View>
      <View accessibilityRole="tablist" className="gap-1">
        {tabs.map((t) => {
          const on = t.id === active;
          return (
            <Pressable key={t.id} accessibilityRole="tab" accessibilityLabel={t.label} accessibilityState={{ selected: on }} onPress={() => onSelect(t.id)} className={`min-h-[48px] flex-row items-center gap-3 rounded-full px-4 ${on ? "bg-primary-container" : "hover:bg-surface-container-high"}`}>
              <Icon name={t.icon} size={22} tone={on ? "on-primary-container" : "on-surface-variant"} />
              <Text variant="label-lg" className={on ? "text-on-primary-container" : "text-on-surface-variant"}>
                {t.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
      {footer ? <View className="mt-auto gap-1">{footer}</View> : null}
    </View>
  );
}

/** A row under the tabs of a laptop window, for what is not a tab. */
export function SideAction({ icon, label, onPress }: { icon: IconName; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} className="min-h-[44px] flex-row items-center gap-3 rounded-full px-4 hover:bg-surface-container-high">
      <Icon name={icon} size={20} />
      <Text variant="label-lg" className="text-on-surface-variant">
        {label}
      </Text>
    </Pressable>
  );
}

const ENTER_MS = parseInt(MOTION["surface-enter"].duration, 10);
const EXIT_MS = parseInt(MOTION["surface-exit"].duration, 10);

/** A bottom sheet: enters in 220 ms, leaves in 150 ms. Tap outside or the close button to dismiss. */
export function Sheet({ visible, title, onClose, children }: { visible: boolean; title: string; onClose: () => void; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const colors = useThemeVars();
  const y = useRef(new Animated.Value(40)).current;
  const o = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    Animated.parallel([
      Animated.timing(y, { toValue: visible ? 0 : 40, duration: visible ? ENTER_MS : EXIT_MS, useNativeDriver: true }),
      Animated.timing(o, { toValue: visible ? 1 : 0, duration: visible ? ENTER_MS : EXIT_MS, useNativeDriver: true }),
    ]).start();
  }, [visible, y, o]);
  return (
    <Modal visible={visible} transparent statusBarTranslucent navigationBarTranslucent animationType="none" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior="padding" className="flex-1">
        <View style={colors} className="flex-1 items-center justify-end bg-black/40">
          <Pressable accessibilityLabel="Close" accessibilityRole="button" onPress={onClose} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} />
          <Animated.View style={{ width: "100%", maxWidth: 640, opacity: o, transform: [{ translateY: y }] }}>
            <View className="rounded-t-xl bg-surface-container-lowest p-4" style={{ elevation: 16, paddingBottom: 16 + insets.bottom, maxHeight: Math.round(height * 0.9) }}>
              <View className="flex-row items-center justify-between pb-3">
                <Text variant="title-lg" accessibilityRole="header">
                  {title}
                </Text>
                <IconButton icon="close" label="Close" onPress={onClose} />
              </View>
              <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 12 }}>
                {children}
              </ScrollView>
            </View>
          </Animated.View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}
