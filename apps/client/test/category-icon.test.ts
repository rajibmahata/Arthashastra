import { describe, expect, it } from "vitest";
import { categoryLook } from "../lib/categoryIcon";

describe("categoryLook", () => {
  it("matches common categories", () => {
    expect(categoryLook("Food and daily").icon).toBe("restaurant");
    expect(categoryLook("Groceries").icon).toBe("shopping_cart");
    expect(categoryLook("Home loan EMI").icon).toBe("real_estate_agent");
    expect(categoryLook("Needs a label").tone).toBe("neutral");
  });
  it("falls back by direction", () => {
    expect(categoryLook("Zzz", true).tone).toBe("success");
    expect(categoryLook("Zzz").icon).toBe("receipt_long");
  });
});
