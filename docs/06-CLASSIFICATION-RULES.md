# 06 - Categories, Classification and Validation Rules

## Category taxonomy (seed)

Level 1 flow types (system, fixed): `income`, `spending`, `emi`, `investment`, `transfer_person`, `own_move`, `refund`.

| Flow type | Level 2 categories |
| --- | --- |
| income | Salary, Interest, Cashback, Dividend, Other income |
| spending | Food and dining, Groceries, Transport and fuel, Shopping, Bills and utilities, Rent and housing, Health, Education, Subscriptions, Travel, Entertainment, Insurance, Tax, Cash, Fees and charges, Personal care, Gifts and donations, Other |
| emi | Home loan, Car loan, Personal loan, Education loan, Card EMI, Other loan |
| investment | Mutual funds, Stocks and ETFs, PPF, EPF, NPS, FD and RD, Gold, Other investment |
| transfer_person | Family, Friends, Rent to landlord, Lending, Other person |
| own_move | Self transfer, Credit card bill, Wallet top-up |
| refund | Refund, Reversal |

Level 3 = merchant or instrument, created automatically.

## Normalisation of counterparty text

1. Uppercase, collapse spaces.
2. Remove prefixes: `UPI/`, `UPI-`, `IMPS/`, `NEFT/`, `POS `, `ECOM `, `BIL/`, `ONL/`, `ACH/`, `NACH/`.
3. Remove reference numbers (runs of 6+ digits), dates, city names list, suffixes `PVT LTD`, `PRIVATE LIMITED`, `LTD`, `INDIA`, `IN`.
4. UPI handle: split `name@bank`; personal if local part is a 10-digit phone or matches a person name pattern and no merchant match.
5. rapidfuzz `token_set_ratio >= 90` against merchant_directory and existing counterparties.

Seeded directory patterns are stored already normalised (upper case, single spaces, at least 4 characters, never an IFSC bank code) and are exempt from the suffix and city stripping of step 3. So M6 matches them against the text after steps 1 and 2 and the removal of reference numbers and dates, before suffixes and cities are stripped (`AIR INDIA` keeps `INDIA`).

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

The full list with meanings, including the keywords the rules below need, is `parsers/sms/codes.py`. Only these words are kept from a message (`transactions.codes`).

## Supported banks (SMS)

| Bank | State |
| --- | --- |
| Any sender on `parsers/sms/senders.py` | One generic set of patterns (`parsers/sms/parse.py`), tested only on made-up messages in `fixtures/sms/synthetic/`. No bank is verified against real SMS yet |

## Rule engine

Rules are rows in `rules` with `layer`, `priority`, `conditions` (JSON) and `action` (JSON). First match wins in this layer order:

| Layer | Name | Source | Example |
| --- | --- | --- | --- |
| 1 | user | User corrections | counterparty_hmac = X -> Food and dining / Swiggy |
| 2 | ownership | Registered own accounts, cards, UPI IDs | counterparty in own payment_ids -> own_move / Self transfer |
| 3 | structural | System rules on codes and keywords | mode = nach AND counterparty.kind in (bank, nbfc) -> emi |
| 4 | recurrence | recurring_series | belongs to active series kind=subscription -> Subscriptions |
| 5 | directory | merchant_directory | SWIGGY -> Food and dining |
| 6 | ml | scikit-learn | TF-IDF(char 3-5 grams of normalised text + mode + amount bucket) -> LogisticRegression |
| 7 | llm | GPT-5 nano (optional) | masked text + fixed category list, JSON schema output |
| 8 | review | User | needs_review |

Condition operators: `eq`, `in`, `contains_any`, `regex`, `amount_between`, `direction`, `mode_in`, `counterparty_kind_in`, `day_of_month_between`, `same_amount_as_series`.

### Engine as built (M6, `classify/`)

- `normalise.py`: upper case, `/` as space, channel prefixes (UPI, IMPS, P2M and so on), numbers of 6 or more digits and dates removed, trailing company words (PVT, LTD, INDIA) and a city list stripped for `name`. Directory matching uses the text before suffix and city stripping.
- `engine.py`: pure functions over a `TxnView`. Layers 1 to 4 by priority inside a layer; layer 5 matches the longest pattern as a whole word, then a typo check (ratio 90 or more on patterns of 6 or more characters, never banks or NBFCs). Directory labels apply to debits only (confidence 0.90); layers 1 to 3 give 1.0, layer 4 gives 0.95.
- Layer 6 (`ml.py`) learns from the labels the owner set or confirmed; it never decides an own move, and below confidence 0.50 it says nothing. With no model everything below layer 5 waits in the review queue.
- Layer 7 (`llm.py`): confidence is capped at 0.85; the reply must be a key of the fixed list.
- History rules (salary, self-transfer pairing, refund match, card bill by statement due date) need the recurring agent and the employer name: M7. Until then those transactions follow the structural rules or wait for review.
- `seeds.py` builds an engine from the seed files, so `make accuracy` needs no database.

### Condition format (M2)

`conditions` is `{"all": [node, ...]}`. A node is a group (`{"all": [...]}`, `{"any": [...]}` or `{"not": node}`, which negates one node) or a test `{"op", "value", "field"?}`. `action` is `{"flow_type", "category_id"}`. Within a layer the lower `priority` number is tried first; no two seeded rules of a layer share one.

| Operator | Value |
| --- | --- |
| eq, in, contains_any, regex | tests `field`; regex uses Python syntax, case ignored, with word boundaries for short keywords |
| amount_between | `[min, max]` in paise, inclusive |
| direction | debit or credit |
| mode_in | list of modes |
| counterparty_kind_in | list of counterparty kinds |
| day_of_month_between | `[first, last]` |
| same_amount_as_series | true or false |

Fields the M6 engine must supply: `text` (narration, upper case, single spaces), `own_payment_id_kind` (kind of the own payment ID that is the payee; never the card, wallet or UPI ID used to pay, so a swipe on an own card does not count), `counterparty_is_own_bank` (the payee is the bank of the account, including charge lines with no other payee), `directory_match` (a merchant_directory entry matched), `directory_category` (category key of the matched entry, if it has one).

### Seeded system rules (M2, `db/seed/rules.yaml`)

| Layer, priority | Key | Covers |
| --- | --- | --- |
| ownership 10 | sys.own.card_bill | debit to an own card by a transfer or bill mode -> Credit card bill |
| ownership 20 | sys.own.wallet_top_up | debit to an own wallet by a transfer or bill mode -> Wallet top-up |
| ownership 30 | sys.own.upi_transfer | counterparty is an own UPI ID -> Self transfer |
| structural 100, 110 | sys.refund.reversal, sys.refund.refund | credit with REV, RVSL, REVERSAL / REFUND |
| structural 120, 130 | sys.income.cashback, sys.income.interest | credit with CASHBACK / INT.PD, INT CR, CR INT |
| structural 200, 210 | sys.fees.bank_charge, sys.fees.annual_maintenance | own bank charge under INR 5,000; AMC from own bank under INR 500 |
| structural 300 | sys.tax.challan | TDS, ADVANCE TAX, CBDT, SELF ASSESSMENT, CHALLAN but not E-CHALLAN |
| structural 310 | sys.cash.atm | mode atm |
| structural 400 to 420 | sys.investment.ppf, .nps, .rd_fd | PPF / NPS Trust or Protean payee, NPS CONTRIBUTION, NPS TRUST, PRAN with digits, never a person payee / RD, FD, deposit words; never card or ATM narration, and RD, FD also not UPI or cheque |
| structural 500 | sys.sip.mandate | nach, ecs or UPI mandate to an AMC, RTA, broker or MF platform |
| structural 600 | sys.emi.lender | bank or NBFC payee with a mandate mode or EMI, LOAN, and no card wording (CARD, CC, CCPAY) -> Other loan (M6 refines by lender and links loans) |
| structural 700 | sys.investment.broker_funding | debit to a broker |
| structural 800 | sys.subscription.mandate | MANDATE or AUTOPAY to a payee whose directory category is Subscriptions |
| structural 810 | sys.insurance.premium | insurer payee, or PREMIUM with no directory match |
| structural 900 | sys.transfer.person | UPI, IMPS or NEFT debit to a person with no directory match |

Left to M6 code because they need history or configuration: Salary (configured employer or monthly repeat), Self transfer pairing of two legs, Credit card bill by text and statement due amount, Refund matched to an earlier debit, Subscription by repeating amount, the monthly repeat question for person transfers, CAS confirmation of SIPs, and choosing the loan category by lender.

Directory matching (M6):

- The longest matching pattern wins (`AMAZON PRIME` before `AMAZON`, `STATE BANK OF INDIA` before `BANK OF INDIA`).
- Bank and NBFC entries match the counterparty name only, never the full narration: bank names appear in the narration of payments to anyone.
- Directory layer labels apply to debits only. A credit from a merchant is not spending there.
- An entry without a category gives the payee kind but no label (banks, NBFCs and `AMAZON PAY`, which pays bills, people and shops).

Confidence: layers 1 to 3 = 1.0; layer 4 = 0.95; layer 5 = 0.9; layer 6 = model probability; layer 7 = min(model stated, 0.85). Auto-accept threshold 0.80.

## Identification rules (structural layer)

| Type | Conditions (all must match) | Action |
| --- | --- | --- |
| Salary | credit; mode in (neft, imps, rtgs); payer = configured employer OR same payer monthly within +/-5 days and +/-20% amount | income / Salary |
| EMI | debit; mode in (nach, ecs, si) OR text contains EMI/LOAN; payee kind in (bank, nbfc) | emi / loan by lender, link loans row |
| SIP | debit; mode in (nach, ach, upi mandate); payee matches BSE STAR MF, NSE MFSS, AMC names, CAMS, KFINTECH, broker | investment / Mutual funds, status confirmed when CAS purchase same amount within 7 days |
| Broker funding | debit to broker (directory kind=broker) | investment / Stocks and ETFs |
| PPF / NPS / RD / FD | contains PPF, RD, FD, TERM DEPOSIT. NPS: payee is the NPS Trust or Protean entry, or text has NPS CONTRIBUTION, NPS TRUST or PRAN followed by digits; never a person payee | investment / matching category |
| Credit card bill | debit; payee is own card (payment_ids) OR text contains CC/CARD PAYMENT AND amount equals last card statement due | own_move / Credit card bill |
| Self transfer | debit on own account A and credit on own account B, same amount, within 2 days | own_move / Self transfer (both legs) |
| Transfer to person | debit; mode in (upi, imps, neft); counterparty kind = person; no directory match | transfer_person / Other person; if monthly repeat -> ask Rent or Family |
| Subscription | MANDATE/AUTOPAY to a payee listed as a subscription OR recurring merchant same amount monthly/yearly | spending / Subscriptions, recurring |
| Insurance | payee kind insurer OR contains PREMIUM | spending / Insurance |
| Tax | contains TDS, ADVANCE TAX, CBDT, SELF ASSESSMENT, CHALLAN (an E-CHALLAN is a traffic fine, not tax) | spending / Tax |
| Cash | mode = atm | spending / Cash |
| Fees | contains CHRG, FEE, GST ON, SMS CHGS AND payee = own bank AND amount < INR 5,000 | spending / Fees and charges |
| Refund | credit; contains REV/REFUND/REVERSAL OR matches earlier debit same counterparty and amount within 60 days | refund, linked to original |
| Interest / cashback | credit; contains INT.PD, INT CR, CASHBACK | income / Interest or Cashback |
| Wallet top-up | debit to own wallet (payment_ids kind=wallet) | own_move / Wallet top-up |

Ambiguity rule: `AMC` = asset management company if debit >= INR 500 to a fund house; annual maintenance charge if small debit by own bank.

## Validation rules

| ID | Rule | On failure |
| --- | --- | --- |
| V1 | Balance continuity: balance_after(prev) +/- amount = balance_after(this) per account, ordered by time | Flag gap; create "missing transaction" alert |
| V2 | Statement reconciliation: every statement line maps to one transaction and vice versa for the period | List unmatched both sides in /validation/status |
| V3 | Dedup integrity: no two transactions share the dedup key | Merge, log in audit |
| V4 | No double counting: own_move never counts in spending; card swipes count, card bill does not | Test enforced in insights |
| V5 | SIP cross-check: every SIP debit has a CAS purchase within 7 days after next CAS upload | Mark SIP unconfirmed, alert |
| V6 | EMI cross-check: EMI debit amount equals loans.emi_paise +/- 1 rupee | Alert on mismatch |
| V7 | Sanity: amount > 3x 90-day median for category | Unusual spend alert |
| V8 | Salary expected: no salary credit by usual day + 3 | Alert |
| V9 | Confidence gate: confidence < 0.80 -> needs_review, excluded from insights | Review queue |
| V10 | Audit: every label change writes audit_log with rule_id and actor | Hard requirement |

## Accuracy measurement

- `make accuracy` runs `arthashastra.classify.eval` on `services/tests/fixtures/labelled/*.jsonl` (real anonymised transactions with gold labels). Report precision per flow type and overall accuracy. Gate: overall >= 95%, own_move and emi >= 99%.
- Monthly in-app audit: 50 random auto-labelled transactions shown for confirmation; result stored in settings.
