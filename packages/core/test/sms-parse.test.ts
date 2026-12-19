import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { phoneReadsSms, readSms } from "../src/sms/index";
import { parseSms } from "../src/sms/parse";
import type { ProcessApi } from "../src/agents/process-api";

interface Case {
  body: string;
  received_at: string;
  expected: Record<string, unknown> & { status: string };
}
const CASES = JSON.parse(readFileSync(new URL("../../../fixtures/sms-parse-parity.json", import.meta.url), "utf8")) as Case[];

describe("phone SMS reader gives what the Python reader gives", () => {
  it("has the whole corpus", () => {
    expect(CASES.length).toBeGreaterThanOrEqual(100);
  });
  it.each(CASES.map((c) => [c.body.slice(0, 50).replace(/\n/g, " "), c] as const))("%s", (_name, c) => {
    const r = parseSms(c.body, c.received_at);
    const { status, ...fields } = c.expected;
    expect(r.status).toBe(status);
    if (r.status === "parsed") {
      const { occurred_at, ...rest } = r.transaction;
      const { occurred_at: wantAt, ...wantRest } = fields;
      expect(rest).toEqual(wantRest);
      expect(Date.parse(occurred_at)).toBe(Date.parse(String(wantAt)));
    } else {
      expect(r).toEqual({ status, reason: fields["reason"] });
    }
  });
});

describe("local reader", () => {
  const at = "2026-12-15T10:15:30+05:30";
  it("answers like /process/sms and filters like it", () => {
    const out = readSms([
      { sender: "VM-HDFCBK-S", body: "Rs.250.00 debited from A/c XX1234 on 15-12-26 to SWIGGY via UPI. Ref 634812345678", received_at: at },
      { sender: "VM-HDFCBK-S", body: "123456 is your OTP. Do not share", received_at: at },
      { sender: "Mom", body: "Rs 100 debited from A/c XX1234", received_at: at },
    ]);
    expect(out.map((r) => r.status)).toEqual(["parsed", "filtered", "filtered"]);
    expect(out[0]!.transaction?.counterparty_raw).toBe("SWIGGY");
  });
  it("never calls the network", async () => {
    const calls: string[] = [];
    const trap = new Proxy({}, { get: (_t, k) => () => (calls.push(String(k)), Promise.reject(new Error("network")) ) }) as unknown as ProcessApi;
    const api = phoneReadsSms(trap);
    const r = await api.sms([{ sender: "VM-HDFCBK-S", body: "Rs.250.00 debited from A/c XX1234 on 15-12-26 to SWIGGY. Ref 634812345678", received_at: at }]);
    expect(r[0]!.status).toBe("parsed");
    expect(calls).toEqual([]);
  });
});
