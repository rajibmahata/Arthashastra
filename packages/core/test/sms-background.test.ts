import { beforeEach, describe, expect, it } from "vitest";
import type { Notifier } from "../src/agents/alerts";
import type { LabelEnv } from "../src/agents/label";
import { backgroundSms, lazyToken } from "../src/agents/sms-background";
import type { InboxReport } from "../src/agents/sms-sync";
import { emptyReport } from "../src/agents/capture";
import { FakeServer, device, newKey } from "./helpers";

const NOW = Date.parse("2026-12-18T10:00:00+05:30");
const notifier: Notifier = { permission: async () => true, show: async () => undefined } as unknown as Notifier;

let env: LabelEnv;
let syncs: number;

beforeEach(async () => {
  const server = new FakeServer();
  const d = await device(server, await newKey(), "dev-a", () => NOW);
  syncs = 0;
  const real = d.engine.sync.bind(d.engine);
  d.engine.sync = async () => {
    syncs += 1;
    return real();
  };
  env = { db: d.db, engine: d.engine, api: {} as never, hash: (t) => t, now: () => NOW };
});

const report = (over: Partial<InboxReport> = {}): InboxReport => ({ ...emptyReport(), read: 0, ...over });

describe("background run for new bank messages", () => {
  it("does nothing, and never touches the network, when no message arrived", async () => {
    const r = await backgroundSms(env, { importSms: async () => report(), notifier }, NOW);
    expect(r).toEqual({ read: 0, recorded: 0, synced: false, pipeline: null });
    expect(syncs).toBe(0);
  });

  it("does not sync when the new messages were not bank messages", async () => {
    const r = await backgroundSms(env, { importSms: async () => report({ read: 5, dropped: 5 }), notifier }, NOW);
    expect(r.read).toBe(5);
    expect(r.recorded).toBe(0);
    expect(syncs).toBe(0);
  });

  it("records, then syncs exactly once", async () => {
    const r = await backgroundSms(env, { importSms: async () => report({ read: 3, created: 2, merged: 1 }), notifier }, NOW);
    expect(r.recorded).toBe(3);
    expect(r.synced).toBe(true);
    expect(r.pipeline).not.toBeNull();
    expect(syncs).toBe(1);
  });

  it("a failed sync is not an error: the records stay local for the next sync", async () => {
    env.engine.sync = async () => {
      throw new Error("offline");
    };
    const r = await backgroundSms(env, { importSms: async () => report({ read: 1, created: 1 }), notifier }, NOW);
    expect(r).toMatchObject({ recorded: 1, synced: false });
  });

  it("an offline or failing read is not an error and syncs nothing", async () => {
    const r = await backgroundSms(
      env,
      {
        importSms: async () => {
          throw new Error("no network");
        },
        notifier,
      },
      NOW,
    );
    expect(r).toEqual({ read: 0, recorded: 0, synced: false, pipeline: null });
    expect(syncs).toBe(0);
  });

  it("no SMS permission means nothing to do", async () => {
    const r = await backgroundSms(env, { importSms: async () => null, notifier }, NOW);
    expect(r.recorded).toBe(0);
    expect(syncs).toBe(0);
  });
});

describe("lazyToken", () => {
  it("asks for a token only when first used, and only once", async () => {
    let asked = 0;
    const get = lazyToken(async () => {
      asked += 1;
      return "tok";
    });
    expect(asked).toBe(0);
    expect(await get()).toBe("tok");
    expect(await get()).toBe("tok");
    expect(asked).toBe(1);
  });

  it("a missing token becomes an empty one, so the call is refused by the server instead of crashing", async () => {
    expect(await lazyToken(async () => null)()).toBe("");
  });
});

describe("native receiver stays in step with the app filter", () => {
  it("uses the same sender pattern as sms-filter.ts", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const kotlin = readFileSync(
      resolve(__dirname, "../../../apps/client/modules/arthashastra-sms/android/src/main/java/expo/modules/arthashastrasms/SmsSyncScheduler.kt"),
      "utf8",
    );
    const ts = readFileSync(resolve(__dirname, "../src/agents/sms-filter.ts"), "utf8");
    const pattern = "^(?:[A-Z]{2}-)?([A-Z0-9]{6})(?:-[STG])?$";
    expect(kotlin).toContain(pattern);
    expect(ts).toContain(pattern);
  });
  it("the inbox reader returns bank senders only, so personal texts never reach the app", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const reader = readFileSync(
      resolve(__dirname, "../../../apps/client/modules/arthashastra-sms/android/src/main/java/expo/modules/arthashastrasms/SmsModule.kt"),
      "utf8",
    );
    expect(reader).toMatch(/if \(!SmsSyncScheduler\.matchesHeader\(sender, headers\)\) continue/);
    const client = readFileSync(resolve(__dirname, "../../../apps/client/lib/sms.ts"), "utf8");
    expect(client).toMatch(/readInbox\(since, limit, \[\.\.\.BANK_HEADERS\]\)/);
  });
  it("never reads the message text", async () => {
    const { readFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const receiver = readFileSync(
      resolve(__dirname, "../../../apps/client/modules/arthashastra-sms/android/src/main/java/expo/modules/arthashastrasms/SmsArrivedReceiver.kt"),
      "utf8",
    );
    expect(receiver).not.toMatch(/messageBody|displayMessageBody/);
  });
});
