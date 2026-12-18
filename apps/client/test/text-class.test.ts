import { describe, expect, it } from "vitest";
import { textClass } from "../lib/textClass";

describe("Text colour", () => {
  it("keeps the default colour when the class sets layout only", () => {
    expect(textClass(undefined)).toBe("text-on-surface");
    expect(textClass("flex-1 pr-2")).toBe("flex-1 pr-2 text-on-surface");
    expect(textClass("text-center")).toBe("text-center text-on-surface");
    expect(textClass("mt-1 text-sm")).toBe("mt-1 text-sm text-on-surface");
  });
  it("lets a colour class replace it", () => {
    expect(textClass("text-primary")).toBe("text-primary");
    expect(textClass("mt-2 text-on-surface-variant")).toBe("mt-2 text-on-surface-variant");
    expect(textClass("text-error text-center")).toBe("text-error text-center");
  });
});
