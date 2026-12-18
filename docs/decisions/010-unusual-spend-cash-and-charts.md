# 010 Unusual spend, cash expenses and clearer charts

Date: 2026-12-18. Status: in review. Requests: CR-034 to CR-038.

## 1. Unusual payments (not fraud detection)

**Question.** Can the app notice payments that look wrong, using small scikit-learn models or nearest neighbour search?

**Proof of concept** (invented history: 11 payees, 6 months, 372 ordinary payments plus 77 planted anomalies: spikes, large first payments, duplicates within minutes, bursts of tiny debits, large night payments). Features use only the past of each payment, as the phone can.

| Method | Top 77 flagged: precision and recall |
| --- | --- |
| Rules on median and MAD per payee, duplicate, burst, night | 81 percent |
| IsolationForest (scikit-learn) | 95 percent |
| Local outlier factor (nearest neighbours) | 71 percent |
| Rules plus IsolationForest | 81 percent |

**Decision.** Ship the explainable rules (`packages/core/src/agents/unusual.ts`) now.
- IsolationForest ranks better, but a tree ensemble cannot be explained in one plain sentence, needs a model file on every phone, and with one person and a few months of data it is mostly noise. The invented set has a clean pattern that real data will not.
- Nearest neighbours were weaker than the rules and cost more.
- Each flag carries its reason in words, so the owner can say "this is fine" and it is remembered and synced.
- The words say "unusual", never "fraud": a statistic cannot know.
- Revisit IsolationForest when the owner has more than about 1,000 confirmed payments: train on the server statelessly, send trees as JSON, and keep the rules as the explanation.

Signals: spike (3 or more earlier payments to the payee, amount above both 3 times the usual and the median plus 8 robust spreads, never under Rs 500), new payee (a first payment of Rs 5,000 or more that is also 5 times the usual), duplicate (same payee and amount within 30 minutes, not autopay), burst (3 or more debits under Rs 100 within 15 minutes), night (adds to another signal, never alone). A payment shows at a score of 2 or more, at most 5 at a time, only for the last 7 days. Own moves, refunds and credits are never looked at.

Already existing: `checkUnusualSpend` in validate.ts raises a notification for a category spike. The new list is for the screen and shares the same "unusual" word; one notification per payment is kept by its alert key.

## 2. Cash expenses

- A cash expense is a debit on a wallet account named Cash (added the first time), labelled by the owner (`user.manual`, confidence 1), source `manual`, mode `cash`, no reference. It sits on its own account, so it never merges with a bank message or statement line.
- Idempotent: the form carries one key; a double tap or retry makes one row (source_hash over the key).
- Amount is parsed from text into whole paise, at most 2 decimals, never a float, at most Rs 1 crore.
- Today keeps the real time; an earlier day is noon India time with the offset stored.
- ATM withdrawals and cash expenses would count the same rupees twice. One switch, `cash.track`, default off. On: ATM withdrawals the app labelled become a move into Cash in hand (`own_move.wallet_top_up`, rule `own_move.cash_withdrawal`) and only what the owner spends counts. Withdrawals labelled by hand are never changed. Cash in hand = withdrawn minus spent, shown below zero when negative rather than hidden.

## 3. Charts and detail

Charts must show small amounts: a day with only a Rs 17.70 charge still shows a bar and its figure; amounts under Rs 100 are shown to the paise. Every bar and every category opens the list of its payments, and each payment opens its detail.
