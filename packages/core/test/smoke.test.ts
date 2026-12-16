import { describe, expect, it } from "vitest";
import * as core from "../src/index";

describe("packages/core skeleton", () => {
  it.each(["crypto", "db", "sync", "agents", "ml", "chat"] as const)("%s module loads", (name) => {
    expect(core[name].MODULE).toBe(name);
  });
});
