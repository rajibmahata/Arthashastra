# 012 - Income, spend and moves: boundary first

Status: accepted by the owner on 2026-12-19 (all four steps). Step 1 built.

## Problem
The owner's rules: money between his own accounts (HDFC to Kotak, Kotak to another of his banks) is neither income nor spend; any money that arrives into his accounts from outside is income of that month; spend is only money that leaves to the outside, including loan payments, mutual funds, stocks and IPOs.

On main (4767378) Home counted income only for credits labelled `income`, and the only system rules that label a credit as income are cashback and interest. A salary, a client payment or money from a friend stayed unlabelled and was missing from Home, while an unlabelled debit was counted as spend. Five places (Home, Activity filter, chat, savings, `spendingTotal`) defined income or spend in different ways.

## Decision
"Boundary first": every payment is first sorted by side (in from outside, out to outside, moved between own accounts), then by category. The category explains the totals, it no longer decides whether money counts. Design: Claude Doc "Income, spend and own transfers: classification design".

1. **One definition, income fixed (built).** `packages/core/src/views/flow.ts` holds `MONEY_IN`, `MONEY_OUT`, `MOVED`, `IN_RANGE` and `flowTotals`. Home, the Activity income filter, chat, needs and wants, the spend graphs and `spendingTotal` use it. Any credit that is not an own move or refund is income, labelled or not.
2. **Resolver ladder** (after CR-046 step 2): your word, identity (own UPI, card, wallet, own name, the other last 4), same reference number (`ref_no`), same amount within 2 days (4 over a weekend), move score, default outside. Pairing by lookup instead of every pair. A credit is kept out of pairing only when you or the salary rule labelled it income. New income kinds: Salary rule, From people, From investments, Loan received.
3. **Move score on the phone.** Logistic regression on 15 coded features plus a bias, trained on the phone by Newton steps, labels from your taps (weight 1) and sure rung answers (weight 0.3), kept only if not worse. scikit-learn fits the starting weights and a parity fixture; no data leaves the phone.
4. **Month self check** (after CR-046 step 3): balance change of the accounts in the app must equal income minus spend plus net moves with own accounts outside the app.

Defaults the owner approved with the plan: money back from investments and a loan paid in count as income on their own lines; an IPO counts only when it is debited (a block or unblock never counts).

## Limits of step 1
- A move from an own account that is not in the app and does not carry the owner's name now shows as income until steps 2 and 3 recognise it, or the owner marks it.
- The credit leg of a move can show as income until its debit leg arrives and pairs (pairing runs on every new message).
- Refunds stay out of both totals as before; netting a refund against the spend it reverses is left to step 2, which can find the purchase it belongs to.
