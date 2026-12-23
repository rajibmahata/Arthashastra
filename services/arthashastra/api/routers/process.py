"""/process/*: stateless processing (docs/04, rule 1).

Nothing here touches the database, writes a file or logs a body. The device keeps what comes
back; the server keeps nothing after the response.
"""

from __future__ import annotations

import json
from datetime import datetime, time, timedelta
from functools import lru_cache
from typing import Annotated, Literal, cast
from zoneinfo import ZoneInfo

import anyio
from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from pydantic import ValidationError
from starlette.formparsers import MultiPartParser

from arthashastra.api.capped import capped_route
from arthashastra.api.deps import CurrentPrincipal, current_principal, server_keys, unauthorized
from arthashastra.api.errors import ProblemError
from arthashastra.api.schemas.process import (
    AccountHintOut,
    AssetOut,
    CasCheckOut,
    CasOut,
    ClassifyIn,
    ClassifyOut,
    ClassifyResult,
    DetectOut,
    ExcelMapping,
    ExcelOut,
    HoldingOut,
    InstrumentOut,
    InvestmentTxnOut,
    LabelOut,
    ParsedTxn,
    PaymentOut,
    PaymentsOut,
    SheetOut,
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
from arthashastra.parsers.cas.parse import CasError, parse_cas
from arthashastra.parsers.detect import detect
from arthashastra.parsers.excel.parse import ExcelError, propose, read_assets
from arthashastra.parsers.files import Document, FileError, open_document
from arthashastra.parsers.sms.codes import extract_codes, mode_for
from arthashastra.parsers.sms.filter import bank_header, is_otp, is_scam
from arthashastra.parsers.sms.parse import Ignored, ParsedSms, parse_sms
from arthashastra.parsers.statements.counterparty import counterparty_of
from arthashastra.parsers.statements.header import AccountHint, read_header
from arthashastra.parsers.statements.parse import (
    Statement,
    StatementError,
    StatementLine,
    read_payment_list,
    read_statement,
    same_day_order,
)
from arthashastra.parsers.statements.spend_words import category_for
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


def sms_result(index: int, sender: str, body: str, received_at: datetime) -> SmsResult:
    # Second line of defence: the phone filters first, so an old or faulty companion cannot
    # put personal messages through.
    if bank_header(sender) is None:
        return SmsResult(index=index, status="filtered", reason="not_bank")
    if is_otp(body):
        return SmsResult(index=index, status="filtered", reason="otp")
    if is_scam(body):
        return SmsResult(index=index, status="filtered", reason="scam")
    result = parse_sms(body, received_at)
    if isinstance(result, ParsedSms):
        return SmsResult(
            index=index,
            status="parsed",
            transaction=ParsedTxn(
                amount_paise=result.amount_paise,
                direction=cast("Literal['debit', 'credit']", result.direction),
                mode=result.mode,
                account_last4=result.account_last4,
                account_kind=cast("Literal['bank', 'card']", result.account_kind),
                counterparty_raw=result.counterparty_raw,
                ref_no=result.ref_no,
                balance_after_paise=result.balance_after_paise,
                occurred_at=result.occurred_at,
                codes=list(result.codes),
                card_type=cast("Literal['debit', 'credit'] | None", result.card_type),
            ),
        )
    if isinstance(result, Ignored):
        return SmsResult(index=index, status="ignored", reason=result.reason)
    return SmsResult(index=index, status="failed", reason=result.reason)


@sms_router.post("/sms", response_model=SmsBatchOut)
@limiter.limit(PROCESS_LIMIT)
async def process_sms(request: Request, body: SmsBatchIn, p: CurrentPrincipal) -> SmsBatchOut:
    return SmsBatchOut(
        results=[
            sms_result(i, m.sender, m.body, m.received_at) for i, m in enumerate(body.messages)
        ]
    )


_PROBLEMS = {
    "password-required": (422, "This file is password protected. Enter the password."),
    "wrong-password": (422, "The password does not open this file."),
    "unsupported-file": (422, "Upload a PDF, Excel, CSV, text or web page file."),
    "picture-file": (422, "A photo cannot be read exactly. Upload the file from your bank."),
    "scanned-pdf": (422, "This PDF is a scan. Upload the PDF from your bank."),
    "no-section": (422, "This file has no other account."),
    "no-direction": (422, "This file does not say which amounts came in and which went out."),
    "file-too-large": (413, "The file is too large."),
    "unreadable-statement": (
        422,
        "This statement could not be read exactly, so nothing was imported.",
    ),
    "unreadable-cas": (422, "This statement could not be read as a CAS, so nothing was imported."),
    "unsupported-cas": (422, "Upload the CAS as a PDF."),
    "unreadable-sheet": (422, "This sheet could not be read, so nothing was imported."),
}


def _problem(code: str, reason: str | None = None) -> ProblemError:
    status, detail = _PROBLEMS[code]
    if reason:
        detail = f"{detail} Reason: {reason}."
    return ProblemError(status, f"urn:arthashastra:problem:{code}", "Upload refused", detail)


def _unreadable(exc: StatementError) -> ProblemError:
    if exc.code in ("scanned-pdf", "no-section", "no-direction"):
        return _problem(exc.code)
    return _problem("unreadable-statement", exc.code)


def _read(
    data: bytes, protected: bool, password: str | None, card: bool, section: int
) -> tuple[Statement, AccountHint, bool]:
    document = _open(data, protected, password)
    hint = read_header(document)
    try:
        try:
            return read_statement(document, card=card, section=section), hint, card
        except StatementError as exc:
            # The file itself says that it is a card statement: a purchase needs no mark.
            if card or exc.code != "no-direction" or hint.kind != "card":
                raise
            return read_statement(document, card=True, section=section), hint, True
    except StatementError as exc:
        raise _unreadable(exc) from None


def _line_out(index: int, line: StatementLine, position: int = 0) -> StatementLineOut:
    codes = extract_codes(line.narration)
    mode = mode_for(codes)
    return StatementLineOut(
        index=index,
        occurred_at=datetime.combine(line.date, time(12), IST)
        + timedelta(seconds=min(position, 3600)),
        narration=line.narration,
        amount_paise=line.amount_paise,
        direction=cast("Literal['debit', 'credit']", line.direction),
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
    section: Annotated[int, Form(ge=0, le=50)] = 0,
) -> StatementOut:
    """Read in memory, answer, forget. The password is used to open the file and dropped."""
    _check_password_fields(password_protected, password)
    data = await file.read()
    statement, hint, as_card = await anyio.to_thread.run_sync(
        _read, data, password_protected, password, card, section, limiter=_PARSING
    )
    if section:  # the header names the main account, not this one
        hint = AccountHint(hint.bank, None, hint.kind)
    lines = statement.lines
    order = same_day_order(lines)
    return StatementOut(
        account_hint=AccountHintOut(
            bank=hint.bank, last4=hint.last4, kind="card" if hint.kind == "card" else "bank"
        ),
        lines=[_line_out(i, line, order[i]) for i, line in enumerate(lines)],
        period_from=min(line.date for line in lines),
        period_to=max(line.date for line in lines),
        other_sections=statement.other_sections,
        other_lines=statement.other_lines,
        card=as_card,
    )


def _payments(data: bytes, protected: bool, password: str | None) -> list[StatementLine]:
    document = _open(data, protected, password)
    try:
        return read_payment_list(document)
    except StatementError as exc:
        raise _unreadable(exc) from None


@statement_router.post("/payments", response_model=PaymentsOut)
@limiter.limit(PROCESS_LIMIT)
async def process_payments(
    request: Request,
    p: CurrentPrincipal,
    file: Annotated[UploadFile, File()],
    password_protected: Annotated[bool, Form()],
    password: Annotated[str | None, Form(max_length=128)] = None,
) -> PaymentsOut:
    """The owner's own list of payments, such as a monthly expense sheet (CR-063)."""
    _check_password_fields(password_protected, password)
    data = await file.read()
    lines = await anyio.to_thread.run_sync(
        _payments, data, password_protected, password, limiter=_PARSING
    )
    order = same_day_order(lines)
    return PaymentsOut(
        lines=[
            PaymentOut(
                **_line_out(i, line, order[i]).model_dump(),
                category_key=category_for(line.category, line.direction)
                or category_for(line.narration, line.direction),
            )
            for i, line in enumerate(lines)
        ],
        period_from=min(line.date for line in lines),
        period_to=max(line.date for line in lines),
    )


def _detect(data: bytes, protected: bool, password: str | None) -> str:
    return detect(_open(data, protected, password))


@statement_router.post("/detect", response_model=DetectOut)
@limiter.limit(PROCESS_LIMIT)
async def process_detect(
    request: Request,
    p: CurrentPrincipal,
    file: Annotated[UploadFile, File()],
    password_protected: Annotated[bool, Form()],
    password: Annotated[str | None, Form(max_length=128)] = None,
) -> DetectOut:
    """Which kind of file this is. Nothing of the file is in the answer."""
    _check_password_fields(password_protected, password)
    data = await file.read()
    kind = await anyio.to_thread.run_sync(
        _detect, data, password_protected, password, limiter=_PARSING
    )
    return DetectOut(kind=cast("Literal['statement', 'cas', 'payments', 'assets']", kind))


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


def _open(data: bytes, protected: bool, password: str | None) -> Document:
    try:
        return open_document(data, protected=protected, password=password)
    except FileError as exc:
        raise _problem(exc.code) from None


def _check_password_fields(protected: bool, password: str | None) -> None:
    if protected and not password:
        raise HTTPException(422, "Enter the password, or choose not password protected")
    if password and not protected:
        raise HTTPException(422, "Send a password only for a password protected file")


def _cas(data: bytes, protected: bool, password: str | None) -> CasOut:
    document = _open(data, protected, password)
    try:
        result = parse_cas(document)
    except CasError as exc:
        raise _problem("wrong-password" if exc.code == "wrong-password" else exc.code) from None
    return CasOut(
        source=result.source,
        cas_type=result.cas_type,
        period_from=result.period_from,
        period_to=result.period_to,
        instruments=[InstrumentOut(**vars(i)) for i in result.instruments],
        holdings=[HoldingOut(**vars(h)) for h in result.holdings],
        transactions=[InvestmentTxnOut(**vars(t)) for t in result.transactions],
        warning_count=result.warning_count,
        checks=[CasCheckOut(**vars(c)) for c in result.checks],
    )


@statement_router.post("/cas", response_model=CasOut)
@limiter.limit(PROCESS_LIMIT)
async def process_cas(
    request: Request,
    p: CurrentPrincipal,
    file: Annotated[UploadFile, File()],
    password_protected: Annotated[bool, Form()],
    password: Annotated[str | None, Form(max_length=128)] = None,
) -> CasOut:
    """Instruments, holdings and investment transactions of a CAS. Read in memory, then
    forgotten. The result has no name, PAN, address, phone or full folio number."""
    _check_password_fields(password_protected, password)
    data = await file.read()
    return await anyio.to_thread.run_sync(
        _cas, data, password_protected, password, limiter=_PARSING
    )


def _excel(
    data: bytes, protected: bool, password: str | None, mapping: ExcelMapping | None
) -> ExcelOut:
    document = _open(data, protected, password)
    try:
        if mapping is None:
            proposal = propose(document)
            return ExcelOut(
                sheets=[
                    SheetOut(name=s.name, header_row=s.header_row, columns=s.columns)
                    for s in proposal.sheets
                ],
                proposed=None
                if proposal.sheet is None or proposal.header_row is None
                else ExcelMapping(
                    sheet=proposal.sheet, header_row=proposal.header_row, columns=proposal.columns
                ),
            )
        read = read_assets(
            document,
            sheet=mapping.sheet,
            header_row=mapping.header_row,
            columns=mapping.columns,
            default_kind=mapping.default_kind,
        )
    except ExcelError as exc:
        raise ProblemError(
            422,
            f"urn:arthashastra:problem:{exc.code}",
            "Upload refused",
            _PROBLEMS["unreadable-sheet"][1] + f" Reason: {exc.code}.",
        ) from None
    return ExcelOut(
        assets=[AssetOut(**vars(a)) for a in read.assets],
        skipped=read.skipped,
        unread_sheets=read.unread_sheets,
    )


@statement_router.post("/excel", response_model=ExcelOut)
@limiter.limit(PROCESS_LIMIT)
async def process_excel(
    request: Request,
    p: CurrentPrincipal,
    file: Annotated[UploadFile, File()],
    password_protected: Annotated[bool, Form()],
    password: Annotated[str | None, Form(max_length=128)] = None,
    mapping: Annotated[str | None, Form(max_length=4000)] = None,
) -> ExcelOut:
    """Without ``mapping``: sheets and a proposed column mapping. With it (JSON): the assets."""
    _check_password_fields(password_protected, password)
    parsed: ExcelMapping | None = None
    if mapping:
        try:
            parsed = ExcelMapping.model_validate(json.loads(mapping))
        except (ValueError, ValidationError):
            raise HTTPException(422, "The mapping is not valid") from None
    data = await file.read()
    return await anyio.to_thread.run_sync(
        _excel, data, password_protected, password, parsed, limiter=_PARSING
    )
