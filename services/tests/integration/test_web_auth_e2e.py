"""Browser end-to-end for the auth screens: the real API serves the exported web build on one origin
(like Caddy does) and Playwright drives Chrome through signup, authenticator setup, lock and unlock,
sign in, password change and forgot password.

Needs the web build: `npm run export:e2e` in apps/client (skipped when dist-e2e is missing)."""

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
from fastapi.staticfiles import StaticFiles
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.responses import Response
from starlette.types import Scope

from arthashastra.config import Settings
from arthashastra.notify import email as mailer
from arthashastra.security import auth_service

pytestmark = pytest.mark.integration
CLIENT = Path(__file__).resolve().parents[3] / "apps" / "client"
DIST = CLIENT / "dist-e2e"


class SpaFiles(StaticFiles):
    """Serve index.html for any path that is not a file, so deep links like /sign-in work."""

    async def get_response(self, path: str, scope: Scope) -> Response:
        try:
            return await super().get_response(path, scope)
        except StarletteHTTPException as exc:
            if exc.status_code != 404:
                raise
            return await super().get_response("index.html", scope)


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


@pytest.mark.skipif(not (DIST / "index.html").exists(), reason="run `npm run export:e2e` first")
@pytest.mark.skipif(shutil.which("node") is None, reason="node is not installed")
async def test_auth_screens_in_a_real_browser(
    app: FastAPI, monkeypatch: pytest.MonkeyPatch, tmp_path: Path
) -> None:
    clock_file = tmp_path / "clock.txt"
    mail_file = tmp_path / "mail.txt"
    clock_file.write_text("0")
    monkeypatch.setattr(auth_service, "epoch", lambda: float(clock_file.read_text()))

    async def fake_send(_s: Settings, _to: str, _subject: str, body: str) -> bool:
        found = re.search(r"code is (\d{6})", body)
        if found:
            mail_file.write_text(found.group(1))
        return True

    monkeypatch.setattr(mailer, "send_email", fake_send)
    app.mount("/", SpaFiles(directory=DIST), name="web")

    port = _free_port()
    server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, log_level="warning"))
    task = asyncio.create_task(server.serve())
    try:
        for _ in range(100):
            if server.started:
                break
            await asyncio.sleep(0.1)
        assert server.started
        node = shutil.which("node")
        assert node
        shots = CLIENT / "design-qa" / "auth"
        proc = await asyncio.to_thread(
            subprocess.run,
            [node, "e2e/auth.mjs"],
            cwd=CLIENT,
            env={
                **os.environ,
                "E2E_URL": f"http://127.0.0.1:{port}",
                "E2E_CLOCK": str(clock_file),
                "E2E_MAIL": str(mail_file),
                "E2E_SHOTS": str(shots),
            },
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=300,
            check=False,
        )
        assert proc.returncode == 0, (proc.stdout + proc.stderr)[-5000:]
    finally:
        server.should_exit = True
        await task
