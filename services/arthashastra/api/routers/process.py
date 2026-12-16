"""/process/*: stateless processing (docs/04, rule 1).

Nothing here touches the database, writes a file or logs a body. The device keeps what comes
back; the server keeps nothing after the response.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request

from arthashastra.api.capped import capped_route
from arthashastra.api.deps import CurrentPrincipal, current_principal
from arthashastra.api.schemas.process import ParsedTxn, SmsBatchIn, SmsBatchOut, SmsResult
from arthashastra.parsers.sms.filter import bank_header, is_otp
from arthashastra.parsers.sms.parse import Ignored, ParsedSms, parse_sms
from arthashastra.security.ratelimit import PROCESS_LIMIT, limiter

SMS_MAX_BYTES = 2 * 1024 * 1024

sms_router = APIRouter(
    prefix="/process",
    tags=["process"],
    dependencies=[Depends(current_principal)],
    route_class=capped_route(SMS_MAX_BYTES, "Send fewer messages"),
)


def _one(index: int, sender: str, body: str, received_at: object) -> SmsResult:
    # Second line of defence: the phone filters first, so an old or faulty companion cannot
    # put personal messages through.
    if bank_header(sender) is None:
        return SmsResult(index=index, status="filtered", reason="not_bank")
    if is_otp(body):
        return SmsResult(index=index, status="filtered", reason="otp")
    result = parse_sms(body, received_at)  # type: ignore[arg-type]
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
