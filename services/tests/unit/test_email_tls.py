"""Port 465 uses implicit TLS, other ports use STARTTLS (smtp_security auto)."""

from __future__ import annotations

from typing import Any, ClassVar

import pytest

from arthashastra.config import Settings
from arthashastra.notify import email as mailer


class FakeSmtp:
    log: ClassVar[list[str]] = []

    def __init__(self, *a: Any, **k: Any) -> None:
        self.kind = type(self).__name__

    def __enter__(self) -> FakeSmtp:
        FakeSmtp.log.append(f"open {self.kind}")
        return self

    def __exit__(self, *a: object) -> None:
        return None

    def starttls(self, **k: Any) -> None:
        FakeSmtp.log.append("starttls")

    def login(self, user: str, password: str) -> None:
        FakeSmtp.log.append("login")

    def send_message(self, msg: Any) -> None:
        FakeSmtp.log.append("send")


class SmtpSsl(FakeSmtp):
    pass


class SmtpPlain(FakeSmtp):
    pass


@pytest.mark.parametrize(
    ("port", "security", "expected"),
    [
        (465, "auto", ["open SmtpSsl", "login", "send"]),
        (587, "auto", ["open SmtpPlain", "starttls", "login", "send"]),
        (2525, "ssl", ["open SmtpSsl", "login", "send"]),
        (465, "starttls", ["open SmtpPlain", "starttls", "login", "send"]),
    ],
)
def test_transport_follows_port_and_setting(
    monkeypatch: pytest.MonkeyPatch, port: int, security: str, expected: list[str]
) -> None:
    FakeSmtp.log = []
    monkeypatch.setattr(mailer.smtplib, "SMTP_SSL", SmtpSsl)
    monkeypatch.setattr(mailer.smtplib, "SMTP", SmtpPlain)
    s = Settings(
        smtp_host="mail.example.test",
        smtp_port=port,
        smtp_security=security,
        smtp_user="u@example.test",
        smtp_password="pw",
        _secrets_dir=None,
    )
    mailer._send_blocking(s, "to@example.test", "Subject", "Body")
    assert FakeSmtp.log == expected
