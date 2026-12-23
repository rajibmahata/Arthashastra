import { describe, expect, it } from "vitest";
// @ts-expect-error a plain script without types
import { problems as check } from "../scripts/check-android-manifest.mjs";

const problems = check as (xml: string) => string[];
const RECEIVER = '<receiver android:name="expo.modules.arthashastrasms.SmsArrivedReceiver" android:exported="true" android:permission="android.permission.BROADCAST_SMS">';
const manifest = (extra = "", app = 'android:allowBackup="false" android:networkSecurityConfig="@xml/n"', inside = RECEIVER): string =>
  `<manifest package="in.rajiblabs.arthashastra"><uses-permission android:name="android.permission.READ_SMS" />${extra}<application ${app}>${inside}</application></manifest>`;

describe("the check of the release manifest", () => {
  it("accepts what we declare", () => {
    expect(problems(manifest())).toEqual([]);
  });
  it("refuses a permission a library brought in", () => {
    expect(problems(manifest('<uses-permission android:name="android.permission.READ_CONTACTS" />'))).toEqual(["permission not declared: android.permission.READ_CONTACTS"]);
  });
  it("refuses backup, plain HTTP and a debug build", () => {
    expect(problems(manifest("", 'android:allowBackup="true" android:debuggable="true" android:usesCleartextTraffic="true"'))).toHaveLength(4);
  });
  it("refuses a new door for other apps, and an unguarded message receiver", () => {
    expect(problems(manifest("", undefined, '<activity android:name="x.Share" android:exported="true">'))).toEqual(["other apps can open x.Share"]);
    expect(problems(manifest("", undefined, RECEIVER.replace(/ android:permission="[^"]*"/, "")))).toEqual(["SmsArrivedReceiver can be started by other apps"]);
  });
  it("refuses a file that is not the merged manifest", () => {
    expect(problems("<manifest/>")).toHaveLength(1);
  });
});
