import { Tabs, useRouter } from "expo-router";
import { useState } from "react";
import { useWindowDimensions } from "react-native";
import { BottomTabBar, FingerprintOffer, SideAction, SideTabBar, SignOutSheet, UpcomingPopup, WIDE, type TabDef } from "../../components";
import { useAuth } from "../../lib/auth-context";

const TABS: readonly TabDef[] = [
  { id: "index", label: "Home", icon: "home" },
  { id: "activity", label: "Activity", icon: "receipt_long" },
  { id: "recurring", label: "Recurring", icon: "event_repeat" },
  { id: "wealth", label: "Wealth", icon: "trending_up" },
  { id: "ask", label: "Ask", icon: "auto_awesome" },
];

export default function TabsLayout() {
  const router = useRouter();
  const auth = useAuth();
  const wide = useWindowDimensions().width >= WIDE;
  const [leaving, setLeaving] = useState(false);
  const select = (id: string): void => router.navigate(id === "index" ? "/(tabs)" : `/${id}`);
  return (
    <>
      <Tabs
        screenOptions={{ headerShown: false, tabBarPosition: wide ? "left" : "bottom" }}
        tabBar={({ state }) => {
          const active = state.routes[state.index]?.name ?? "index";
          if (!wide) return <BottomTabBar tabs={TABS} active={active} onSelect={select} />;
          return (
            <SideTabBar
              tabs={TABS}
              active={active}
              onSelect={select}
              footer={
                <>
                  <SideAction icon="tune" label="Settings" onPress={() => router.push("/sources")} />
                  <SideAction icon="lock" label="Lock now" onPress={() => auth.lock()} />
                  <SideAction icon="logout" label="Sign out" onPress={() => setLeaving(true)} />
                </>
              }
            />
          );
        }}
      >
        {TABS.map((t) => (
          <Tabs.Screen key={t.id} name={t.id} />
        ))}
      </Tabs>
      <UpcomingPopup />
      <FingerprintOffer />
      <SignOutSheet visible={leaving} onClose={() => setLeaving(false)} />
    </>
  );
}
