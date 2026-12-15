"""structlog JSON logging with PII redaction (docs/07-SECURITY.md)."""

from __future__ import annotations

import json
import logging
import sys
from collections.abc import Mapping, MutableMapping
from datetime import UTC, datetime
from typing import Any

import structlog

# Field names that must never reach a log line. Later milestones add PII fields here
# (skill secure-field step 5).
REDACTED_KEYS: set[str] = {
    "password",
    "db_password",
    "new_password",
    "pdf_password",
    "token",
    "access_token",
    "refresh_token",
    "authorization",
    "cookie",
    "master_key",
    "hmac_key",
    "totp_secret",
    "body",
    "sms_body",
    "email",
    "phone",
    "pan",
    "last4",
    "upi_id",
    "vpa",
    # M1 auth and crypto fields
    "jwt_key",
    "data_key",
    "wrapped_data_key",
    "secret",
    "otpauth_uri",
    "code",
    "totp_code",
    "recovery_code",
    "recovery_codes",
    "pending_token",
    "challenge_token",
    "device_token",
    "credential",
    "set-cookie",
    "ip",
    "client_ip",
    "device_name",
    "name",
    "account_number",
    # M2 fields that are encrypted at rest
    "display_name",
    "display_alias",
    "value",
    "folio",
    "filename",
    "endpoint",
    "p256dh",
    "auth",
    "content",
    "tool_calls",
    "notes",
    # M3 ingest
    "sender",
    "messages",
}
REDACTED = "[redacted]"


def redact(value: Any) -> Any:
    """Copy of ``value`` with every key on the redaction list replaced, at any depth."""
    if isinstance(value, Mapping):
        return {
            k: REDACTED if str(k).lower() in REDACTED_KEYS else redact(v) for k, v in value.items()
        }
    if isinstance(value, list | tuple):
        return [redact(v) for v in value]
    return value


_redact = redact


def redact_processor(
    _logger: Any, _method: str, event_dict: MutableMapping[str, Any]
) -> MutableMapping[str, Any]:
    for key in list(event_dict):
        if key == "event":
            continue
        if key.lower() in REDACTED_KEYS:
            event_dict[key] = REDACTED
        else:
            event_dict[key] = _redact(event_dict[key])
    return event_dict


# Libraries that log the content they read (PDF text, form fields) at debug level.
_CONTENT_LOGGERS = ("pdfminer", "pdfplumber", "python_multipart", "multipart")


def configure_logging(level: int = logging.INFO, *, stderr: bool = False) -> None:
    """JSON logs on stdout (services) or stderr (CLI, whose stdout carries one-time output)."""
    stream = sys.stderr if stderr else sys.stdout
    for name in _CONTENT_LOGGERS:
        logging.getLogger(name).setLevel(logging.WARNING)
    logging.basicConfig(format="%(message)s", stream=stream, level=level)
    structlog.configure(
        logger_factory=structlog.PrintLoggerFactory(sys.stderr if stderr else None),
        processors=[
            structlog.contextvars.merge_contextvars,
            structlog.processors.add_log_level,
            structlog.processors.TimeStamper(fmt="iso", utc=True),
            redact_processor,
            structlog.processors.format_exc_info,
            structlog.processors.JSONRenderer(),
        ],
        wrapper_class=structlog.make_filtering_bound_logger(level),
        cache_logger_on_first_use=False,
    )


class JsonLineFormatter(logging.Formatter):
    """One JSON object per standard library record. A traceback becomes the error type only."""

    def format(self, record: logging.LogRecord) -> str:
        line = {
            "event": record.getMessage(),
            "level": record.levelname.lower(),
            "logger": record.name,
            "timestamp": datetime.fromtimestamp(record.created, UTC).isoformat(),
        }
        if record.exc_info and record.exc_info[0]:
            line["error_type"] = record.exc_info[0].__name__
        return json.dumps(line)


def json_stdlib_logging(level: int = logging.INFO) -> None:
    """Send the standard library loggers (Procrastinate) to stdout as JSON lines."""
    handler = logging.StreamHandler(sys.stdout)
    handler.setFormatter(JsonLineFormatter())
    logging.basicConfig(handlers=[handler], level=level, force=True)
