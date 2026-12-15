# 08 - QA Plan and Quality Gates

## Test layers

| Layer | Scope | Tools | Where |
| --- | --- | --- | --- |
| Static | Lint, format, types | ruff, mypy --strict, eslint, tsc | make lint |
| Unit | Parsers, normaliser, rule engine, crypto, masking, recurring math, alert rules | pytest, hypothesis | services/tests/unit |
| Golden fixtures | Real anonymised SMS and statement samples per bank with expected JSON | pytest parametrised over fixtures/sms/<bank>/*.txt + .json | services/tests/unit/test_golden_sms.py |
| Integration | Server: auth, keys, recovery, sync on real PostgreSQL (testcontainers). Device: capture -> /process -> dedup -> label -> validate -> sync with two simulated devices | pytest + testcontainers[postgres]; vitest |
| Crypto parity | Same inputs give same outputs in TypeScript and Python | fixtures/crypto-vectors.json |
| Stateless and schema | /process/* persists nothing, logs nothing; no financial columns on the server | pytest (AC-P1, AC-P2) |
| Recovery drill | Admin recovery end to end with a test key; monthly with the real key on staging | e2e + runbook | services/tests/integration |
| Contract | API matches OpenAPI; fuzzed inputs never 500 | schemathesis | services/tests/contract |
| Accuracy eval | Classification accuracy on labelled set | arthashastra.classify.eval | make accuracy |
| E2E web | PWA flows: login, upload statement, review queue, dashboard, alerts | Playwright (Python or TS) | apps/client/e2e |
| E2E Android | Permission onboarding, SMS import with test messages on emulator | Maestro flows | apps/client/maestro |
| Security | SAST, deps, secrets, DAST | bandit, pip-audit, semgrep, gitleaks, OWASP ZAP baseline | make security |
| Performance | 500-SMS batch, dashboard p95 | locust, pytest-benchmark | make perf |
| Accessibility | Contrast, labels, keyboard on PWA | axe-core via Playwright | make e2e |
| Design QA | Screens match the Stitch reference; no visual regressions | Playwright screenshots (390 x 844, light and dark) vs design/stitch/reference, then `toHaveScreenshot` baselines | make e2e |
| Backup restore | Restore last dump into a scratch container and run smoke tests | script | monthly |

## Test data

- `fixtures/sms/<bank>/` : minimum 10 samples per bank (debit, credit, UPI, card, NACH, ATM, reversal, balance), personal details replaced with fakes.
- `services/tests/fixtures/statements/` : one sample statement per bank (synthetic or anonymised), password-protected variant.
- `services/tests/fixtures/cas/` : sample CAMS, KFintech, NSDL, CDSL PDFs (anonymised) with expected holdings JSON.
- `services/tests/fixtures/labelled/` : >= 300 labelled transactions for accuracy eval.
- Faker (en_IN) factories for synthetic users and transactions.

## Quality gates (a task is not done until all pass)

| Gate | Threshold |
| --- | --- |
| Lint and types | 0 errors |
| Unit + integration | 100% pass |
| Coverage | >= 85% lines on parsers, classify, security, recurring; >= 70% overall |
| Golden fixtures | 100% pass for every supported bank |
| Accuracy | Overall >= 95%; own_move and emi >= 99% |
| Contract | 0 server errors under schemathesis |
| Security | 0 high/critical findings; 0 secrets |
| E2E | All acceptance scenarios in 09-ACCEPTANCE-CRITERIA.md pass |
| Performance | 500 SMS < 60 s; dashboard p95 < 300 ms |
| Review | code-reviewer subagent approves; docs updated |

## QA flow per change

```mermaid
flowchart LR
  A[Change ready] --> B[make lint]
  B --> C[make test]
  C --> D[make accuracy]
  D --> E[make security]
  E --> F[make e2e]
  F --> G[code-reviewer subagent]
  G -->|changes requested| A
  G -->|approved| H[update docs/progress.md + merge]
```

## CI

GitHub Actions (or local `make qa` if offline): jobs lint, test (with postgres service), accuracy, security, e2e (on main and PRs touching apps/client). Nightly: ZAP baseline and locust smoke against staging.

## Defect handling

Every bug gets a failing test first (fixture or unit), then the fix. Parser bugs from real SMS add a new golden fixture.
