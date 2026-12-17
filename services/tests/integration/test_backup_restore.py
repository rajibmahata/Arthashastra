"""Backup and restore round trip with the real backup image (infra/backup).

A migrated database with users in it is dumped and age-encrypted by backup.sh, restored into a fresh
database by restore.sh, and compared table by table. It also checks that the dump holds no readable
account data and that the wrong key restores nothing. Needs Docker.
"""

from __future__ import annotations

import os
import subprocess
import uuid
from pathlib import Path

import psycopg
import pytest
from psycopg import sql
from sqlalchemy.engine import make_url

from tests.integration.conftest import UserFactory

pytestmark = pytest.mark.integration

BACKUP_DIR = Path(__file__).resolve().parents[3] / "infra" / "backup"
IMAGE = "arthashastra-backup-test"


def docker(
    *args: str, check: bool = True, stdin: bytes | None = None
) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(  # noqa: S603  # fixed program, arguments built in this file
        ["docker", *args],  # noqa: S607
        check=check,
        capture_output=True,
        input=stdin,
        timeout=300,
    )


@pytest.fixture(scope="module")
def image() -> str:
    docker("build", "-q", "-t", IMAGE, str(BACKUP_DIR))
    return IMAGE


def keypair(image: str) -> tuple[str, str]:
    """(identity file text, public recipient) from age-keygen inside the image."""
    out = docker("run", "--rm", "--entrypoint", "age-keygen", image).stdout.decode()
    recipient = next(
        line.split(": ", 1)[1] for line in out.splitlines() if line.startswith("# public key:")
    )
    return out, recipient


def table_digests(url: str) -> dict[str, tuple[int, str]]:
    """(row count, md5 of all rows) for every table in the public schema."""
    result: dict[str, tuple[int, str]] = {}
    with psycopg.connect(url) as conn:
        names = [
            r[0]
            for r in conn.execute(
                "select tablename from pg_tables where schemaname = 'public' order by 1"
            )
        ]
        for name in names:
            query = sql.SQL(
                "select count(*), coalesce(md5(string_agg(t::text, '' order by t::text)), '') "
                "from {} t"
            ).format(sql.Identifier(name))
            count, digest = conn.execute(query).fetchone()  # type: ignore[misc]
            result[name] = (count, digest)
    return result


async def test_backup_then_restore_matches(
    pg_url: str, image: str, make_user: UserFactory, tmp_path: Path
) -> None:
    for _ in range(3):
        await make_user()
    url = make_url(pg_url)
    assert url.host and url.port and url.username and url.password and url.database
    plain = f"postgresql://{url.username}:{url.password}@{url.host}:{url.port}/{url.database}"
    admin = plain.rsplit("/", 1)[0] + "/postgres"
    source = table_digests(plain)
    assert source["users"][0] >= 3

    identity, recipient = keypair(image)
    run_id = uuid.uuid4().hex[:8]
    volume = f"arthashastra-backups-{run_id}"
    # pytest makes tmp_path private (0700). The backup container runs as another user (postgres) and
    # must read what is mounted from here, or Linux refuses it (Docker Desktop on Windows does not).
    os.chmod(tmp_path, 0o755)  # noqa: S103 - a test folder holding throwaway keys
    secrets = tmp_path / "secrets"
    secrets.mkdir()
    (secrets / "db_password").write_text(url.password)
    (secrets / "age_recipient").write_text(recipient)
    (tmp_path / "identity.txt").write_text(identity)
    wrong_identity, _ = keypair(image)
    (tmp_path / "wrong.txt").write_text(wrong_identity)
    host = ["--add-host", "host.docker.internal:host-gateway"]
    pg_env = [
        "-e",
        "PGHOST=host.docker.internal",
        "-e",
        f"PGPORT={url.port}",
        "-e",
        f"PGUSER={url.username}",
    ]
    try:
        docker("volume", "create", volume)
        # root only to fix the volume owner, then the real scripts run as the image's postgres user
        docker(
            "run",
            "--rm",
            "--user",
            "root",
            "--entrypoint",
            "chown",
            "-v",
            f"{volume}:/backups",
            image,
            "postgres:postgres",
            "/backups",
        )
        out = docker(
            "run",
            "--rm",
            *host,
            *pg_env,
            "-e",
            f"PGDATABASE={url.database}",
            "-e",
            "PGPASSFILE=/tmp/.pgpass",
            "-v",
            f"{volume}:/backups",
            "-v",
            f"{secrets}:/run/secrets:ro",
            "--entrypoint",
            "/usr/local/bin/backup.sh",
            image,
        ).stdout.decode()
        assert "backup ok" in out
        dump_name = out.strip().rsplit("/", 1)[1]

        # the file on disk is age ciphertext: no readable account data
        raw = docker(
            "run",
            "--rm",
            "-v",
            f"{volume}:/backups",
            "--entrypoint",
            "cat",
            image,
            f"/backups/{dump_name}",
        ).stdout
        assert raw.startswith(b"age-encryption.org/v1")
        assert b"example.com" not in raw.lower()
        assert b"CREATE TABLE" not in raw and b"PGDMP" not in raw

        def restore(
            identity_file: str, target: str, check: bool
        ) -> subprocess.CompletedProcess[bytes]:
            return docker(
                "run",
                "--rm",
                *host,
                *pg_env,
                "-e",
                f"PGPASSWORD={url.password}",
                "-v",
                f"{volume}:/backups:ro",
                "-v",
                f"{tmp_path}:/keys:ro",
                "--entrypoint",
                "/usr/local/bin/restore.sh",
                image,
                f"/backups/{dump_name}",
                f"/keys/{identity_file}",
                target,
                check=check,
            )

        with psycopg.connect(admin, autocommit=True) as conn:
            conn.execute(f'create database "restore_good_{run_id}"')
            conn.execute(f'create database "restore_bad_{run_id}"')

        bad = restore("wrong.txt", f"restore_bad_{run_id}", check=False)
        assert bad.returncode != 0
        assert table_digests(plain.rsplit("/", 1)[0] + f"/restore_bad_{run_id}") == {}

        restore("identity.txt", f"restore_good_{run_id}", check=True)
        restored = table_digests(plain.rsplit("/", 1)[0] + f"/restore_good_{run_id}")
        assert restored == source
    finally:
        docker("volume", "rm", "-f", volume, check=False)
        with psycopg.connect(admin, autocommit=True) as conn:
            for name in (f"restore_good_{run_id}", f"restore_bad_{run_id}"):
                conn.execute(f'drop database if exists "{name}" with (force)')
