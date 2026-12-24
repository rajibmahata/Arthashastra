# Arthashastra task runner. Same targets in tasks.ps1 for hosts without make.
COMPOSE := docker compose -f infra/docker-compose.yml -f infra/docker-compose.dev.yml
UV := uv run --project services
# The web container serves infra/web-dist (from make web) when it exists, else the placeholder page.
WEB_ROOT ?= $(if $(wildcard infra/web-dist/index.html),./web-dist,./web)
export WEB_ROOT
PY_SRC := services/arthashastra
SEMGREP_IMAGE := semgrep/semgrep@sha256:0c8dfa7aa1ca8c50233ec9110e8cd88d139dedd603d56507493f74c6f4b3e062
ZAP_IMAGE := ghcr.io/zaproxy/zaproxy@sha256:d0fa70b1d435b883ed66ab97f8b50a5406dc75e9fbaeef80a8884293c8f9437c
GITLEAKS_IMAGE := zricethezav/gitleaks@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f

.PHONY: web zap dev down secrets test lint security e2e accuracy perf qa smoke

secrets:
	python infra/scripts/gen_secrets.py

# Build the web app into infra/web-dist, which the web container serves when WEB_ROOT=./web-dist.
# Needs EXPO_PUBLIC_ADMIN_PUBLIC_KEY in the environment for the "admin can help me recover" option (leave it empty to hide it).
web:
	cd apps/client && npm run export:web
	rm -rf infra/web-dist && cp -r apps/client/dist-web infra/web-dist
	@if [ -d infra/web/downloads ]; then cp -r infra/web/downloads infra/web-dist/downloads; fi

dev: secrets
	$(COMPOSE) up -d --build --wait api db web caddy backup

down:
	$(COMPOSE) down

# OWASP ZAP baseline against the running dev stack (make dev). Runs inside the caddy container network so the
# site name is localhost. Warnings that are not in infra/zap/baseline.conf fail the run.
zap:
	mkdir -p infra/zap/out
	docker run --rm --network container:arthashastra-caddy-1 -v "$(CURDIR)/infra/zap:/zap/wrk:rw" $(ZAP_IMAGE) zap-baseline.py -t https://localhost/ -c baseline.conf -r out/zap-report.html

smoke:
	sh infra/scripts/smoke.sh

test:
	cd services && uv run pytest --cov --cov-report=term-missing:skip-covered
	cd tools/recover && uv run pytest -q
	npm test

lint:
	$(UV) ruff check services
	$(UV) ruff format --check services
	$(UV) mypy --strict $(PY_SRC)
	cd tools/recover && uv run ruff check . && uv run ruff format --check . && uv run mypy arthashastra_recover
	npm run lint
	npm run typecheck

security:
	$(UV) bandit -q -r $(PY_SRC) -ll
	$(UV) pip-audit --ignore-vuln GHSA-rr9w-vmjp-9cg9
	npm audit --audit-level=high
	docker run --rm -v "$(CURDIR):/src" -w /src $(SEMGREP_IMAGE) semgrep scan --metrics=off --error --config p/python --config p/owasp-top-ten services/arthashastra infra
	docker run --rm -v "$(CURDIR):/repo" $(GITLEAKS_IMAGE) detect --source /repo --no-banner --redact

# Browser tests, same as CI: build the web app (real and demo data) with the test vector admin key, then drive
# Chrome against the real API. Needs TEST_DATABASE_URL and Google Chrome (or E2E_CHROME=/path/to/chromium).
ADMIN_TEST_KEY = $$(node -p "require('../../fixtures/crypto-vectors.json').admin.public")
e2e:
	cd apps/client && EXPO_PUBLIC_ADMIN_PUBLIC_KEY="$(ADMIN_TEST_KEY)" npm run export:e2e
	cd apps/client && EXPO_PUBLIC_ADMIN_PUBLIC_KEY="$(ADMIN_TEST_KEY)" EXPO_PUBLIC_DEMO=1 EXPO_PUBLIC_GALLERY=1 npm run export:demo
	cd services && uv run pytest tests/integration/test_web_auth_e2e.py -p no:warnings -q

accuracy:
	cd services && uv run python -m arthashastra.classify.eval

perf:
	cd services && uv run pytest tests/integration/test_perf_sms.py -p no:warnings -q
	cd packages/core && npx vitest run test/perf.test.ts

qa: lint test accuracy security e2e
	@echo "make qa finished. PENDING items above are suites that do not exist yet, not passes."
