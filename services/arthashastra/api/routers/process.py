"""/process/*: stateless processing (docs/04, rule 1).

Nothing here touches the database, writes a file or logs a body. The device keeps what comes
back; the server keeps nothing after the response.
"""

from __future__ import annotations

from datetime import datetime, time
from functools import lru_cache
from typing import Annotated
from zoneinfo import ZoneInfo

import anyio
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from starlette.formparsers import MultiPartParser

from arthashastra.api.capped import capped_route
from arthashastra.api.deps import CurrentPrincipal, current_principal, server_keys, unauthorized
from arthashastra.api.errors import ProblemError
from arthashastra.api.schemas.process import (
    ClassifyIn,
    ClassifyOut,
    ClassifyResult,
    LabelOut,
    ParsedTxn,
    SmsBatchIn,
    SmsBatchOut,
    SmsResult,
    StatementLineOut,
    StatementOut,
)
from arthashastra.classify.engine import (
    ConditionError,
    Engine,
    EngineRule,
    TxnView,
    check_user_conditions,
)
from arthashastra.classify.normalise import normalise
from arthashastra.classify.seeds import engine_from_seeds
from arthashastra.db.seed import load_seed_files
from arthashastra.parsers.files import FileError, open_document
from arthashastra.parsers.sms.codes import extract_codes, mode_for
from arthashastra.parsers.sms.filter import bank_header, is_otp
from arthashastra.parsers.sms.parse import Ignored, ParsedSms, parse_sms
from arthashastra.parsers.statements.counterparty import counterparty_of
from arthashastra.parsers.statements.parse import StatementError, StatementLine, parse_statement
from arthashastra.security import auth_service
from arthashastra.security.ratelimit import PROCESS_LIMIT, limiter

SMS_MAX_BYTES = 2 * 1024 * 1024
MAX_UPLOAD_BYTES = 20_000_000  # Caddy has the same limit
# The framework writes a file over 1 MB to disk. No upload may ever reach that (rule 1).
MultiPartParser.spool_max_size = MAX_UPLOAD_BYTES + 1
IST = ZoneInfo("Asia/Kolkata")
# One file is parsed at a time in a process: a large PDF needs much memory.
_PARSING = anyio.CapacityLimiter(1)

sms_router = APIRouter(
    prefix="/process",
    tags=["process"],
    dependencies=[Depends(current_principal)],
    route_class=capped_route(SMS_MAX_BYTES, "Send fewer messages"),
)


def _one(index: int, sender: str, body: str, received_at: datetime) -> SmsResult:
    # Second line of defence: the phone filters first, so an old or faulty companion cannot
    # put personal messages through.
    if bank_header(sender) is None:
        return SmsResult(index=index, status="filtered", reason="not_bank")
    if is_otp(body):
        return SmsResult(index=index, status="filtered", reason="otp")
    result = parse_sms(body, received_at)
    if isinstance(result, ParsedSms):
        return SmsResult(
            index=index,
            status="parsed",
            transaction=ParsedTxn(
                amount_paise=result.amount_paise,
                direction=result.direction,
                mode=result.mode,
                account_last4=result.account_last4,
                account_kind=result.account_kind,
                counterparty_raw=result.counterparty_raw,
                ref_no=result.ref_no,
                balance_after_paise=result.balance_after_paise,
                occurred_at=result.occurred_at,
                codes=list(result.codes),
            ),
        )
    if isinstance(result, Ignored):
        return SmsResult(index=index, status="ignored", reason=result.reason)
    return SmsResult(index=index, status="failed", reason=result.reason)


@sms_router.post("/sms", response_model=SmsBatchOut)
@limiter.limit(PROCESS_LIMIT)
async def process_sms(request: Request, body: SmsBatchIn, p: CurrentPrincipal) -> SmsBatchOut:
    return SmsBatchOut(
        results=[_one(i, m.sender, m.body, m.received_at) for i, m in enumerate(body.messages)]
    )


_PROBLEMS = {
    "password-required": (422, "This file is password protected. Enter the password."),
    "wrong-password": (422, "The password does not open this file."),
    "unsupported-file": (422, "Upload a PDF, CSV or XLSX statement."),
    "file-too-large": (413, "The file is too large."),
    "unreadable-statement": (
        422,
        "This statement could not be read exactly, so nothing was imported.",
    ),
}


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


def _line_out(index: int, line: StatementLine) -> StatementLineOut:
    codes = extract_codes(line.narration)
    mode = mode_for(codes)
    return StatementLineOut(
        index=index,
        occurred_at=datetime.combine(line.date, time(12), IST),
        narration=line.narration,
        amount_paise=line.amount_paise,
        direction=line.direction,
        balance_after_paise=line.balance_paise,
        ref_no=line.ref_no,
        mode=mode,
        counterparty_raw=counterparty_of(line.narration, mode),
        codes=codes,
    )


async def _signed_in(request: Request) -> None:
    """Checked before the body is read, so a stranger cannot make the server hold a file."""
    scheme, _, token = request.headers.get("authorization", "").partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise unauthorized()
    async with request.app.state.session_factory() as db:
        if await auth_service.principal_from_access(db, server_keys(request), token) is None:
            raise unauthorized()


classify_router = APIRouter(
    prefix="/process", tags=["process"], dependencies=[Depends(current_principal)]
)

statement_router = APIRouter(
    prefix="/process",
    tags=["process"],
    dependencies=[Depends(current_principal)],
    route_class=capped_route(MAX_UPLOAD_BYTES, "Upload at most 20 MB", _signed_in),
)


@statement_router.post("/statement", response_model=StatementOut)
@limiter.limit(PROCESS_LIMIT)
async def process_statement(
    request: Request,
    p: CurrentPrincipal,
    file: Annotated[UploadFile, File()],
    password_protected: Annotated[bool, Form()],
    password: Annotated[str | None, Form(max_length=128)] = None,
    card: Annotated[bool, Form()] = False,
) -> StatementOut:
    """Read in memory, answer, forget. The password is used to open the file and dropped."""
    if password_protected and not password:
        raise HTTPException(422, "Enter the password, or choose not password protected")
    if password and not password_protected:
        raise HTTPException(422, "Send a password only for a password protected file")
    data = await file.read()
    lines = await anyio.to_thread.run_sync(
        _read, data, password_protected, password, card, limiter=_PARSING
    )
    return StatementOut(
        lines=[_line_out(i, line) for i, line in enumerate(lines)],
        period_from=min(line.date for line in lines),
        period_to=max(line.date for line in lines),
    )


@lru_cache(maxsize=1)
def _system() -> tuple[Engine, frozenset[str]]:
    data = load_seed_files()
    return engine_from_seeds(data), frozenset(c.key for c in data.categories)


def _engine_with(user_rules: list[EngineRule]) -> Engine:
    base, _ = _system()
    rules = [r for rules in base.by_layer.values() for r in rules] + user_rules
    return Engine(rules, base.directory)


@classify_router.post("/classify", response_model=ClassifyOut)
@limiter.limit(PROCESS_LIMIT)
async def process_classify(request: Request, body: ClassifyIn, p: CurrentPrincipal) -> ClassifyOut:
    """Layers 1 to 5 over the minimal fields. The device adds its learned model (layer 6)."""
    _, known = _system()
    user_rules: list[EngineRule] = []
    for rule in body.rules_snapshot.user_rules:
        try:
            check_user_conditions(rule.conditions)
        except ConditionError as exc:
            raise HTTPException(422, f"Rule {rule.id}: {exc}") from None
        if rule.category_key not in known:
            raise HTTPException(422, f"Rule {rule.id}: unknown category")
        user_rules.append(
            EngineRule(
                f"user.{rule.id}",
                "user",
                rule.priority,
                rule.conditions,
                rule.flow_type,
                rule.category_key,
            )
        )
    engine = _engine_with(user_rules)
    results = []
    for item in body.transactions:
        n = normalise(item.counterparty or "")
        text = " ".join([n.match_text, *item.codes]).strip().upper()
        view = TxnView(
            direction=item.direction,
            amount_paise=item.amount_paise,
            mode=item.mode,
            text=text,
            counterparty=n.match_text,
            counterparty_hmac=item.counterparty_hmac,
            counterparty_kind=item.counterparty_kind,
            own_payment_id_kind=item.own_payment_id_kind,
            counterparty_is_own_bank=item.counterparty_is_own_bank,
            day_of_month=item.day_of_month,
            recurring_kind=item.recurring_kind,
            same_amount_as_series=item.same_amount_as_series,
        )
        found = engine.classify(view)
        results.append(
            ClassifyResult(
                ref=item.ref,
                label=None
                if found is None
                else LabelOut(
                    flow_type=found.flow_type,
                    category_key=found.category_key,
                    confidence=found.confidence,
                    rule_id=found.rule_id,
                    label_source=found.source,
                    merchant=found.merchant,
                ),
            )
        )
    return ClassifyOut(results=results)
