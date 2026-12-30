import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import type { Me, SessionInfo } from "@arthashastra/core/src/account/index";
import { Card, ErrorState, FormError, PrimaryButton, SecondaryButton, SignOutSheet, Skeleton, SubScreen, Text } from "../components";
import { describe, useAccountApi, useAction } from "../lib/account";
import { FilterChips } from "../components";
import { useAuth } from "../lib/auth-context";
import { biometrics } from "../lib/biometrics";
import { ToggleRow } from "../components";
import { useThemeChoice } from "../lib/theme-choice";
import { formatDay } from "../lib/format";

const METHOD: Record<string, string> = { password: "Password and code", passkey: "Passkey", recovery_code: "Recovery code", totp: "Password and code" };

/** S11 (part): who is signed in, other sessions, password, lock. The look (light or dark) is kept on this device only. */
export default function Security() {
  const api = useAccountApi();
  const auth = useAuth();
  const router = useRouter();
  const theme = useThemeChoice();
  const [bioSupported, setBioSupported] = useState(false);
  const [bioOn, setBioOn] = useState(false);
  const email = auth.vault?.email;
  useEffect(() => {
    void biometrics.supported().then(setBioSupported);
    if (email) void biometrics.enabled(email).then(setBioOn);
  }, [email]);
  const [me, setMe] = useState<Me | null>(null);
  const [sessions, setSessions] = useState<SessionInfo[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const { error, run } = useAction();
  const [leaving, setLeaving] = useState(false);

  const load = useCallback(() => {
    setFailed(null);
    Promise.all([api.me(), api.sessions()]).then(
      ([m, s]) => {
        setMe(m);
        setSessions(s);
      },
      (e) => setFailed(describe(e)),
    );
  }, [api]);
  useEffect(load, [load]);

  return (
    <SubScreen title="Security">
      {failed ? (
        <ErrorState text={failed} onRetry={load} />
      ) : !me || !sessions ? (
        <Skeleton height={120} />
      ) : (
        <>
          <Card tone="low">
            <Text variant="title-md">Your account</Text>
            <Text variant="body-md" className="text-on-surface-variant">
              {me.email}
            </Text>
            <Text variant="body-sm" className="text-on-surface-variant">
              {me.recovery_mode === "admin" ? "If you forget your password, the admin can help you recover" : "If you forget your password, only your 24 recovery words can restore your data"}
            </Text>
            <Text variant="body-sm" className="text-on-surface-variant">
              {me.recovery_codes_left} sign in recovery codes left
            </Text>
          </Card>
          <Text variant="title-lg" accessibilityRole="header">
            Where you are signed in
          </Text>
          <Card>
            {sessions.map((s) => (
              <View key={s.id} className="min-h-[56px] flex-row items-center gap-3 py-2">
                <View className="flex-1">
                  <Text variant="title-md">
                    {METHOD[s.auth_method] ?? "Signed in"}
                    {s.current ? " (this session)" : ""}
                  </Text>
                  <Text variant="body-sm" className="text-on-surface-variant">
                    Started {formatDay(s.created_at, true)} · last used {formatDay(s.last_used_at, true)}
                  </Text>
                </View>
                {s.current ? null : <SecondaryButton label="Sign out here" onPress={() => void run(async () => { await api.revokeSession(s.id); load(); })} />}
              </View>
            ))}
          </Card>
        </>
      )}
      <Text variant="title-lg" accessibilityRole="header">
        Look
      </Text>
      <FilterChips
        options={[
          { id: "system", label: "Same as device" },
          { id: "light", label: "Light" },
          { id: "dark", label: "Dark" },
        ]}
        selected={theme.choice}
        onSelect={theme.setChoice}
      />
      {bioSupported && email && auth.session ? (
        <ToggleRow
          icon="fingerprint"
          title="Unlock with fingerprint or face"
          sub="Opens the app without typing your password. Every 30 days we ask for your password and a code"
          value={bioOn}
          onChange={(on) =>
            void run(async () => {
              if (on) setBioOn(await biometrics.enable(email, auth.session!.dk));
              else {
                await biometrics.disable(email);
                setBioOn(false);
              }
            })
          }
        />
      ) : null}
      <FormError message={error} />
      <View className="gap-3">
        <SecondaryButton label="Change password" onPress={() => router.push("/change-password")} />
        <SecondaryButton label="Lock now" onPress={() => auth.lock()} />
        <PrimaryButton label="Sign out" icon="logout" onPress={() => setLeaving(true)} />
      </View>
      <SignOutSheet visible={leaving} onClose={() => setLeaving(false)} />
    </SubScreen>
  );
}
