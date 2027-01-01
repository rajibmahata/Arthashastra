# 06 - Categories, Classification and Validation Rules

## Category taxonomy (seed)

Level 1 flow types (system, fixed): `income`, `spending`, `emi`, `investment`, `transfer_person`, `own_move`, `refund`.

### What counts as income, spend and moved (decision 012)

The side of a payment decides whether it counts; the category only explains it. One definition in `packages/core/src/views/flow.ts`, used by every screen:

| Side | Rule | Counts as |
| --- | --- | --- |
| Money in | credit, flow not `own_move` or `refund` (labelled or not) and not Lending | Income of the month it arrived |
| Money out | debit, flow not `own_move` or `refund` (labelled or not) and not Lending, including `emi` and `investment` | Spend |
| Moved | flow `own_move` (pairing, own name, card bill, wallet top up, own UPI ID, an account you named) | Neither; each move counts once, on the sending side, or on the receiving side when only that one is known |
| Lent | category Lending, both ways | Neither; its own line on Home (CR-079) |

| Flow type | Level 2 categories |
| --- | --- |
| income | Salary, Interest, Cashback, Dividend, Other income |
| spending | Food and dining, Groceries, Transport and fuel, Shopping, Bills and utilities, Rent and housing, Health, Education, Subscriptions, Travel, Entertainment, Insurance, Tax, Cash, Fees and charges, Personal care, Gifts and donations, Other, Credit card bill |
| emi | Home loan, Car loan, Personal loan, Education loan, Card EMI, Other loan |
| investment | Mutual funds, Stocks and ETFs, PPF, EPF, NPS, FD and RD, Gold, PLI (Postal Life Insurance), Other investment. Choosing Other investment on a payment lets you type a name (up to 40 characters); it is kept as your own investment category (`investment.own_*`, `is_system` 0, synced like any row) and can be picked again. The same name gives the same category |
| transfer_person | Family, Friends, Rent to landlord, Lending, Other person |
| own_move | Self transfer, Credit card bill, Wallet top-up |
| refund | Refund, Reversal |

**Credit card bill is one choice on screen and two categories inside (CR-081, decision 024).** `spending.credit_card_bill` counts as spending. `own_move.credit_card_bill` counts nowhere, because the purchases on the card do. `cardBillCategory` picks the one that fits, and the payment has a button to say otherwise. Neither is ever income. A credit you label by hand with a spending category is an expense: the app read the message the wrong way round.

**When it counts (CR-086, decision 027).** The purchases decide, not the card: with a purchase of that card in the 62 days before the bill it is not counted, otherwise it is an expense (rule `spending.card_bill_no_purchases`). The messages of the bank and of the card about one bill are linked and count once, on the bank side. `countBillsOnce` in `card-bills.ts` works this out on each run and never changes a label of yours.

Level 3 = merchant or instrument, created automatically.

## Normalisation of counterparty text

1. Uppercase, collapse spaces.
2. Remove prefixes: `UPI/`, `UPI-`, `IMPS/`, `NEFT/`, `POS `, `ECOM `, `BIL/`, `ONL/`, `ACH/`, `NACH/`.
3. Remove reference numbers (runs of 6+ digits), dates, city names list, suffixes `PVT LTD`, `PRIVATE LIMITED`, `LTD`, `INDIA`, `IN`.
4. UPI handle: split `name@bank`; personal if local part is a 10-digit phone or matches a person name pattern and no merchant match.
5. rapidfuzz `token_set_ratio >= 90` against merchant_directory and existing counterparties.

## Bank short-code dictionary

| Code | Mode | Meaning |
| --- | --- | --- |
| UPI, UPI/P2A, UPI/P2M | upi | UPI to person (P2A) or merchant (P2M) |
| IMPS, NEFT, RTGS | imps / neft / rtgs | Bank transfer |
| NACH DR, ACH DR, ACH-DR, ECS | nach / ecs | Auto-debit mandate |
| SI | si | Standing instruction |
| POS | pos | Card swipe |
| ECOM, ONLINE | ecom | Online card payment |
| ATM WDL, ATW, NWD, CASH WDL | atm | Cash withdrawal |
| BIL, ONL, BPAY, BBPS | bill | Bill payment |
| INFT, MMT, TPT | internal | Internal / mobile / third-party transfer within bank |
| CHQ, CLG, CTS | cheque | Cheque clearing |
| REV, RVSL, REVERSAL | (inherits) | Reversal of earlier transaction |
| CHRG, FEE, GST ON, SMS CHGS | other | Bank charges |
| INT.PD, INT CR, CR INT | other | Interest credited |
| MANDATE, AUTOPAY | upi / nach | Recurring mandate |

## Rule engine

Rules are rows in the device `rules` table (synced, encrypted) and are sent as a rules snapshot with each /process/* request. Layers 1 to 5 and 7 run on the server statelessly; layer 6 runs on the device. Rules have `layer`, `priority`, `conditions` (JSON) and `action` (JSON). First match wins in this layer order:

| Layer | Name | Source | Example |
| --- | --- | --- | --- |
| 1 | user | User corrections | counterparty_hmac = X -> Food and dining / Swiggy |
| 2 | ownership | Registered own accounts, cards, UPI IDs | counterparty in own payment_ids -> own_move / Self transfer |
| 2b | memory | Your hand labels and notes, on the device only (`packages/core/src/ml/memory.ts`, CR-050): exact note, then k-nearest neighbours (k 5, cosine over TF-IDF of payee words, note words, mode and codes, at least 2 agreeing labels) | note "monthly sip" -> Mutual funds; two hand labels for a payee -> same category for the next one |
| 3 | structural | System rules on codes and keywords | mode = nach AND counterparty.kind in (bank, nbfc) -> emi |
| 4 | recurrence | recurring_series | belongs to active series kind=subscription -> Subscriptions |
| 5 | directory | merchant_directory | SWIGGY -> Food and dining |
| 6 | ml | Device inference from server-trained weights (scikit-learn on /ml/train) | TF-IDF(char 3-5 grams of normalised text + mode + amount bucket) -> LogisticRegression |
| 7 | llm | GPT-5 nano (optional) | masked text + fixed category list, JSON schema output |
| 8 | review | User | needs_review |

Condition operators: `eq`, `in`, `contains_any`, `regex`, `amount_between`, `direction`, `mode_in`, `counterparty_kind_in`, `day_of_month_between`, `same_amount_as_series`.

Layer 2b runs on the device between the server answer for layers 1 and 2 and the answer for layers 3 to 5, so what you taught the phone beats a system rule but never your own rule or your own accounts. It labels with `label_source` `ml` and `rule_id` `memory.note` or `memory.nearest`, learns only from labels you set by hand (`user.manual`), and its confidence is 1 for an exact note or the vote share times the closest similarity. Notes and payee names never leave the phone for it.

Confidence: layers 1 to 3 = 1.0; layer 4 = 0.95; layer 5 = 0.9; layer 6 = model probability; layer 7 = min(model stated, 0.85). Auto-accept threshold 0.80.

## Identification rules (structural layer)

| Type | Conditions (all must match) | Action |
| --- | --- | --- |
| Salary | credit; mode in (neft, imps, rtgs); payer = configured employer OR same payer monthly within +/-5 days and +/-20% amount | income / Salary |
| EMI | debit; mode in (nach, ecs, si) OR text contains EMI/LOAN; payee kind in (bank, nbfc) | emi / loan by lender, link loans row |
| SIP | debit; mode in (nach, ach, upi mandate); payee matches BSE STAR MF, NSE MFSS, AMC names, CAMS, KFINTECH, broker | investment / Mutual funds, status confirmed when CAS purchase same amount (less stamp duty) within 7 days |
| Broker funding | debit to broker (directory kind=broker) | investment / Stocks and ETFs |
| PPF / NPS / RD / FD | contains PPF, NPS, PRAN, RD, FD, TERM DEPOSIT | investment / matching category |
| PLI | debit, not a card or ATM payment, payee not a person; contains PLI, RPLI or POSTAL LIFE (INSURANCE). Runs before the insurance premium rule (`sys.investment.pli`) | investment / PLI (Postal Life Insurance) |
| Credit card bill | debit on a bank account whose name says it is a card bill (CRED, CREDIT CARD, CC PAYMENT). A bare CARD PAYMENT needs the last 4 digits or the bank of a card in the app, so a metro or gift card is not one. Only when a card is in the app; otherwise the bill is spending / Credit card bill, rule id `spending.card_bill_words` (CR-081) | own_move / Credit card bill, rule id `own_move.card_bill_words`. Built: `labelCardBills` (CR-079) |
| Card credit | credit on a credit card account: refund words or a shop name. Also a credit on no known account whose message says it went to your credit card (CR-081), but not a loan, reward or cashback | refund / Refund, rule id `refund.card_credit`; a bill payment is own_move / Credit card bill, rule id `own_move.card_payment`. Cashback keeps its own rule. Built: `labelCardCredits` (CR-063) |
| Same reference | debit and credit on two own accounts, same amount and reference number, within 5 days | own_move / Self transfer, rule id `own_move.reference`, confidence 0.99 |
| Category in an own list | the category word in an uploaded payment list | that category, rule id `import.category`, confidence 0.9, only when the payment has no label |
| Self transfer | debit on own account A and credit on own account B, same amount, within 2 days (4 when a weekend lies between) | own_move / Self transfer (both legs). Built: `pairOwnMoves` (packages/core/src/agents/own-moves.ts), rule id `own_move.pair`, confidence 0.95. Equal moves on days near each other are matched in time order when both sides have the same number; otherwise they are asked about. A payment that names a shop or another person is not paired by amount. Cash, ATM and debit card payments are never one side. A label set by hand is never changed. A leg already labelled card bill or wallet top-up keeps that label and the other leg takes it. "Not my own account" writes `-` in `paired_with` on both legs and they are never paired again |
| Transfer with a fee | the credit is lower by a small bank fee, and the debit is a bank transfer (NEFT, IMPS, RTGS) or a known move | both sides own_move, rule id `own_move.pair_less_fee`; the fee is a row of its own, spending / Charges, rule id `own_move.fee` |
| To your account | a debit that says "to a/c xx5678" (payee `Account ending 5678`) and 5678 is surely an account of yours: you kept it, or a message showed a debit, a balance or a payer on it (CR-092) | own_move / Self transfer, rule id `own_move.own_account`, confidence 0.95. After an hour without a report of the other side it is written as a mirror. A rule you made the app remember for that number goes first |
| Proven UPI ID | a UPI ID that once stood on a move joined by its reference number, unless you labelled a payment of it otherwise (CR-092) | own_move / Self transfer, rule id `own_move.own_upi`, confidence 0.95 |
| Credit told twice | a credit next to the credit of a move: same account and amount, and the same balance within a day, or within 30 minutes with a reference in only one of them. No other reference, balance, way of payment or person on it (CR-092) | excluded as a duplicate, rule id `own_move.told_twice`. Not a duplicate puts it back. When its own debit turns up it comes back by itself |
| Note about a payee | "NEFT money transfer Ref N credited to A/c XX4444": same reference and amount as a payment of yours, and the account is not surely yours (CR-092) | joined to that payment, which stays spending. The guessed account is removed. The settings row `payee_note:<id>` tells the other devices |
| You named it | you chose the other payment or the other account | own_move, rule id `own_move.you`, label_source user |
| Cash deposit | cash paid into a bank account while cash is tracked | own_move / Self transfer, rule id `own_move.cash_deposit` |
| Payment came back | credit of the same amount from the same payee on the same account within 3 days of the debit | refund, rule id `refund.returned` |
| Lent money came back | credit from a person you lent to, up to what is still out | transfer_person / Lending, rule id `transfer_person.lent_back` |
| Transfer to person | debit; mode in (upi, imps, neft); counterparty kind = person; no directory match | transfer_person / Other person; if monthly repeat -> ask Rent or Family |
| Subscription | MANDATE/AUTOPAY OR recurring merchant same amount monthly/yearly | spending / Subscriptions, recurring |
| Cooking gas | debit; mode in (upi, bill, ecom); text names Indian Oil, Bharat Petroleum or Hindustan Petroleum but no pump, petrol, diesel or FASTag; amount above Rs 800 and below Rs 1,250 and not a multiple of Rs 50. Anything else from these companies stays Transport and fuel. The amount is a guess from the price of a 14.2 kg cylinder, so check the range when prices move a lot (`sys.bills.cooking_gas`, CR-085) | spending / Bills and utilities |
| Insurance | payee kind insurer OR contains PREMIUM | spending / Insurance |
| Tax | contains TDS, ADVANCE TAX, CBDT, SELF ASSESSMENT, CHALLAN | spending / Tax |
| Cash | mode = atm | spending / Cash |
| Fees | contains CHRG, FEE, GST ON, SMS CHGS AND payee = own bank AND amount < INR 5,000 | spending / Fees and charges |
| Refund | credit; contains REV/REFUND/REVERSAL OR matches earlier debit same counterparty and amount within 60 days | refund, linked to original |
| Interest / cashback | credit; contains INT.PD, INT CR, CASHBACK | income / Interest or Cashback |
| Wallet top-up | debit to a wallet that is in the app | own_move / Wallet top-up, rule id `own_move.wallet_words` |

Ambiguity rule: `AMC` = asset management company if debit >= INR 500 to a fund house; annual maintenance charge if small debit by own bank.

## Validation rules

| ID | Rule | On failure |
| --- | --- | --- |
| V1 | Balance continuity: balance_after(prev) +/- amount = balance_after(this) per account, ordered by time | Flag gap; create "missing transaction" alert |
| V2 | Statement reconciliation: every statement line maps to one transaction and vice versa for the period | List unmatched both sides in /validation/status |
| V3 | Dedup integrity: no two transactions share the dedup key | Merge, log in audit |
| V4 | No double counting: own_move never counts in spending or income; card swipes count, card bill does not | Test enforced (`test/money-flow.test.ts`) |
| V5 | SIP cross-check: every SIP debit has a CAS purchase within 7 days after next CAS upload | Mark SIP unconfirmed, alert |
| V6 | EMI cross-check: EMI debit amount equals loans.emi_paise +/- 1 rupee | Alert on mismatch |
| V7 | Sanity: amount > 3x 90-day median for category | Unusual spend alert |
| V8 | Salary expected: no salary credit by usual day + 3 | Alert |
| V9 | Confidence gate: confidence < 0.80 -> needs_review, excluded from insights | Review queue |
| V10 | Audit: every label change writes local_audit on the device with rule_id and actor (synced, encrypted) | Hard requirement |

## Accuracy measurement

- `make accuracy` runs `arthashastra.classify.eval` on `services/tests/fixtures/labelled/*.jsonl` (real anonymised transactions with gold labels). Report precision per flow type and overall accuracy. Gate: overall >= 95%, own_move and emi >= 99%.
- Monthly in-app audit: 50 random auto-labelled transactions shown for confirmation; result stored in settings.
