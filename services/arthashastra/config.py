"""Application settings. Secrets come from Docker secret files, never from git or logs."""

from __future__ import annotations

from functools import lru_cache
from typing import Literal
from urllib.parse import quote

from pydantic import Field, SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_prefix="", secrets_dir="/run/secrets", extra="ignore", hide_input_in_errors=True
    )

    environment: str = "dev"
    database_url: str | None = None
    db_host: str = "db"
    db_port: int = 5432
    db_name: str = "arthashastra"
    db_user: str = "arthashastra"
    db_password: SecretStr | None = None
    db_connect_timeout_s: int = 3

    master_key: SecretStr | None = None
    # Version of master_key; stored on each user row with the wrapped data key (rotation).
    master_key_version: int = 1
    hmac_key: SecretStr | None = None
    # Signs access, pending and passkey challenge tokens. Separate so it can rotate alone (D4).
    jwt_key: SecretStr | None = None

    # Passkeys are bound to this domain (D7). A domain change means enrolling passkeys again.
    rp_id: str = "localhost"
    rp_name: str = "Arthashastra"
    rp_origin: str = "https://localhost:8443"

    rate_limit_enabled: bool = True

    # The refresh cookie is Secure (HTTPS only). Turn this off ONLY for a test server reached over
    # plain HTTP (a phone on a USB cable). The app refuses to start in prod or staging with it off.
    cookie_secure: bool = True

    llm_enabled: bool = False
    llm_monthly_token_cap: int = 200_000

    # Email for codes and account notices only (never financial content).
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_user: str | None = None
    smtp_password: SecretStr | None = None
    smtp_from: str = "no-reply@localhost"
    # auto: implicit TLS on port 465, STARTTLS on any other port. ssl or starttls force one.
    smtp_security: Literal["auto", "ssl", "starttls"] = "auto"
    # Comma separated emails. The first of them to sign up becomes the admin; once an admin
    # exists signup never makes another (cli make-admin does). Empty: the first account.
    admin_emails: str = ""
    # Phase 1 has one user: signup closes after the first account unless this is true.
    allow_signup: bool = False
    # Google Play review only (CR-057): this one account may type this fixed code as its second
    # step, because a reviewer has no authenticator app. Both empty (the default) turns it off.
    # The account must hold made up data; an admin can never use it. Clear both after the review.
    review_email: str = ""
    review_code: SecretStr | None = None
    # Encrypted sync data one account may keep on the server, in MB.
    sync_quota_mb: int = Field(default=256, ge=32, le=10_000)
    # Only read when llm_enabled is true. The compose network blocks egress by default.
    openai_api_key: SecretStr | None = None
    allowed_origins: str = ""

    # The public endpoint the iPhone Shortcut calls. Off by default (owner request 2026-12-18):
    # when false the route does not exist and returns 404, so nothing from an iPhone is accepted.
    shortcut_enabled: bool = False
    # iPhone Shortcut inbox (M13). How long sealed items wait for a device, in days.
    inbox_retention_days: int = Field(default=14, ge=1, le=90)
    # Keep a message the server could not parse (sealed, unreadable) so a device can retry it after
    # a parser update. False drops it at once: the Shortcut then answers "failed" and nothing waits.
    inbox_keep_failed: bool = True

    @field_validator("allowed_origins")
    @classmethod
    def _no_wildcard_origin(cls, v: str) -> str:
        # Credentialed CORS with "*" would let any site call the API with the session cookie.
        if "*" in v:
            raise ValueError("ALLOWED_ORIGINS must list explicit origins, not a wildcard")
        return v

    @field_validator("review_code")
    @classmethod
    def _strong_review_code(cls, v: SecretStr | None) -> SecretStr | None:
        raw = "" if v is None else v.get_secret_value()
        if not raw:
            return None
        if not (raw.isascii() and raw.isdigit() and 12 <= len(raw) <= 32):
            raise ValueError("REVIEW_CODE must be 12 to 32 digits")
        return v

    @property
    def sqlalchemy_url(self) -> str:
        """Async SQLAlchemy URL (psycopg 3 driver)."""
        if self.database_url:
            return self.database_url
        pw = quote(self.db_password.get_secret_value(), safe="") if self.db_password else ""
        return (
            f"postgresql+psycopg://{self.db_user}:{pw}@{self.db_host}:{self.db_port}/{self.db_name}"
        )

    @property
    def conninfo(self) -> str:
        """Plain libpq URL for psycopg and Procrastinate."""
        return self.sqlalchemy_url.replace("postgresql+psycopg://", "postgresql://", 1)

    @property
    def admin_email_list(self) -> list[str]:
        return [e.strip().lower() for e in self.admin_emails.split(",") if e.strip()]

    @property
    def cors_origins(self) -> list[str]:
        return [o.strip() for o in self.allowed_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()
