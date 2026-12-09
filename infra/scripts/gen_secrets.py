"""Create dev secrets in ./secrets if missing. Never overwrites. Run: make secrets."""

from __future__ import annotations

import base64
import secrets
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2] / "secrets"


def write(name: str, value: str) -> None:
    path = ROOT / name
    if path.exists():
        print(f"keep   {name}")
        return
    path.write_text(value, encoding="utf-8", newline="")
    print(f"create {name}")


def age_recipient() -> str:
    """Public key of a throwaway age identity. The private key is printed once to a local file."""
    out = subprocess.run(  # noqa: S603
        ["docker", "run", "--rm", "alpine:3", "sh", "-c", "apk add -q age >/dev/null && age-keygen 2>&1"],  # noqa: S607
        check=True, capture_output=True, text=True,
    ).stdout
    pub = next(line.split(": ", 1)[1].strip() for line in out.splitlines() if "public key" in line)
    (ROOT / "age_identity.dev.txt").write_text(out, encoding="utf-8")
    return pub


def main() -> int:
    ROOT.mkdir(exist_ok=True)
    write("db_password", secrets.token_urlsafe(24))
    write("master_key", base64.b64encode(secrets.token_bytes(32)).decode())
    write("hmac_key", base64.b64encode(secrets.token_bytes(32)).decode())
    if not (ROOT / "age_recipient").exists():
        write("age_recipient", age_recipient())
    else:
        print("keep   age_recipient")
    return 0


if __name__ == "__main__":
    sys.exit(main())
