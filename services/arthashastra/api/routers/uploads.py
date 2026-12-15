"""/uploads and /validation. Files are read in memory and never written to disk (ADR 001).

The user says whether a file is password protected; only then is a password sent. It is used to
open the file and dropped: no store, no log, no job argument, no error text.
"""

from __future__ import annotations

import hashlib
import uuid
from typing import Annotated

import anyio
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from sqlalchemy import ColumnElement, and_, exists, func, select
from starlette.formparsers import MultiPartParser

from arthashastra.agents.reconcile import reconcile
from arthashastra.agents.runtime import enqueue
from arthashastra.agents.statements import import_lines
from arthashastra.api.capped import capped_route
from arthashastra.api.deps import (
    Context,
    CurrentPrincipal,
    current_principal,
    server_keys,
    unauthorized,
)
from arthashastra.api.errors import ProblemError
from arthashastra.api.schemas.uploads import (
    UnmatchedLine,
    Unreconciled,
    UploadCreated,
    UploadOut,
    ValidationStatus,
)
from arthashastra.db.models import Account, RawEvent, Transaction, TransactionSource, Upload
from arthashastra.parsers.files import FileError, open_document
from arthashastra.parsers.statements.parse import StatementError, StatementLine, parse_statement
from arthashastra.security import audit, auth_service
from arthashastra.security.crypto import encrypt
from arthashastra.security.ratelimit import UPLOAD_LIMIT, limiter

MAX_UPLOAD_BYTES = 20_000_000  # Caddy has the same limit
# The framework writes a file over 1 MB to disk. No upload may ever reach that.
MultiPartParser.spool_max_size = MAX_UPLOAD_BYTES + 1
_REPORT_LIMIT = 200
# One file is parsed at a time in a process: a large PDF needs much memory.
_PARSING = anyio.CapacityLimiter(1)

_PROBLEMS = {
    "password-required": (422, "This file is password protected. Enter the password."),
    "wrong-password": (422, "The password does not open this file."),
    "unsupported-file": (422, "Upload a PDF, CSV or XLSX statement."),
    "file-too-large": (413, "The file is too large."),
    "unreadable-statement": (
        422,
        "This statement could not be read exactly, so nothing was stored.",
    ),
}


async def _signed_in(request: Request) -> None:
    """Checked before the body is read. The route dependency checks again."""
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise unauthorized()
    keys = server_keys(request)
    async with request.app.state.session_factory() as db:
        if await auth_service.principal_from_access(db, keys, token) is None:
            raise unauthorized()


router = APIRouter(
    tags=["uploads"],
    route_class=capped_route(MAX_UPLOAD_BYTES, "Upload at most 20 MB", _signed_in),
    dependencies=[Depends(current_principal)],
)


def _problem(code: str, reason: str | None = None) -> ProblemError:
    status, detail = _PROBLEMS[code]
    if reason:
        detail = f"{detail} Reason: {reason}."
    return ProblemError(status, f"urn:arthashastra:problem:{code}", "Upload refused", detail)


def _read(data: bytes, protected: bool, password: str | None, card: bool) -> list[StatementLine]:
    try:
        document = open_document(data, protected=protected, password=password)
        return parse_statement(document, card=card)
    except FileError as exc:
        raise _problem(exc.code) from None
    except StatementError as exc:
        raise _problem("unreadable-statement", exc.code) from None


def _out(upload: Upload) -> UploadOut:
    return UploadOut(
        id=upload.id,
        kind=upload.kind,
        status=upload.status,
        parsed_count=upload.parsed_count,
        error=upload.error,
    )


@router.post("/uploads/statement", response_model=UploadCreated, status_code=202)
@limiter.limit(UPLOAD_LIMIT)
async def upload_statement(
    request: Request,
    p: CurrentPrincipal,
    c: Context,
    file: Annotated[UploadFile, File()],
    account_id: Annotated[uuid.UUID, Form()],
    password_protected: Annotated[bool, Form()],
    password: Annotated[str | None, Form(max_length=128)] = None,
) -> UploadCreated:
    if password_protected and not password:
        raise HTTPException(422, "Enter the password, or choose not password protected")
    if password and not password_protected:
        raise HTTPException(422, "Send a password only for a password protected file")
    account = await c.db.scalar(
        select(Account).where(Account.id == account_id, Account.user_id == p.user.id)
    )
    if account is None:
        raise HTTPException(404, "Account not found")
    if account.kind not in ("bank", "card", "wallet"):
        raise HTTPException(422, "Statements belong to a bank, card or wallet account")
    data = await file.read()
    lines = await anyio.to_thread.run_sync(
        _read, data, password_protected, password, account.kind == "card", limiter=_PARSING
    )
    data_key = auth_service.data_key(c.keys, p.user)
    upload = Upload(
        user_id=p.user.id,
        kind="statement",
        account_id=account.id,
        filename_enc=encrypt(
            data_key, (file.filename or "statement")[:200], column="uploads.filename_enc"
        ),
        sha256=hashlib.sha256(data).digest(),
        status="done",
        parsed_count=len(lines),
        period_from=min(line.date for line in lines),
        period_to=max(line.date for line in lines),
    )
    c.db.add(upload)
    await c.db.flush()
    new = await import_lines(c.db, c.keys, p.user, account.id, lines)
    await enqueue(c.db, reconcile, [upload.id])
    await audit.record(
        c.db,
        c.keys,
        user_id=p.user.id,
        actor="user",
        action="upload.statement",
        entity="uploads",
        entity_id=upload.id,
        ip=c.ip,
        detail={"lines": len(lines), "new": new},
    )
    await c.db.commit()
    return UploadCreated(**_out(upload).model_dump(), new_count=new)


@router.get("/uploads/{upload_id}", response_model=UploadOut)
async def get_upload(upload_id: uuid.UUID, p: CurrentPrincipal, c: Context) -> UploadOut:
    upload = await c.db.scalar(
        select(Upload).where(Upload.id == upload_id, Upload.user_id == p.user.id)
    )
    if upload is None:
        raise HTTPException(404, "Upload not found")
    return _out(upload)


def _has_source(*sources: str) -> ColumnElement[bool]:
    return exists().where(
        TransactionSource.transaction_id == Transaction.id,
        TransactionSource.raw_event_id == RawEvent.id,
        RawEvent.source.in_(sources),
    )


async def _unmatched(c: Context, *where: ColumnElement[bool]) -> tuple[list[UnmatchedLine], int]:
    total = await c.db.scalar(select(func.count()).select_from(Transaction).where(*where))
    rows = await c.db.scalars(
        select(Transaction)
        .where(*where)
        .order_by(Transaction.occurred_at.desc(), Transaction.id)
        .limit(_REPORT_LIMIT)
    )
    lines = [
        UnmatchedLine(
            transaction_id=t.id,
            account_id=t.account_id,
            occurred_at=t.occurred_at,
            amount_paise=t.amount_paise,
            direction=t.direction,
        )
        for t in rows.all()
        if t.account_id is not None
    ]
    return lines, total or 0


@router.get("/validation/status", response_model=ValidationStatus)
async def validation_status(p: CurrentPrincipal, c: Context) -> ValidationStatus:
    """Lines only one side knows. SMS count only for days an uploaded statement covers."""
    day = func.date(func.timezone("Asia/Kolkata", Transaction.occurred_at))
    covered = exists().where(
        Upload.user_id == p.user.id,
        Upload.account_id == Transaction.account_id,
        Upload.status == "done",
        and_(day >= Upload.period_from, day <= Upload.period_to),
    )
    mine = Transaction.user_id == p.user.id
    only_lines, lines_total = await _unmatched(
        c, mine, _has_source("statement"), ~_has_source("sms", "shortcut")
    )
    only_sms, sms_total = await _unmatched(
        c, mine, covered, _has_source("sms", "shortcut"), ~_has_source("statement")
    )
    return ValidationStatus(
        unreconciled=Unreconciled(
            statement_only=only_lines,
            statement_only_total=lines_total,
            sms_only=only_sms,
            sms_only_total=sms_total,
        )
    )
