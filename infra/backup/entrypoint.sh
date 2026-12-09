#!/bin/sh
# Nightly 02:30 IST encrypted dump. A sleep loop (not crond) so the container runs non-root.
set -eu
while true; do
  h=$(date +%H); m=$(date +%M); s=$(date +%S)
  now=$(( ${h#0} * 3600 + ${m#0} * 60 + ${s#0} ))
  target=$(( 2 * 3600 + 30 * 60 ))
  wait=$(( target - now ))
  [ "$wait" -le 0 ] && wait=$(( wait + 86400 ))
  echo "next backup in ${wait}s"
  sleep "$wait"
  /usr/local/bin/backup.sh || echo "backup FAILED"
  sleep 60
done
