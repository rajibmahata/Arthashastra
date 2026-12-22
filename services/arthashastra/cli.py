"""Server CLI. Run inside the api container:

    docker compose exec api python -m arthashastra.cli revoke-access

The email is prompted, never taken as an argument. Accounts are created from a device (signup)
and passwords are reset through recovery, so the server has no create-user or reset-password:
it never sees a password or a Data Key.
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from collections.abc import Sequence

import structlog

from arthashastra.config import Settings, get_settings
from arthashastra.db.session import make_engine, make_session_factory
from arthashastra.logging import configure_logging
from arthashastra.security import auth_service
from arthashastra.security.crypto import KeyConfigError, Keys

log = structlog.get_logger()


class CliError(Exception):
    pass


def _input(prompt: str) -> str:
    return input(prompt)


def _ask_email() -> str:
    email = _input("Email: ")
    try:
        return auth_service.normalise_email(email)
    except auth_service.InvalidEmail as exc:
        raise CliError(str(exc)) from None


async def _revoke_access(settings: Settings) -> None:
    keys = Keys.from_settings(settings)
    email = _ask_email()
    engine = make_engine(settings)
    try:
        async with make_session_factory(engine)() as db:
            try:
                counts = await auth_service.revoke_access(db, keys, email=email)
            except auth_service.UserNotFound as exc:
                raise CliError(str(exc)) from None
            await db.commit()
    finally:
        await engine.dispose()
    log.info("access_revoked_cli", **counts)
    print(
        f"Access revoked: {counts['passkeys']} passkeys deleted, {counts['devices']} devices "
        f"and {counts['sessions']} sessions revoked. Password and TOTP are unchanged."
    )


async def _make_admin(settings: Settings) -> None:
    keys = Keys.from_settings(settings)
    email = _ask_email()
    engine = make_engine(settings)
    try:
        async with make_session_factory(engine)() as db:
            try:
                await auth_service.make_admin(db, keys, email=email)
            except auth_service.UserNotFound as exc:
                raise CliError(str(exc)) from None
            await db.commit()
    finally:
        await engine.dispose()
    print("This account is now an admin.")


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m arthashastra.cli")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser(
        "revoke-access",
        help="delete passkeys and revoke all devices and sessions of a user (email prompted)",
    )
    sub.add_parser("make-admin", help="give an existing account the admin role (email prompted)")
    args = parser.parse_args(argv)
    configure_logging(stderr=True)
    settings = get_settings()
    actions = {
        "revoke-access": _revoke_access,
        "make-admin": _make_admin,
    }
    action = actions[args.command]
    try:
        asyncio.run(action(settings))
    except (CliError, KeyConfigError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":  # pragma: no cover
    sys.exit(main())
