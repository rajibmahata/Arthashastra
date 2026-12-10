"""Generate server keys as Docker secret files. Never overwrites an existing file.

Usage: python -m arthashastra.security.keygen [--dir secrets] [master_key hmac_key jwt_key]

Keep an offline copy of master_key: losing it loses every encrypted field (docs/07).
"""

from __future__ import annotations

import argparse
import base64
import os
import secrets
import sys
from collections.abc import Sequence
from pathlib import Path

KEY_NAMES = ("master_key", "hmac_key", "jwt_key")


def generate_key() -> str:
    """Base64 of 32 random bytes."""
    return base64.b64encode(secrets.token_bytes(32)).decode()


def write_key(path: Path) -> bool:
    """Create ``path`` with a new key. Returns False and leaves the file alone if it exists."""
    try:
        # O_EXCL: refuse to overwrite even if the file appears between check and write.
        # 0644 inside an owner-only directory: Compose mounts file secrets with the host mode
        # and the containers run as other uids (docs/07 Key management).
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o644)
    except FileExistsError:
        return False
    with os.fdopen(fd, "w", encoding="utf-8", newline="") as f:
        f.write(generate_key())
    return True


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Create server keys; never overwrites.")
    parser.add_argument("--dir", default="secrets", type=Path)
    parser.add_argument("names", nargs="*", help=f"any of {', '.join(KEY_NAMES)} (default all)")
    args = parser.parse_args(argv)
    names: list[str] = list(args.names) or list(KEY_NAMES)
    unknown = sorted(set(names) - set(KEY_NAMES))
    if unknown:
        parser.error(f"unknown key name: {', '.join(unknown)}")
    args.dir.mkdir(mode=0o700, exist_ok=True)
    refused = False
    for name in names:
        if write_key(args.dir / name):
            print(f"create {name}")
        else:
            print(f"refuse {name}: file exists, not overwritten", file=sys.stderr)
            refused = True
    return 1 if refused else 0


if __name__ == "__main__":
    sys.exit(main())
