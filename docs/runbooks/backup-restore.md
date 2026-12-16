# Runbook: server backup and restore

The server holds only accounts, wrapped keys and encrypted sync records, so a backup is ciphertext already; it is age-encrypted again (infra/backup).

## What runs
`backup` container: every night 02:30 IST, `pg_dump | age -r <recipient>` into the `backups` volume, 14 days kept. The age recipient (public) is `secrets/age_recipient`. The matching **identity (private)** lives offline with the admin recovery key, never on the server.

## Copy backups off the VPS (weekly, by hand until automated)
```
docker run --rm -v arthashastra_backups:/b alpine ls -l /b
docker run --rm -v arthashastra_backups:/b -v "$PWD":/out alpine sh -c 'cp /b/arthashastra-*.sql.age /out/'
```
then `scp` them to the laptop. A copy that lives only on the same VPS is not a backup.

## Restore test (monthly, and after any change under infra/backup)
Automatic version: `services/tests/integration/test_backup_restore.py` builds the backup image, backs up a database with users in it, restores into a fresh database with `restore.sh`, and compares every table row by row. It also checks the file is age ciphertext with no readable account data, and that the wrong key restores nothing. Run it with `cd services && uv run pytest tests/integration/test_backup_restore.py`.

Manual version, with the real identity, on the laptop:
1. Start an empty Postgres 16: `docker run -d --name pgtest -e POSTGRES_PASSWORD=pw -p 55432:5432 postgres:16`
2. Create the empty target database: `docker exec pgtest createdb -U postgres restoretest`
3. `docker run --rm --add-host host.docker.internal:host-gateway -e PGHOST=host.docker.internal -e PGPORT=55432 -e PGUSER=postgres -e PGPASSWORD=pw -v "$PWD":/in:ro --entrypoint /usr/local/bin/restore.sh arthashastra-backup /in/<dump>.sql.age /in/<identity>.txt restoretest` (build the image first with `docker build -t arthashastra-backup infra/backup`)
4. Count rows: `select count(*) from users;` and compare with the live server.
5. `docker rm -f pgtest`. Write the date and result in docs/progress.md.

A restore that errors stops at the first error (`--exit-on-error`), so "restore ok" means it finished.

## Still open
- Automatic copy off the VPS (needs a destination: another host or object storage).
- A failed nightly backup only logs; there is no alert yet.
