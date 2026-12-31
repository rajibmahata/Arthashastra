# 026 A card bill counts once, and counts when its purchases are missing

Date: 2026-12-31 (CR-086). Refines decisions 022 and 024.

## Context
"Payment received towards your credit card" adds the card to the app. Decision 024 took "the card is in the app" to mean that its purchases are too. A card known only from its bill has none, so the bill counted nowhere.

## Decided
- **Purchases, not the card, decide.** A bill is left out of spending only when the app holds a purchase on that card in the 62 days before it (one month of purchases and the days until it is due). Otherwise it is an expense, `spending.credit_card_bill`, rule `spending.card_bill_no_purchases`.
- **Two messages, one bill.** The debit of the bank and the credit of the card stay linked. The bill counts on the bank side; the card side says so. With only the message of the card, it counts there. This also holds when they are not linked but have the same amount within 5 days.
- **It is worked out again on each run**, so it follows purchases or messages that arrive later. A label you gave is never changed.
- **Taking the two sides apart does not make the card side income.**

## Open
The owner is asked whether a bill should also count when the purchases are in the app. That would count the same money twice in the totals, so the rule stays until there is an answer.

## Limits
A purchase the app missed is not noticed when others of that card are there. A phone on an older version unlinks the two sides until it is updated.
