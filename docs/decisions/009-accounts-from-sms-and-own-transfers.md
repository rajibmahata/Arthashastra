# 009 - Accounts found from messages, and moves between own accounts

Status: accepted. Steps 1 (pairing, section B) and 2 (section A, with change and delete) built on branch own-account-moves. Step 3 (balances and moves on the Accounts screen) built.

## Problem
1. Accounts are only matched today, never created from messages. `accountFor` in `packages/core/src/agents/ledger.ts` returns null when no registered account has the same last 4 digits and bank, so a message from a new account creates a transaction with no account.
2. The rule "debit on own account A and credit on own account B, same amount, within 2 days is a self transfer" is written in `docs/06-CLASSIFICATION-RULES.md` but not implemented. A move between two own banks therefore counts as spending on one side and income on the other.

## Decision
### A. Accounts suggested from messages
- When a bank message parses with a bank (from the sender header) and an account or card last 4, and no registered account matches, create an account with `source = "sms"` and `needs_review = 1`. Name: bank name plus last 4, for example "HDFC Bank ending 1234". No full account number is ever stored (rule 4).
- The Accounts list shows these under "Found from your messages" with a Keep button and a Delete button. Keep clears `needs_review`. Delete removes the account (soft delete, syncs) and moves its transactions to "No account", and a deleted last 4 is remembered (`ignored_accounts`) so the same message does not bring it back.
- Cards and bank accounts are told apart by the message wording (card, A/c, UPI).
- Display name is the owner editable `display_name`; the app only suggests it.
- Wrong guess is cheap: one tap to delete, nothing else changes.

### B. Moves between own accounts are not spending
- New device agent step `pairOwnMoves` (runs after label, in the pipeline): a debit and a credit, different own accounts, same amount in paise, within 2 days, both unpaired. Both legs get `flow_type = own_move`, category Self transfer, `label_source = rule`, `rule_id = own_move.pair`, a link `paired_with`, and confidence 0.95.
- Also by identity: a payee that is an own UPI ID or account number tail (`payment_ids`) gives own_move even when the other leg has not arrived yet. Credit card bill payments and wallet top-ups follow the existing rules.
- One sided case: if only one leg is seen and the payee looks like the owner (same name as the account holder), mark it "Looks like your own move" for review, not spending.
- Own moves never count in spending or income (validation V4). They show in a new "Account balances" view as money moving, with the balance of each account.
- The owner can unpair a wrong pairing (Not my own account) and the legs go back to spending and income. Edits are labels with provenance (`label_source = user`) and are never overridden.

### C. Design and tracking
- Data: `accounts.source`, `accounts.needs_review`, `transactions.paired_with`, table `ignored_accounts`. A device migration; all tables stay in the sync set, so deletes and keeps travel between devices.
- Screens: Accounts (found list, Keep, Delete), Activity filter "Own moves" (exists as `own`), transaction detail "Paired with" and "Not my own account", Home shows "Moved between your accounts" as a separate line, never in spending.
- Tests first: parity fixture of invented messages (new bank and last 4, card vs account, repeated message after delete); pairing cases (same amount two days apart, different amounts, three candidates, one leg only, same account both sides, unpair); property: total spending is unchanged when an own move is added.
- Docs: 03 data model, 06 rules (the pairing rule moves from written to built), 11 UI spec, USER-GUIDE, progress, this record. Every step is a row in `docs/CHANGE-REQUESTS.md`.

## Milestones
1. Pairing agent and migration, with tests (the biggest effect on correct totals).
2. Accounts from messages, with Keep and Delete.
3. Account balances view and Home line.
4. Daily and monthly Home graphs and suggestions (CR-024) use these corrected totals, so they come after step 1.

## Limits
Last 4 digits can collide (two banks, same digits): the sender bank breaks the tie, and an unclear one is left for review. Amounts equal by chance (two 5,000 moves a day apart) can pair wrongly: the owner can unpair, and ambiguous cases are not paired.

## Changes after the product owner review (2026-12-18)
- A credit labelled as income is never paired automatically (a salary must not vanish into a move). Decided by the product owner as the safe default; the owner can say otherwise.
- An ambiguous debit (more than one possible credit) is put in the review queue (`status = needs_review`).
- Unpair writes `-` on the legs it touches. It blocks that leg from being paired again, not only that pair; it does not set a user label. Known limit: a leg wrongly paired cannot later be paired with its true other side until the owner labels it by hand.
- Delete account keeps a label the owner set by hand on the other leg of a pairing (only the link is removed).
- Money sent to people is its own share ("Sent to people"), not a need and not a want. Cash, charges, other and unlabelled payments are shown as "Other". Wants are food and dining, shopping, entertainment, travel, personal care, gifts, subscriptions.
- Not built from the plan, with the reason: the fixture of invented messages for found accounts (the 10 tests in accounts-found.test.ts use inline invented messages instead), and the property test "spending unchanged when an own move is added" (covered by the own-moves test that checks spending drops to zero and returns on unpair).
- Known limit with several devices: each device runs pairing and account suggestion on what it has synced so far, so a one sided pairing or a duplicate found account is possible for a short time. The dismissed suggestions and the wants limit are single settings rows created per device, so two devices that set them before syncing can lose one choice. Low risk with one phone (Phase 1).
