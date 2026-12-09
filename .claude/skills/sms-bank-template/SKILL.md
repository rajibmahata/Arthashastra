---
name: sms-bank-template
description: Add or fix a bank SMS parsing template for Arthashastra. Use when a new bank, card or SMS format must be parsed, or when a golden fixture fails.
---
# Add or fix a bank SMS template

1. Collect samples in `fixtures/sms/<bank>/NNN.txt` (one SMS per file, sender header on line 1). Anonymise: replace names with Faker en_IN names, account digits except last 4 with X, keep amounts and codes.
2. For each sample write `NNN.json` with expected fields: `amount_paise, direction, mode, account_last4, counterparty_raw, ref_no, balance_after_paise, occurred_at, codes[]`. Cover: debit, credit, UPI P2A, UPI P2M, card POS, card ECOM, NACH/ACH, ATM, reversal, balance-only, mandate.
3. Add the sender headers to `parsers/sms/senders.py` allowlist (DLT headers like `AX-HDFCBK`, `VM-ICICIB`).
4. Write the template in `parsers/sms/templates/<bank>.py` as named-group regexes ordered from most specific to most general. Amounts: strip commas, `Rs`, `INR`, convert to paise as int.
5. Map codes through `parsers/sms/codes.py` (see docs/06-CLASSIFICATION-RULES.md). Add any new code there with its plain meaning.
6. Run `pytest services/tests/unit/test_golden_sms.py -k <bank>` until 100% pass, then the full golden suite to confirm no regressions in other banks.
7. Unknown formats must return `ParseFailed(reason)`; never raise.
8. Update the supported banks table in docs/06-CLASSIFICATION-RULES.md.
