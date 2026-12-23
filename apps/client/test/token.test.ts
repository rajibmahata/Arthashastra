import { describe, expect, it } from "vitest";
import { tokenEnds, tokenKeeper } from "../lib/token";

const NOW = Date.UTC(2026, 11, 22);
const token = (minutes: number, tag = "x"): string => `h.${btoa(JSON.stringify({ sub: "u", exp: NOW / 1000 + minutes * 60, tag })).replace(/=+$/, "")}.s`;

describe("access token", () => {
  it("reads when a token ends, and treats an unreadable one as ended", () => {
    expect(tokenEnds(token(15))).toBe(NOW + 15 * 60_000);
    expect(tokenEnds("")).toBe(0);
    expect(tokenEnds("a.b.c")).toBe(0);
  });

  it("keeps a good token and swaps one that is about to end", async () => {
    let calls = 0;
    const next = token(30, "new");
    const fresh = tokenKeeper(async () => (calls++, next), () => NOW);
    expect(await fresh({ accessToken: token(15) })).toBe(token(15));
    expect(calls).toBe(0);
    const old = { accessToken: token(0) };
    expect(await fresh(old)).toBe(next);
    expect(await fresh(old)).toBe(next); // remembered, not asked for again
    expect(calls).toBe(1);
  });

  it("asks once when many calls arrive together: a second refresh would end the session", async () => {
    let calls = 0;
    const fresh = tokenKeeper(async () => { calls++; await Promise.resolve(); return token(15, "new"); }, () => NOW);
    const s = { accessToken: "" };
    await Promise.all([fresh(s), fresh(s), fresh(s)]);
    expect(calls).toBe(1);
  });

  it("gives back what it has when a refresh is not possible, and tries again next time", async () => {
    let calls = 0;
    const fresh = tokenKeeper(async () => { calls++; throw new Error("offline"); }, () => NOW);
    const s = { accessToken: token(-1) };
    expect(await fresh(s)).toBe(s.accessToken);
    await fresh(s);
    expect(calls).toBe(2);
    expect(await fresh(null)).toBe("");
  });
});
