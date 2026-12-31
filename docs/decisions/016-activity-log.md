# 016 Activity log: duplicates, the payments behind a total, and signs

Date: 2026-12-23 (CR-060). The owner picked the design, with a sign of its own for each kind of payment.

## Decided
- **The sign says what a payment is, not which way the bank moved it.** Expense has a minus, income and refund a plus, invested an outward arrow, own account two arrows. A plus on an investment would read as earnings.
- **The bank direction is never rewritten.** A statement of the same payment must still match it, and balances are worked out from it. A debit counts as income only when your own label says so (`views/flow.ts`); a rule or the model cannot do it. Money that arrived is never offered as an expense or an investment.
- **Likely duplicates are asked about, not hidden.** Only identical messages within 10 minutes are still marked without asking (decision in CR-054). `suspectedDuplicates` needs the same amount, direction and account, and stays quiet when the reference numbers or the balances after differ. "Both are real" is kept in `settings`, not in a new column, so older phone builds still accept synced rows.
- **Mark all is a reviewed list, not one blind tap (CR-090).** Every likely copy is ticked, any can be unticked, and Undo all puts them back without remembering them as real. A pair answered on another device in the meantime is skipped, so both sides are never hidden.
- **A marked duplicate stays in All, crossed out.** It is in no total and in no other list.
- **Every total opens `/payments`**, which uses the same clauses as the total, so the list always adds up to it. Estimates (Recurring) and balances (Wealth) are not sums of payments and do not open.

## Fixed on the way
- A remembered label or a new category brought a marked duplicate back into the totals.
- "Not a duplicate" on an identical message was undone by the next sync.
- On the web, every popup had no background: a Modal is drawn outside the element that carries the colours.
