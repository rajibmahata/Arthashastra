#!/bin/sh
# Restore stub. The full monthly restore test with smoke checks lands in M11.
# Usage: restore.sh <dump.sql.age> <age-identity-file> <target-db>
set -eu
[ $# -eq 3 ] || { echo "usage: restore.sh <dump.sql.age> <identity> <target-db>"; exit 2; }
age -d -i "$2" "$1" | pg_restore --no-owner --dbname "$3"
