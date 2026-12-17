#!/bin/sh
# pg_dump piped to age; the plaintext dump never touches disk. 14 day retention.
# pipefail: a failed pg_dump must fail the run (no empty "backup ok" files).
set -euo pipefail
RECIPIENT="$(cat /run/secrets/age_recipient)"
OUT="/backups/arthashastra-$(date +%Y%m%d-%H%M%S).sql.age"
trap 'rm -f "$PGPASSFILE" "$OUT.part"' EXIT
echo "${PGHOST:-db}:${PGPORT:-5432}:*:${PGUSER}:$(cat /run/secrets/db_password)" > "$PGPASSFILE"
chmod 600 "$PGPASSFILE"
pg_dump --no-owner --format=custom | age -r "$RECIPIENT" > "$OUT.part"
[ -s "$OUT.part" ] || { echo "backup FAILED: empty dump"; exit 1; }
mv "$OUT.part" "$OUT"
find /backups -name 'arthashastra-*.sql.age' -mtime +14 -delete
echo "backup ok: $OUT"
