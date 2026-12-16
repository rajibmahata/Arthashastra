"""The TypeScript device auth code (packages/core/src/auth) against the real API over HTTP.

Starts the app with uvicorn on a free port, then runs vitest test/interop.test.ts against it. The
email code and the TOTP clock pass through two small files."""

from __future__ import annotations

import asyncio
import os
import re
import shutil
import socket
import subprocess
from pathlib import Path

import pytest
import uvicorn
from fastapi import FastAPI

from arthashastra.config import Settings
from arthashastra.notify import email as mailer
from arthashastra.security import auth_service

pytestmark = pytest.mark.integration
REPO = Path(__file__).resolve().parents[3]


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


@pytest.mark.skipif(shutil.which("npx") is None, reason="node is not installed")
async def test_device_auth_code_works_against_the_real_server(
    app: FastAPI, settings: Settings, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    clock_file = tmp_path / "clock.txt"
    mail_file = tmp_path / "mail.txt"
    clock_file.write_text("0")

    monkeypatch.setattr(auth_service, "epoch", lambda: float(clock_file.read_text()))

    async def fake_send(_s: Settings, _to: str, _subject: str, body: str) -> bool:
        found = re.search(r"code is (\d{6})", body)
        if found:  # other mails (password changed, reset done) carry no code
            mail_file.write_text(found.group(1))
        return True

    monkeypatch.setattr(mailer, "send_email", fake_send)

    port = _free_port()
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    task = asyncio.create_task(server.serve())
    try:
        for _ in range(100):
            if server.started:
                break
            await asyncio.sleep(0.1)
        assert server.started
        npx = shutil.which("npx")
        assert npx
        # A thread, because the Windows selector loop cannot start subprocesses.
        proc = await asyncio.to_thread(
            subprocess.run,
            [npx, "vitest", "run", "test/interop.test.ts"],
            cwd=REPO / "packages" / "core",
            env={
                **os.environ,
                "INTEROP_URL": f"http://127.0.0.1:{port}",
                "INTEROP_CLOCK": str(clock_file),
                "INTEROP_MAIL": str(mail_file),
            },
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=240,
            check=False,
        )
        text = proc.stdout + proc.stderr
        assert proc.returncode == 0, text[-4000:]
        assert "6 passed" in text, text[-2000:]
    finally:
        server.should_exit = True
        await task
