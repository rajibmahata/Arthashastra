# ADR 005: Data model, ownership and seed data

> Superseded in part by the local-first design (docs/12-LOCAL-FIRST-KEYS-AND-SYNC.md, ADR 007). Kept for history; check ADR 007 before relying on it.

Status: accepted (plan M2 D1 to D8, owner approved 2026-12-10; amended by the M2 code review)

## Context
M2 creates the remaining tables before most of the code that writes them exists. The schema has to keep personal data out of plain columns, stop one user row pointing at another user data, and let agents re-run without making duplicates.

## Decision
- **More encrypted columns than first listed (D1, D2).** Account display names, counterparty aliases, other asset names, push subscription endpoint and keys and chat tool calls are encrypted. `raw_events.body_hmac` replaces a plain hash, because templated SMS can be guessed from a dump. A raw body may exist only while the event is `received` or `parse_failed`.
- **No free text in plain JSON or error columns (D3).** `error` takes a code only (checked by the database). `alerts.payload` and `settings.value` hold ids, amounts and dates. User rules match by HMAC and ids. These last three are enforced where they are written.
- **No full numbers (D5, D6).** Cards are the last 4 only. UPI forms that carry account numbers are refused. Plain institution and lender names refuse 5 digits in a row, also when split by common separators.
- **Provenance (D7).** `rule_id` is a stable text key, and a label without `rule_id`, `confidence` and `label_source` is refused.
- **Ownership (D8).** References between user rows are composite foreign keys on (`user_id`, id). Categories can be shared (`user_id` NULL), so a trigger allows own or shared rows only.
- **Instruments have no owner.** A security is public reference data and the same for everyone. This is the one table without `user_id` (users aside). Whatever links a user to a security (holdings, investment transactions) carries `user_id`.
- **Merchant directory is system only for now** (`CHECK (user_id IS NULL)`). User entries need rules about what may be stored in a plain pattern; drop the check when that code exists.
- **Natural keys.** Transactions with a reference are unique on (user, account, direction, amount, reference HMAC). Investment transactions are unique on (user, instrument, folio HMAC, date, kind, direction, units, amount). Instruments are unique on ISIN and on AMFI code.
- **Seed data.** YAML files, permanent keys, ids derived from the keys, deactivate instead of delete, one transaction under an advisory lock. Rule order is layer then priority, and the pair is unique among seeded rules (checked by the loader, not by an index, so that a release can swap two priorities).

## Consequences
- Two identical investment lines (same folio, day, kind, units and amount) are stored once. M8 must confirm this holds for real CAS files.
- A repeated reference with the same amount and direction on one account is refused, so the M4 dedup agent must merge instead of insert.
- Tables for later milestones will need further migrations as their code appears.
