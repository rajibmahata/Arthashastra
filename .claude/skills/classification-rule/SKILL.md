---
name: classification-rule
description: Add or change a Arthashastra classification rule (system structural rule, merchant directory entry, or rule-engine behaviour). Use whenever transaction labels are wrong or a new type must be identified.
---
# Add or change a classification rule

1. Find the layer (docs/06-CLASSIFICATION-RULES.md): user, ownership, structural, recurrence, directory, ml, llm, review. Prefer the lowest-cost deterministic layer that fixes the case.
2. Write a failing test in `services/tests/unit/classify/` with the exact transactions (amount, mode, normalised counterparty, direction) and the expected `flow_type`, `category`, `rule layer`.
3. Add the rule as data, not code, when possible: a row in the system rules seed (`db/seed/rules.yaml`) with `layer`, `priority`, `conditions`, `action`. Only add a new condition operator in `classify/engine.py` if no existing operator fits.
4. Check precedence: run `python -m arthashastra.classify.preview --rule <id>` against the labelled set to list every transaction whose label would change. Review the diff list; no unintended changes.
5. Run `make accuracy`. Overall must stay >= 95%, own_move and emi >= 99%. Paste the before/after scores in your summary.
6. Ensure the rule sets `confidence` per layer rules and writes `rule_id` on matches.
7. Update docs/06-CLASSIFICATION-RULES.md tables.
