import { Tabs, useRouter } from "expo-router";
import { useWindowDimensions } from "react-native";
import { BottomTabBar, SideTabBar, WIDE, type TabDef } from "../../components";

const TABS: readonly TabDef[] = [
  { id: "index", label: "Home", icon: "home" },
  { id: "activity", label: "Activity", icon: "receipt_long" },
  { id: "recurring", label: "Recurring", icon: "event_repeat" },
  { id: "wealth", label: "Wealth", icon: "trending_up" },
  { id: "ask", label: "Ask", icon: "auto_awesome" },
];

export default function TabsLayout() {
  const router = useRouter();
  const wide = useWindowDimensions().width >= WIDE;
  const Bar = wide ? SideTabBar : BottomTabBar;
  return (
    <Tabs
      screenOptions={{ headerShown: false, tabBarPosition: wide ? "left" : "bottom" }}
      tabBar={({ state }) => (
        <Bar tabs={TABS} active={state.routes[state.index]?.name ?? "index"} onSelect={(id) => router.navigate(id === "index" ? "/(tabs)" : `/${id}`)} />
      )}
    >
      {TABS.map((t) => (
        <Tabs.Screen key={t.id} name={t.id} />
      ))}
    </Tabs>
  );
}
