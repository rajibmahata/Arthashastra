import { Tabs, useRouter } from "expo-router";
import { BottomTabBar, type TabDef } from "../../components";

const TABS: readonly TabDef[] = [
  { id: "index", label: "Home", icon: "home" },
  { id: "activity", label: "Activity", icon: "receipt_long" },
  { id: "recurring", label: "Recurring", icon: "event_repeat" },
  { id: "wealth", label: "Wealth", icon: "trending_up" },
  { id: "alerts", label: "Alerts", icon: "notifications" },
];

export default function TabsLayout() {
  const router = useRouter();
  return (
    <Tabs
      screenOptions={{ headerShown: false }}
      tabBar={({ state }) => (
        <BottomTabBar tabs={TABS} active={state.routes[state.index]?.name ?? "index"} onSelect={(id) => router.navigate(id === "index" ? "/(tabs)" : `/${id}`)} />
      )}
    >
      {TABS.map((t) => (
        <Tabs.Screen key={t.id} name={t.id} />
      ))}
    </Tabs>
  );
}
