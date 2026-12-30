import { describe, expect, it } from "vitest";
import { AuthHttpError, refreshSession, renewSession, type AuthApi } from "../src/auth/index";

const api = (refresh: () => Promise<unknown>): AuthApi => ({ refresh }) as unknown as AuthApi;
const fails = (e: Error): AuthApi => api(() => Promise.reject(e));

describe("renewing the sign in at an unlock", () => {
  it("tells an ended sign in from a server that did not answer", async () => {
    expect(await renewSession(api(async () => ({ access_token: "t" })))).toEqual({ state: "open", token: "t" });
    expect(await renewSession(fails(new AuthHttpError(401, "no")))).toEqual({ state: "ended" });
    for (const e of [new TypeError("offline"), new AuthHttpError(500, "x"), new AuthHttpError(429, "x")]) expect(await renewSession(fails(e))).toEqual({ state: "unknown" });
  });
  it("still gives a token or null", async () => {
    expect(await refreshSession(api(async () => ({ access_token: "t" })))).toBe("t");
    expect(await refreshSession(fails(new AuthHttpError(401, "no")))).toBeNull();
  });
});
