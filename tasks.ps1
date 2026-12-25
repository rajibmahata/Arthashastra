# Fallback for hosts without make. Usage: ./tasks.ps1 <target>
param([Parameter(Mandatory = $true)][string]$Target)
$ErrorActionPreference = "Stop"
$compose = @("compose", "-f", "infra/docker-compose.yml", "-f", "infra/docker-compose.dev.yml")
switch ($Target) {
  "secrets" { python infra/scripts/gen_secrets.py }
  "dev" { python infra/scripts/gen_secrets.py; docker @compose up -d --build --wait api db web caddy backup }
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
    uv run --project services pip-audit --ignore-vuln GHSA-rr9w-vmjp-9cg9
    npm audit --audit-level=high
    docker run --rm -v "${PWD}:/src" -w /src semgrep/semgrep@sha256:0c8dfa7aa1ca8c50233ec9110e8cd88d139dedd603d56507493f74c6f4b3e062 semgrep scan --metrics=off --error --config p/python --config p/owasp-top-ten services/arthashastra infra
    docker run --rm -v "${PWD}:/repo" zricethezav/gitleaks@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f detect --source /repo --no-banner --redact
  }
  "e2e" {
    # Same as make e2e and CI: test vector admin key, real and demo builds, then Chrome against the real API.
    $env:EXPO_PUBLIC_ADMIN_PUBLIC_KEY = (Get-Content fixtures/crypto-vectors.json -Raw | ConvertFrom-Json).admin.public
    Push-Location apps/client
    npm run export:e2e
    $env:EXPO_PUBLIC_DEMO = "1"
    $env:EXPO_PUBLIC_GALLERY = "1"
    npm run export:demo
    $env:EXPO_PUBLIC_DEMO = $null
    $env:EXPO_PUBLIC_GALLERY = $null
    Pop-Location
    Push-Location services
    uv run pytest tests/integration/test_web_auth_e2e.py -p no:warnings -q
    Pop-Location
  }
  "accuracy" { Push-Location services; uv run python -m arthashastra.classify.eval; Pop-Location }
  "perf" { Write-Host "PENDING (not passed): perf suites arrive later" }
  "qa" { foreach ($t in "lint", "test", "accuracy", "security", "e2e") { & $PSCommandPath $t } }
  default { throw "unknown target $Target" }
}
