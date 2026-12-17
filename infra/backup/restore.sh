#!/bin/sh
# Restore an encrypted dump into an existing, empty database. Connection settings come from the usual
# PG* variables (PGHOST, PGPORT, PGUSER, PGPASSWORD). Stops on the first error so a bad key or a
# damaged file can never look like a restore.
# Usage: restore.sh <dump.sql.age> <age-identity-file> <target-db>
set -eu
[ $# -eq 3 ] || { echo "usage: restore.sh <dump.sql.age> <identity> <target-db>"; exit 2; }
[ -s "$1" ] || { echo "restore FAILED: dump missing or empty"; exit 1; }
age -d -i "$2" "$1" | pg_restore --no-owner --exit-on-error --dbname "$3"
echo "restore ok: $1 -> $3"
