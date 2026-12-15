"""Server CLI (ADR 003, plan M1 D1 and D2). Run inside the api container:

    docker compose exec api python -m arthashastra.cli create-user
    docker compose exec api python -m arthashastra.cli reset-password
    docker compose exec api python -m arthashastra.cli revoke-access
    docker compose exec api python -m arthashastra.cli requeue    (events never parsed)
    docker compose exec api python -m arthashastra.cli reparse    (after a template fix)

Email and password are always prompted, never taken as arguments (they would end up in the
shell history and the process list). The TOTP QR code, setup key and recovery codes are printed
once to the terminal (stdout). Log lines go to stderr and never contain them.
"""

from __future__ import annotations

import argparse
import asyncio
import getpass
import sys
from collections.abc import Sequence

import segno
import structlog

from arthashastra.agents.requeue import reparse_failed, requeue_received
from arthashastra.config import Settings, get_settings
from arthashastra.db.session import make_engine, make_session_factory
from arthashastra.logging import configure_logging
from arthashastra.security import auth_service
from arthashastra.security.crypto import KeyConfigError, Keys
from arthashastra.security.passwords import PasswordPolicyError, check_policy

log = structlog.get_logger()


class CliError(Exception):
    pass


def _input(prompt: str) -> str:
    return input(prompt)


def _getpass(prompt: str) -> str:
    return getpass.getpass(prompt)


def _ask_email() -> str:
    email = _input("Email: ")
    try:
        return auth_service.normalise_email(email)
    except auth_service.InvalidEmail as exc:
        raise CliError(str(exc)) from None


def _ask_password(label: str) -> str:
    first = _getpass(f"{label}: ")
    second = _getpass(f"Repeat {label.lower()}: ")
    if first != second:
        raise CliError("Passwords do not match")
    try:
        check_policy(first)
    except PasswordPolicyError as exc:
        raise CliError(str(exc)) from None
    return first


def _print_setup(created: auth_service.CreatedUser) -> None:
    out = sys.stdout
    print("User created. This is shown once.", file=out)
    print("Scan this QR code with your authenticator app:", file=out)
    try:
        segno.make(created.otpauth_uri, error="m").terminal(out=out, compact=True)
    except UnicodeEncodeError:  # pragma: no cover - terminal without UTF-8
        print("(this terminal cannot draw the QR code; use the setup key)", file=out)
    print(f"Setup key: {created.totp_secret}", file=out)
    print("Recovery codes (each works once; store them offline):", file=out)
    for code in created.recovery_codes:
        print(f"  {code}", file=out)


async def _create_user(settings: Settings) -> None:
    keys = Keys.from_settings(settings)
    email = _ask_email()
    password = _ask_password("Password")
    engine = make_engine(settings)
    try:
        async with make_session_factory(engine)() as db:
            try:
                created = await auth_service.create_user(db, keys, email=email, password=password)
            except auth_service.UserExists as exc:
                raise CliError(str(exc)) from None
            await db.commit()
    finally:
        await engine.dispose()
    log.info("user_created", user_id=str(created.user_id))
    _print_setup(created)


async def _reset_password(settings: Settings) -> None:
    keys = Keys.from_settings(settings)
    email = _ask_email()
    password = _ask_password("New password")
    engine = make_engine(settings)
    try:
        async with make_session_factory(engine)() as db:
            try:
                await auth_service.set_password_cli(db, keys, email=email, new_password=password)
            except auth_service.UserNotFound as exc:
                raise CliError(str(exc)) from None
            await db.commit()
    finally:
        await engine.dispose()
    log.info("password_reset_cli")
    print("Password changed. All sessions of this user are signed out.")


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


async def _requeue(settings: Settings) -> None:
    engine = make_engine(settings)
    try:
        async with make_session_factory(engine)() as db:
            queued, expired = await requeue_received(db)
            await db.commit()
    finally:
        await engine.dispose()
    print(f"Queued {queued} events. {expired} had no body left and are marked as failed.")


async def _reparse(settings: Settings) -> None:
    engine = make_engine(settings)
    try:
        async with make_session_factory(engine)() as db:
            queued = await reparse_failed(db)
            await db.commit()
    finally:
        await engine.dispose()
    print(f"Queued {queued} failed events to be parsed again.")


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="python -m arthashastra.cli")
    sub = parser.add_subparsers(dest="command", required=True)
    sub.add_parser("create-user", help="create a user (email and password are prompted)")
    sub.add_parser("reset-password", help="set a new password for a user (prompted)")
    sub.add_parser(
        "revoke-access",
        help="delete passkeys and revoke all devices and sessions of a user (email prompted)",
    )
    sub.add_parser("requeue", help="queue stored SMS that were never parsed")
    sub.add_parser("reparse", help="parse failed SMS again after a template fix")
    args = parser.parse_args(argv)
    configure_logging(stderr=True)
    settings = get_settings()
    actions = {
        "create-user": _create_user,
        "reset-password": _reset_password,
        "revoke-access": _revoke_access,
        "requeue": _requeue,
        "reparse": _reparse,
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
