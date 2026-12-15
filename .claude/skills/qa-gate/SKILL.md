---
name: qa-gate
description: Run and report the full Arthashastra quality gate before any task is marked done or merged.
---
# Run the QA gate

Run in order; stop and fix at the first failure, then restart from step 1.

1. `make lint` - ruff, mypy --strict, eslint, tsc: 0 errors.
2. `make test` - unit + integration (testcontainers PostgreSQL): 100% pass; coverage >= 85% on parsers, classify, security, recurring; >= 70% overall.
3. `make accuracy` - overall >= 95%, own_move and emi >= 99%.
4. `make security` - bandit, pip-audit, semgrep, gitleaks: 0 high/critical, 0 secrets.
5. Contract - schemathesis run: 0 server errors.
6. `make e2e` - Playwright (and Maestro when Android code changed): all acceptance scenarios in scope pass.
7. `make perf` when capture, processing or dashboard code changed: 500 SMS processed < 60 s, dashboard < 300 ms on device with 10k rows.
7b. Stateless and schema tests (AC-P1, AC-P2) and crypto vectors must pass on every change.
8. Ask the code-reviewer subagent for review; resolve all findings.

Report as a table:

| Gate | Result | Detail |
| --- | --- | --- |
| Lint | PASS | 0 errors |
| ... | | |

Then list acceptance criteria ids covered by this change and append the summary to docs/progress.md.
