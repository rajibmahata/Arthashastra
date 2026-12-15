# Fallback for hosts without make. Usage: ./tasks.ps1 <target>
param([Parameter(Mandatory = $true)][string]$Target)
$ErrorActionPreference = "Stop"
$compose = @("compose", "-f", "infra/docker-compose.yml", "-f", "infra/docker-compose.dev.yml")
switch ($Target) {
  "secrets" { python infra/scripts/gen_secrets.py }
  "dev" { python infra/scripts/gen_secrets.py; docker @compose up -d --build --wait api worker db web caddy backup }
  "down" { docker @compose down }
  "smoke" { sh infra/scripts/smoke.sh }
  "test" {
    Push-Location services; uv run pytest --cov --cov-report=term-missing:skip-covered; Pop-Location
    Push-Location tools/recover; uv run pytest -q; Pop-Location
    npm test
  }
  "lint" {
    uv run --project services ruff check services
    uv run --project services ruff format --check services
    uv run --project services mypy --strict services/arthashastra
    Push-Location tools/recover; uv run ruff check .; uv run ruff format --check .; uv run mypy arthashastra_recover; Pop-Location
    npm run lint
    npm run typecheck
  }
  "security" {
    uv run --project services bandit -q -r services/arthashastra -ll
    uv run --project services pip-audit
    npm audit --audit-level=high
    docker run --rm -v "${PWD}:/src" -w /src semgrep/semgrep@sha256:0c8dfa7aa1ca8c50233ec9110e8cd88d139dedd603d56507493f74c6f4b3e062 semgrep scan --metrics=off --error --config p/python --config p/owasp-top-ten services/arthashastra infra
    docker run --rm -v "${PWD}:/repo" zricethezav/gitleaks@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f detect --source /repo --no-banner --redact
  }
  "e2e" { Write-Host "PENDING: no web app yet (M9)" }
  "accuracy" { Write-Host "PENDING (not passed): classifier eval arrives in M6" }
  "perf" { Write-Host "PENDING (not passed): perf suites arrive later" }
  "qa" { foreach ($t in "lint", "test", "accuracy", "security", "e2e") { & $PSCommandPath $t } }
  default { throw "unknown target $Target" }
}
