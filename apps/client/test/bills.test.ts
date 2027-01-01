import { describe, expect, it } from "vitest";
import type { MonthBill } from "@arthashastra/core/src/views/index";
import { billWords, canPay, dayOfMonth } from "../lib/bill-words";

const bill: MonthBill = { id: "b", name: "City Power", kind: "bill", state: "due", paise: 100000, dueOn: "2026-12-20", daysUntil: 2, paidOn: null, leastPaise: null };

describe("words of a bill (CR-099)", () => {
  it("says where it stands", () => {
    expect(billWords(bill)).toBe("Due in 2 days");
    expect(billWords({ ...bill, daysUntil: 9, leastPaise: 62000 })).toBe("Due 20 Dec · at least ₹620");
    expect(billWords({ ...bill, state: "late", daysUntil: -4 })).toBe("4 days overdue");
    expect(billWords({ ...bill, state: "paid", paidOn: "2026-12-19" })).toBe("Paid 19 Dec");
    expect(billWords({ ...bill, dueOn: null, daysUntil: null })).toBe("No due date yet");
  });
  it("offers Paid when it is late or near", () => {
    expect([2, 3, 4].map((daysUntil) => canPay({ ...bill, daysUntil }))).toEqual([true, true, false]);
    expect(canPay({ ...bill, state: "late", daysUntil: -4 })).toBe(true);
    expect(canPay({ ...bill, state: "paid" })).toBe(false);
  });
  it("takes a day of the month", () => {
    expect(["5", " 31 ", "0", "32", "5th", ""].map(dayOfMonth)).toEqual([5, 31, null, null, null, null]);
  });
});
