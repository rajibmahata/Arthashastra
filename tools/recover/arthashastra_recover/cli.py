"""arthashastra-recover: offline admin recovery (docs/12, section 3). Run on the admin laptop only.

keygen   create the admin recovery key pair; the private key file is locked with a passphrase
unseal   open a dk_by_admin blob and write the Data Key to a file
rewrap   lock a Data Key with a temporary password and print what the server needs
recover  unseal then rewrap in one step (the normal use)
"""

from __future__ import annotations

import argparse
import base64
import getpass
import json
import os
import secrets
import stat
import sys
from collections.abc import Sequence
from pathlib import Path

from arthashastra_recover import crypto

AD_KEYFILE = b"arthashastra:admin-key-file"
KDF = crypto.KdfParams(opslimit=3, memlimit=256 * 1024 * 1024)  # an offline tool can afford more
PASSWORD_ALPHABET = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
TEMP_PASSWORD_LENGTH = 20
DEFAULT_PARAMS = crypto.KdfParams()


class UsageError(Exception):
    """A mistake of the operator. The message is safe to print."""


def _passphrase(path: str | None, prompt: str, *, confirm: bool = False) -> str:
    if path:
        return Path(path).read_text(encoding="utf-8").strip("\r\n")
    first = getpass.getpass(prompt)
    if confirm and getpass.getpass("Repeat: ") != first:
        raise UsageError("The passphrases differ")
    if len(first) < 12:
        raise UsageError("Use a passphrase of at least 12 characters")
    return first


def _write_private(path: Path, data: bytes) -> None:
    if path.exists():
        raise UsageError(f"{path} already exists; it is never overwritten")
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, stat.S_IRUSR | stat.S_IWUSR)
    with os.fdopen(fd, "wb") as handle:
        handle.write(data)


def seal_key_file(public: bytes, secret: bytes, passphrase: str) -> bytes:
    salt = crypto.random_bytes(crypto.SALT_BYTES)
    key = crypto.derive_password_keys(passphrase, salt, KDF).wrap_key
    return salt + crypto.lock(key, public + secret, AD_KEYFILE)


def open_key_file(blob: bytes, passphrase: str) -> tuple[bytes, bytes]:
    if len(blob) <= crypto.SALT_BYTES:
        raise UsageError("This is not an admin key file")
    key = crypto.derive_password_keys(passphrase, blob[: crypto.SALT_BYTES], KDF).wrap_key
    try:
        both = crypto.unlock(key, blob[crypto.SALT_BYTES :], AD_KEYFILE)
    except crypto.CryptoError:
        raise UsageError("Wrong passphrase or damaged key file") from None
    return both[:32], both[32:]


def generate_temp_password() -> str:
    return "".join(secrets.choice(PASSWORD_ALPHABET) for _ in range(TEMP_PASSWORD_LENGTH))


def b64(raw: bytes) -> str:
    return base64.b64encode(raw).decode()


def rewrap(
    dk: bytes, temp_password: str, params: crypto.KdfParams = DEFAULT_PARAMS
) -> dict[str, object]:
    """What `POST /admin/recovery/{id}/complete` needs. Nothing here lets the server open the DK."""
    salt = crypto.random_bytes(crypto.SALT_BYTES)
    keys = crypto.derive_password_keys(temp_password, salt, params)
    return {
        "kdf_salt": b64(salt),
        "kdf_params": {"opslimit": params.opslimit, "memlimit": params.memlimit},
        "auth_key": b64(keys.auth_key),
        "dk_by_password": b64(crypto.lock(keys.wrap_key, dk, crypto.AD_DK_PASSWORD)),
    }


def _unseal(args: argparse.Namespace) -> bytes:
    public, secret = open_key_file(
        Path(args.key).read_bytes(), _passphrase(args.passphrase_file, "Key passphrase: ")
    )
    try:
        return crypto.unseal_from_admin(Path(args.blob).read_bytes(), public, secret)
    except crypto.CryptoError:
        raise UsageError("This blob was not sealed to this key") from None


def _temp_password(args: argparse.Namespace) -> tuple[str, bool]:
    if args.temp_password_file:
        return Path(args.temp_password_file).read_text(encoding="utf-8").strip("\r\n"), False
    return generate_temp_password(), True


def run(args: argparse.Namespace) -> int:
    if args.command == "keygen":
        out = Path(args.out)
        out.mkdir(parents=True, exist_ok=True)
        public, secret = crypto.admin_keypair()
        phrase = _passphrase(args.passphrase_file, "New key passphrase: ", confirm=True)
        _write_private(out / "admin_private.key", seal_key_file(public, secret, phrase))
        (out / "admin_public.key").write_text(public.hex() + "\n", encoding="utf-8")
        print(f"Public key (build into the app as ADMIN_RECOVERY_PUBLIC_KEY): {public.hex()}")
        print("Keep admin_private.key in two offline places. It is useless without the passphrase.")
        return 0
    if args.command == "unseal":
        _write_private(Path(args.out), _unseal(args).hex().encode())
        return 0
    if args.command == "rewrap":
        dk = bytes.fromhex(Path(args.dk_file).read_text(encoding="utf-8").strip())
        password, generated = _temp_password(args)
        print(json.dumps(rewrap(dk, password)))
        if generated:
            print(f"Temporary password (tell the user out of band): {password}", file=sys.stderr)
        return 0
    password, generated = _temp_password(args)
    print(json.dumps(rewrap(_unseal(args), password)))
    if generated:
        print(f"Temporary password (tell the user out of band): {password}", file=sys.stderr)
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="arthashastra-recover", description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)  # fmt: skip
    sub = parser.add_subparsers(dest="command", required=True)
    keygen = sub.add_parser("keygen", help="create the admin recovery key pair")
    keygen.add_argument("--out", required=True, help="folder for the key files")
    unseal = sub.add_parser("unseal", help="open dk_by_admin and write the Data Key to a file")
    rewrap_p = sub.add_parser("rewrap", help="lock a Data Key with a temporary password")
    rewrap_p.add_argument("--dk-file", required=True)
    recover = sub.add_parser("recover", help="unseal and rewrap in one step")
    for p in (keygen, unseal, recover):
        p.add_argument("--passphrase-file", help="read the key passphrase from a file")
    for p in (unseal, recover):
        p.add_argument("--key", required=True, help="admin_private.key")
        p.add_argument("--blob", required=True, help="dk_by_admin.bin from the admin panel")
    unseal.add_argument("--out", required=True)
    for p in (rewrap_p, recover):
        p.add_argument("--temp-password-file", help="default: a generated password")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        return run(args)
    except (UsageError, OSError, ValueError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
