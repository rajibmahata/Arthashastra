#!/bin/sh
# pg_dump piped to age; the plaintext dump never touches disk. 14 day retention.
set -eu
RECIPIENT="$(cat /run/secrets/age_recipient)"
echo "db:5432:*:${PGUSER}:$(cat /run/secrets/db_password)" > "$PGPASSFILE"
chmod 600 "$PGPASSFILE"
OUT="/backups/arthashastra-$(date +%Y%m%d-%H%M%S).sql.age"
pg_dump --no-owner --format=custom | age -r "$RECIPIENT" > "$OUT.part"
mv "$OUT.part" "$OUT"
find /backups -name 'arthashastra-*.sql.age' -mtime +14 -delete
rm -f "$PGPASSFILE"
echo "backup ok: $OUT"
