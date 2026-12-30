import { Redirect, useRouter } from "expo-router";
import { useEffect, useState, type ReactNode } from "react";
import { BackHandler, Linking, Platform, Pressable, View, useWindowDimensions } from "react-native";
import {
  AddToAuthenticator,
  Card,
  CodeField,
  CodeHelp,
  CodePicture,
  CopyButton,
  FormError,
  GuideStep,
  Icon,
  IconTile,
  InfoBanner,
  KeyBox,
  KeyMenuPicture,
  OpenAuthenticator,
  PrimaryButton,
  PrivacyNote,
  QrCode,
  SAMPLE_CODE,
  Screen,
  SecondaryButton,
  Text,
  TextField,
} from "../../components";
import { useAuth } from "../../lib/auth-context";
import { download } from "../../lib/files";
import { authenticatorStore, hasAuthenticator, linkAuthenticator } from "../../lib/phone";
import { useOnReturn } from "../../lib/use-on-return";
import { useSubmit } from "../../lib/use-submit";

type Step = "get" | "link" | "hand" | "qr" | "code" | "save";
/** Where the phone back button goes. */
const BEFORE: Partial<Record<Step, Step>> = { link: "get", hand: "link", qr: "link", code: "link" };

function TextLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} className="min-h-[44px] items-center justify-center">
      <Text variant="label-lg" className="text-primary">
        {label}
      </Text>
    </Pressable>
  );
}

/**
 * The authenticator, step by step (CR-064). Most people sign up on the same phone that will show the codes, so the
 * first way is a link that opens the app; by hand and by QR code are the other two. A laptop starts with the QR code.
 */
export default function Setup2fa() {
  const auth = useAuth();
  const router = useRouter();
  const wide = useWindowDimensions().width >= 900;
  const [at, setAt] = useState<Step | null>(null);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [noApp, setNoApp] = useState(false);
  const [saved, setSaved] = useState(false);
  const { busy, error, setError, run } = useSubmit();
  // With a code app on the phone, adding the account is the next step: also after Android closed the app meanwhile.
  const [installed, setInstalled] = useState(hasAuthenticator);
  const step: Step = at ?? (wide ? "qr" : installed ? "link" : "get");
  const go = (to: Step): void => {
    setError(null);
    setAt(to);
  };
  // Back from the store: a code app that is new here moves the page on to adding the account.
  useOnReturn(() => {
    const now = hasAuthenticator();
    if (now === installed) return;
    setInstalled(now);
    if (now && step === "get") {
      setNoApp(false);
      go("link");
    }
  });
  useEffect(() => {
    const before = BEFORE[step];
    if (Platform.OS === "web" || !before) return;
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      setAt(before);
      return true;
    });
    return () => sub.remove();
  }, [step]);

  const account = auth.signedUp;
  // Once the setup is finished the person is signed in and the gate sends them on: no second redirect.
  if (!account) return auth.status === "signed-in" ? null : <Redirect href="/sign-in" />;
  const { setup, email } = account;
  const again = account.credentials === null; // the app was closed in between
  const codes = setup.recovery_codes.join("\n");

  const page = (n: number, title: string, subtitle: string, children: ReactNode) => (
    <Screen key={step} sideTitle="A second lock for your money" sideText="Even with your password, nobody gets in without the code from your phone." step={`Authenticator, step ${n} of 4`} title={title} subtitle={subtitle}>
      {children}
    </Screen>
  );
  // The code in the picture is a sample. When it was typed, say so instead of only "not right".
  const typedSample = error !== null && code === SAMPLE_CODE;
  const check = async (): Promise<void> => {
    if (await run(() => auth.confirmSetup(code, password))) go("save");
  };
  const codeForm = (
    <View className="gap-4">
      {again ? (
        <>
          <InfoBanner text={`Welcome back. Finish setting up ${email}. Type your password again, because it is never kept.`} />
          <TextField label="Password" icon="lock" value={password} onChangeText={setPassword} secure autoComplete="current-password" />
        </>
      ) : null}
      <CodeField label="Code from the app" value={code} onChangeText={setCode} onSubmit={() => void check()} />
      <FormError message={typedSample ? "That is the sample code from the picture. Open your authenticator app and type the code you see there." : error} />
      <PrimaryButton large label="Check my code" busyLabel="Checking your code" loading={busy} disabled={code.length < 6 || (again && !password)} onPress={() => void check()} />
    </View>
  );

  const GetButton = installed ? SecondaryButton : PrimaryButton;
  if (step === "get")
    return page(1, "Get a code app", "A second lock for your money. Even with your password, nobody gets in without the code.", (
      <>
        {again ? <InfoBanner text={`Welcome back. Your account ${email} still needs its authenticator.`} /> : null}
        {noApp ? <InfoBanner tone="warning" text="No code app was found on this phone. Install one first, then link it." /> : null}
        <Card>
          <View className="flex-row items-start gap-3">
            <IconTile icon="shield_lock" tone="teal" />
            <View className="flex-1 gap-1">
              <Text variant="title-md">What is it?</Text>
              <Text variant="body-md" className="text-on-surface-variant">
                Google Authenticator is a free app from Google. It shows a new 6 digit code every 30 seconds. No text message and no internet needed.
              </Text>
            </View>
          </View>
        </Card>
        <GuideStep n={1} title="Tap the button below" text="It opens the page of Google Authenticator in the app store." />
        <GuideStep n={2} title="Install it, then open it once" text="If it asks you to sign in, you can choose to use it without an account." />
        <GuideStep n={3} title="Come back to Arthashastra" text="Then you add Arthashastra to it, with one tap." />
        {installed ? <PrimaryButton large label="I already have it" onPress={() => go("link")} /> : null}
        <GetButton
          large
          label="Get Google Authenticator"
          icon="download"
          onPress={() => {
            void Linking.openURL(authenticatorStore()).catch(() => undefined);
            setNoApp(false);
            if (installed === null) go("link"); // a browser cannot see when it is installed
          }}
        />
        {installed ? null : <SecondaryButton large label="I already have it" onPress={() => go("link")} />}
        <Text variant="body-sm" className="text-center text-on-surface-variant">
          Aegis, Microsoft Authenticator and other code apps work too.
        </Text>
        <TextLink label="Sign in to another account" onPress={() => router.replace("/sign-in")} />
      </>
    ));

  if (step === "link")
    return page(2, "Link it to Arthashastra", "One tap adds your account to the authenticator on this phone.", (
      <>
        {again ? <InfoBanner text={`Welcome back. Your account ${email} still needs its authenticator.`} /> : null}
        <AddToAuthenticator
          installed={installed === true}
          onAdd={() =>
            void linkAuthenticator(setup.otpauth_uri).then((ok) => {
              setNoApp(!ok);
              // In a browser nobody can tell whether an app opened, so this page stays, with the other ways on it.
              if (!ok) go("get");
              else if (Platform.OS !== "web") go("code");
            })
          }
        />
        <GuideStep n={1} title="Tap the button above" text="The code app opens by itself." />
        <GuideStep n={2} title="Add the account when it asks" text="You will then see Arthashastra with a 6 digit code." />
        <GuideStep n={3} title="Remember that code and come back here" text="You type it on the next page." />
        {Platform.OS === "web" ? <SecondaryButton large label="I can see a code" onPress={() => go("code")} /> : null}
        <SecondaryButton large label="It did not open. Show me by hand" onPress={() => go("hand")} />
        <TextLink label="Show a QR code for another phone" onPress={() => go("qr")} />
      </>
    ));

  if (step === "hand")
    return page(2, "Add it by hand", "Copy the key, then follow these steps in the code app.", (
      <>
        <KeyBox secret={setup.totp_secret} />
        <GuideStep n={1} title="Open Google Authenticator and tap the plus sign">
          <View className="items-end rounded-md bg-surface-container-high p-2.5">
            <View className="h-10 w-10 items-center justify-center rounded-md bg-primary">
              <Icon name="add" tone="on-primary" />
            </View>
          </View>
        </GuideStep>
        <GuideStep n={2} title="Tap Enter a setup key">
          <KeyMenuPicture />
        </GuideStep>
        <GuideStep n={3} title="Fill in the boxes">
          <View className="gap-1.5 rounded-md bg-surface-container-high p-3">
            {[
              ["Account name", "Arthashastra"],
              ["Your key", "Hold your finger there, tap Paste"],
              ["Type of key", "Time based"],
            ].map(([name, value]) => (
              <View key={name} className="flex-row gap-3">
                <Text variant="body-md" className="w-[104px] text-on-surface-variant">
                  {name}
                </Text>
                <Text variant="label-lg" className="flex-1">
                  {value}
                </Text>
              </View>
            ))}
          </View>
        </GuideStep>
        <GuideStep n={4} title="Tap Add" text="A 6 digit code for Arthashastra appears." />
        <PrimaryButton large label="I can see a code" onPress={() => go("code")} />
        <TextLink label="Back" onPress={() => go("link")} />
      </>
    ));

  if (step === "qr")
    return page(2, "Link your authenticator", "Use the phone that will show your codes.", (
      <>
        <View className="flex-row flex-wrap items-start gap-5">
          <View className="overflow-hidden rounded-lg">
            <QrCode text={setup.otpauth_uri} size={176} label="Authenticator setup code" />
          </View>
          <View className="min-w-[200px] flex-1 gap-4">
            <GuideStep n={1} title="Install Google Authenticator" text="On that phone, from Google Play or the App Store." />
            <GuideStep n={2} title="Tap the plus sign, then Scan a QR code" />
            <GuideStep n={3} title="Point the phone at this square" />
          </View>
        </View>
        <KeyBox secret={setup.totp_secret} />
        {codeForm}
        {wide ? null : <TextLink label="Back" onPress={() => go("link")} />}
      </>
    ));

  if (step === "code")
    return page(3, "Type the 6 digit code", "The code is in your authenticator app, not on this page.", (
      <>
        <GuideStep n={1} title="Open your authenticator app">
          <OpenAuthenticator />
        </GuideStep>
        <GuideStep n={2} title="Find Arthashastra and remember its 6 digit code">
          <CodePicture email={email} />
        </GuideStep>
        <GuideStep n={3} title="Come back and type that code here" />
        {codeForm}
        <PrivacyNote icon="schedule" text="The code changes every 30 seconds. If it is about to change, wait for the next one." />
        <CodeHelp />
        <TextLink label="Go back and link it again" onPress={() => go("link")} />
      </>
    ));

  return page(4, "Save your backup codes", "If you lose this phone, one of these gets you in. Each works once.", (
    <>
      <Card>
        <View accessibilityLabel="Your backup codes" className="flex-row flex-wrap gap-y-3">
          {setup.recovery_codes.map((c) => (
            <Text key={c} variant="mono-sm" selectable className="w-1/2">
              {c}
            </Text>
          ))}
        </View>
      </Card>
      <View className="flex-row flex-wrap gap-3">
        <CopyButton text={codes} label="Copy all" />
        <SecondaryButton label="Save as file" icon="download" onPress={() => void download("arthashastra-backup-codes.txt", `Arthashastra backup codes for ${email}\nEach works once.\n\n${codes}\n`, "text/plain").catch(() => undefined)} />
      </View>
      <InfoBanner tone="warning" text="Write them on paper or keep them somewhere other than this phone. We cannot show them again." />
      <Pressable accessibilityRole="checkbox" accessibilityLabel="I have saved my codes" aria-checked={saved} accessibilityState={{ checked: saved }} onPress={() => setSaved(!saved)} className={`min-h-[52px] flex-row items-center gap-3 rounded-lg border-[1.5px] px-4 ${saved ? "border-primary" : "border-outline-variant"}`}>
        <Icon name={saved ? "check_circle" : "radio_button_unchecked"} tone={saved ? "primary" : "outline"} />
        <Text variant="title-md">I have saved my codes</Text>
      </Pressable>
      <FormError message={error} />
      <PrimaryButton large label="Finish and open the app" busyLabel="Opening the app" loading={busy} disabled={!saved} onPress={() => void run(() => auth.finishSetup())} />
    </>
  ));
}
