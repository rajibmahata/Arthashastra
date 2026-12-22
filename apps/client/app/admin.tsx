import { Redirect } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { parseRecoveryResult, type AdminRequest, type AdminUser } from "@arthashastra/core/src/account/index";
import { fromBase64 } from "@arthashastra/core/src/crypto/index";
import { Card, EmptyState, ErrorState, FormError, InfoBanner, PrimaryButton, SecondaryButton, SegmentedToggle, Skeleton, SubScreen, Text, TextField } from "../components";
import { describe, download, useAccountApi, useAction } from "../lib/account";
import { useAuth } from "../lib/auth-context";
import { formatDay } from "../lib/format";

const WORDS: Record<string, string> = { pending: "Waiting for you", approved: "Approved, waiting for the offline tool", done: "Done", rejected: "Rejected", expired: "Expired" };

function RequestCard({ r, onChange }: { r: AdminRequest; onChange: () => void }) {
  const api = useAccountApi();
  const { busy, error, run } = useAction();
  const [pasted, setPasted] = useState("");
  const [note, setNote] = useState<string | null>(null);
  return (
    <Card>
      <Text variant="title-md">{r.user}</Text>
      <Text variant="body-sm" className="text-on-surface-variant">
        {WORDS[r.status] ?? r.status} · asked {formatDay(r.created_at, true)} · expires {formatDay(r.expires_at, true)}
      </Text>
      <FormError message={error} />
      {note ? <InfoBanner tone="success" text={note} /> : null}
      {r.status === "pending" ? (
        <View className="mt-3 flex-row gap-3">
          <PrimaryButton label="Approve" disabled={busy} onPress={() => void run(async () => { await api.admin.approve(r.id); onChange(); })} />
          <SecondaryButton label="Reject" disabled={busy} onPress={() => void run(async () => { await api.admin.reject(r.id); onChange(); })} />
        </View>
      ) : null}
      {r.status === "approved" ? (
        <View className="mt-3 gap-3">
          <Text variant="body-sm" className="text-on-surface-variant">
            1. Save the blob. 2. On your offline computer run arthashastra-recover on it. 3. Paste what the tool prints and upload it. Tell the person the temporary password yourself, outside the app.
          </Text>
          <SecondaryButton
            label="Download blob"
            disabled={busy}
            onPress={() =>
              void run(async () => {
                const { dk_by_admin } = await api.admin.blob(r.id);
                await download(`recovery-${r.id}.blob`, await fromBase64(dk_by_admin), "application/octet-stream");
                setNote("The blob was saved");
              })
            }
          />
          <TextField label="Tool output" value={pasted} onChangeText={setPasted} multiline mono placeholder="Paste the JSON the tool printed" />
          <PrimaryButton
            label="Upload result"
            disabled={busy || pasted.trim().length === 0}
            onPress={() =>
              void run(async () => {
                await api.admin.complete(r.id, parseRecoveryResult(pasted));
                setPasted("");
                onChange();
              })
            }
          />
          <SecondaryButton label="Reject" disabled={busy} onPress={() => void run(async () => { await api.admin.reject(r.id); onChange(); })} />
        </View>
      ) : null}
    </Card>
  );
}

/** K5 / AC-R1: recovery requests and users. The server holds no financial data, so none can appear here. */
export default function Admin() {
  const api = useAccountApi();
  const { session } = useAuth();
  const [view, setView] = useState<"requests" | "users">("requests");
  const [requests, setRequests] = useState<AdminRequest[] | null>(null);
  const [users, setUsers] = useState<AdminUser[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const load = useCallback(() => {
    setFailed(null);
    Promise.all([api.admin.requests(), api.admin.users()]).then(
      ([r, u]) => {
        setRequests(r);
        setUsers(u);
      },
      (e) => setFailed(describe(e)),
    );
  }, [api]);
  useEffect(load, [load]);

  if (session && session.role !== "admin") return <Redirect href="/sources" />;
  return (
    <SubScreen title="Admin panel">
      <SegmentedToggle options={[{ id: "requests", label: "Requests" }, { id: "users", label: "Users" }] as const} value={view} onChange={setView} />
      {failed ? (
        <ErrorState text={failed} onRetry={load} />
      ) : !requests || !users ? (
        <Skeleton height={100} />
      ) : view === "requests" ? (
        requests.length === 0 ? (
          <EmptyState icon="verified_user" title="No recovery requests" text="Requests appear here when someone forgets their password and asks for help." />
        ) : (
          requests.map((r) => <RequestCard key={r.id} r={r} onChange={load} />)
        )
      ) : (
        <Card>
          {users.map((u) => (
            <View key={u.id} className="min-h-[56px] justify-center py-2">
              <Text variant="title-md">{u.email}</Text>
              <Text variant="body-sm" className="text-on-surface-variant">
                {u.role} · {u.status} · {u.devices} {u.devices === 1 ? "device" : "devices"} · {u.recovery_mode === "admin" ? "admin can help recover" : "recovery code only"} · joined {formatDay(u.created_at, true)}
              </Text>
            </View>
          ))}
        </Card>
      )}
      <Text variant="body-sm" className="text-on-surface-variant">
        This panel shows accounts and requests only. The server holds no amounts, merchants or balances.
      </Text>
    </SubScreen>
  );
}
