import { useRouter } from "expo-router";
import { useState } from "react";
import { confirmPassword } from "@arthashastra/core/src/auth/service";
import { Card, FormError, PrimaryButton, SecondaryButton, SubScreen, Text, TextField } from "../components";
import { useAccountApi, useAction } from "../lib/account";
import { useAuth } from "../lib/auth-context";
import { wipeDeviceDb } from "../lib/open-db";
import { forgetDeviceId } from "../lib/sync-link";

/** S14 / AC16.2: the password is checked on this device first, then the server removes the account, keys, devices and sync records; this device is wiped. */
export default function DeleteAccount() {
  const api = useAccountApi();
  const auth = useAuth();
  const router = useRouter();
  const [password, setPassword] = useState("");
  const { busy, error, run } = useAction();
  return (
    <SubScreen title="Delete account">
      <Card tone="low">
        <Text variant="title-md">This cannot be undone</Text>
        <Text variant="body-md" className="text-on-surface-variant">
          Your account, your keys, your devices and every synced record are removed from the server. Your data on this device is wiped. Other devices keep what they hold until you sign out there. Export a backup first if you want to keep anything.
        </Text>
      </Card>
      <TextField label="Your password" value={password} onChangeText={setPassword} secure icon="lock" autoComplete="current-password" onSubmit={() => undefined} />
      <FormError message={error} />
      <PrimaryButton
        label="Delete my account and wipe this device"
        loading={busy}
        disabled={password.length === 0}
        onPress={() =>
          void run(async () => {
            if (!auth.vault) throw new Error("Sign in again");
            const authKey = await confirmPassword(auth.vault, password);
            await api.deleteMe(authKey);
            const email = auth.vault.email;
            forgetDeviceId(email);
            await auth.signOut();
            await wipeDeviceDb(email).catch(() => undefined); // its key is already gone, so a leftover file cannot be read
          })
        }
      />
      <SecondaryButton label="Keep my account" onPress={() => router.replace("/sources")} />
    </SubScreen>
  );
}
