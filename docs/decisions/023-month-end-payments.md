# 023 Month-end payments that count in the next month

Date: 2026-12-31 (CR-080). The owner asked to move a payment or income of the 30th or 31st to the next month, with a short form in the activity log. Of three options the owner picked moving by hand plus a month-end card.

## Decided
- **Only the month changes, never the bank date.** Balances, statement matching, duplicates and due dates in Recurring use the real date.
- **One definition.** `IN_RANGE` in `views/flow.ts` uses the month you chose, so Home, Activity, categories, the monthly report, Ask and the payments behind a total agree. In the daily graph a moved payment stands on the 1st.
- **The last two days of a month**, so 29 and 30 in a 30 day month and the last two of February. Own moves and duplicates are in no total, so they are not offered.
- **The log shows both ends.** The payment stays in its own month, in grey and not added up, and is at the top of the next month.
- **The card asks once.** From the last two days of the month to the 7th of the next, about payments not asked about yet. Nothing is ticked beforehand and nothing moves without a tap.
- **No new column.** The choice is a settings row with a fixed id, because older phones refuse unknown columns in sync (decision 022).

## Limits
A phone on an older version keeps the choice but still counts the payment in its own month until it is updated. The app does not remember payees; that was the third option and can be added later.
