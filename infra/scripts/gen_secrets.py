"""Create DEV secrets in ./secrets if missing. Never overwrites. Run: make secrets.

Production: generate the age identity offline and put only its public recipient on the
server. A private key on the same host as the backups defeats the encryption.
"""

from __future__ import annotations

import base64
import os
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
    # Compose bind-mounts file secrets with the host mode, and the containers run as other
    # uids (api 10001, backup 70). So files are 0644 and the directory is 0700 (owner only).
    os.chmod(path, 0o644)  # nosemgrep: python.lang.security.audit.insecure-file-permissions.insecure-file-permissions
    print(f"create {name}")


def age_recipient() -> str:
    """Public key of a throwaway age identity. The private key is printed once to a local file."""
    out = subprocess.run(  # noqa: S603
        ["docker", "run", "--rm", "alpine:3.20", "sh", "-c", "apk add -q age >/dev/null && age-keygen 2>&1"],  # noqa: S607
        check=True, capture_output=True, text=True,
    ).stdout
    pub = next(line.split(": ", 1)[1].strip() for line in out.splitlines() if "public key" in line)
    ident = ROOT / "age_identity.dev.txt"
    ident.write_text(out, encoding="utf-8")
    os.chmod(ident, 0o600)
    return pub


def main() -> int:
    ROOT.mkdir(exist_ok=True)
    os.chmod(ROOT, 0o700)  # nosemgrep: python.lang.security.audit.insecure-file-permissions.insecure-file-permissions
    write("db_password", secrets.token_urlsafe(24))
    write("master_key", base64.b64encode(secrets.token_bytes(32)).decode())
    write("hmac_key", base64.b64encode(secrets.token_bytes(32)).decode())
    write("jwt_key", base64.b64encode(secrets.token_bytes(32)).decode())
    if not (ROOT / "age_recipient").exists():
        write("age_recipient", age_recipient())
    else:
        print("keep   age_recipient")
    return 0


if __name__ == "__main__":
    sys.exit(main())
