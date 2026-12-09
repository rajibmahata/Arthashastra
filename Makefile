# Arthashastra task runner. Same targets in tasks.ps1 for hosts without make.
COMPOSE := docker compose -f infra/docker-compose.yml -f infra/docker-compose.dev.yml
UV := uv run --project services
PY_SRC := services/arthashastra
SEMGREP_IMAGE := semgrep/semgrep@sha256:0c8dfa7aa1ca8c50233ec9110e8cd88d139dedd603d56507493f74c6f4b3e062
GITLEAKS_IMAGE := zricethezav/gitleaks@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f

.PHONY: dev down secrets test lint security e2e accuracy perf qa smoke

secrets:
	python infra/scripts/gen_secrets.py

dev: secrets
	$(COMPOSE) up -d --build --wait api worker db web caddy backup

down:
	$(COMPOSE) down

smoke:
	sh infra/scripts/smoke.sh

test:
	cd services && uv run pytest --cov --cov-report=term-missing:skip-covered

lint:
	$(UV) ruff check services
	$(UV) ruff format --check services
	$(UV) mypy --strict $(PY_SRC)
	@if [ -f apps/client/package.json ]; then cd apps/client && npm run lint && npx tsc --noEmit; else echo "NOTE: apps/client has no package.json yet (eslint, tsc start in M9a)"; fi

security:
	$(UV) bandit -q -r $(PY_SRC) -ll
	$(UV) pip-audit
	docker run --rm -v "$(CURDIR):/src" -w /src $(SEMGREP_IMAGE) semgrep scan --metrics=off --error --config p/python --config p/owasp-top-ten services/arthashastra infra
	docker run --rm -v "$(CURDIR):/repo" $(GITLEAKS_IMAGE) detect --source /repo --no-banner --redact

e2e:
	@if [ -d apps/client/e2e ]; then cd apps/client && npx playwright test; else echo "PENDING: no web app yet, Playwright suites start in M9 (no scenarios in scope for M0)"; fi

accuracy:
	@echo "PENDING (not passed): no labelled set yet. python -m arthashastra.classify.eval arrives in M6"

perf:
	@echo "PENDING (not passed): perf suites arrive with ingest and dashboard code (M4, M9c, M11)"

qa: lint test accuracy security e2e
	@echo "make qa finished. PENDING items above are suites that do not exist yet, not passes."
