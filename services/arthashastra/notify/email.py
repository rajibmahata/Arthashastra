"""Email for codes and account notices. Never carries financial content (docs/07)."""

from __future__ import annotations

import asyncio
import smtplib
import ssl
from email.message import EmailMessage

import structlog

from arthashastra.config import Settings

log = structlog.get_logger()


def _send_blocking(settings: Settings, to: str, subject: str, body: str) -> None:
    msg = EmailMessage()
    msg["From"], msg["To"], msg["Subject"] = settings.smtp_from, to, subject
    msg.set_content(body)
    assert settings.smtp_host is not None  # noqa: S101 - checked by the caller
    context = ssl.create_default_context()
    implicit = settings.smtp_security == "ssl" or (
        settings.smtp_security == "auto" and settings.smtp_port == 465
    )
    smtp: smtplib.SMTP
    if implicit:
        smtp = smtplib.SMTP_SSL(settings.smtp_host, settings.smtp_port, timeout=15, context=context)
    else:
        smtp = smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=15)
    with smtp:
        if not implicit:
            smtp.starttls(context=context)
        if settings.smtp_user and settings.smtp_password:
            smtp.login(settings.smtp_user, settings.smtp_password.get_secret_value())
        smtp.send_message(msg)


async def send_email(settings: Settings, to: str, subject: str, body: str) -> bool:
    """True when handed to the mail server. Failures are logged without the address or text."""
    if not settings.smtp_host:
        log.warning("email_not_configured", subject_kind=subject[:24])
        return False
    try:
        await asyncio.to_thread(_send_blocking, settings, to, subject, body)
    except (OSError, smtplib.SMTPException) as exc:
        log.error("email_failed", error_type=type(exc).__name__)
        return False
    return True
