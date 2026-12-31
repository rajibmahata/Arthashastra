# 022 Moves between accounts, lent money and recurring costs

Date: 2026-12-31 (CR-079). The owner asked to check how money moved between accounts and recurring costs are worked out. 22 gaps were found and all were approved to be fixed, with money labelled as lent on its own line.

## Decided
- **Ask, do not guess.** Two payments are joined by themselves only with the same reference, or with the same amount close in time when neither names a shop or another person. Anything else waits for you.
- **Both sides change together.** A label that makes one side something else sets the other side free, and undo puts both back.
- **You can name the other account.** The app then writes that side itself (a mirror row) so both balances are right. When the bank reports it, the real record takes its place.
- **A card bill is a move only when the card is in the app.** Otherwise the bill is the only trace of that spending, so it stays spending.
- **Card dues lower net worth.** They are worked out from known payments, or from the figure you type.
- **Lent money is outside both totals** and never changes what is left to spend. Only your label makes a payment lent. What comes back from the same person counts as returned up to what is still out.
- **Recurring means a commitment.** Food, groceries, shopping, travel and fuel are habits and are left out. SIPs are savings and card bills would count purchases twice, so both are listed but not in fixed costs.
- **No new columns.** Older phones refuse unknown columns in sync, so your changes to an entry are kept as settings, and helper rows have ids that every device makes the same.

- **Taking back your label reaches every device.** Your label beats an automatic one in sync, so a label you clear is first written as yours without a category, which can replace it (`agents/label-clear.ts`). The side you did not touch is labelled `ownership`, not `user`.
- **The fee inside a move counts once**, as spending, and is taken off the money moved.

## Limits
A payment made in an app that sends no message is not seen, so it can show as not seen yet until you tap I paid this. Card dues are only as complete as the messages and statements read. A phone on an older version can switch entries back until it is updated.
