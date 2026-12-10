"""/accounts and /payment-ids: the own accounts, cards, wallets and UPI IDs of the user.

Numbers and IDs are stored encrypted with an HMAC search key and returned masked only. Every
query is scoped to the signed-in user; another user row is a 404.
"""

from __future__ import annotations

import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from fastapi.exceptions import RequestValidationError
from psycopg.errors import UniqueViolation
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from arthashastra.api.deps import Context, CurrentPrincipal, current_principal
from arthashastra.api.schemas.accounts import (
    LAST4_REQUIRED,
    NEEDS_LAST4,
    AccountIn,
    AccountOut,
    AccountPage,
    AccountPatch,
    PaymentIdIn,
    PaymentIdOut,
    PaymentIdPage,
    PaymentIdPatch,
    payment_value,
)
from arthashastra.db.models import Account, PaymentId
from arthashastra.security import audit, auth_service
from arthashastra.security.crypto import decrypt, encrypt
from arthashastra.security.masking import mask_account, mask_upi


def _no_store(response: Response) -> None:
    response.headers["Cache-Control"] = "no-store"


_AUTH = [Depends(current_principal), Depends(_no_store)]
accounts = APIRouter(prefix="/accounts", tags=["accounts"], dependencies=_AUTH)
payment_ids = APIRouter(prefix="/payment-ids", tags=["payment-ids"], dependencies=_AUTH)

Limit = Annotated[int, Query(ge=1, le=200)]


def _invalid(field: str, message: str) -> RequestValidationError:
    """Same 422 problem shape as schema validation, for checks that need the stored row."""
    return RequestValidationError([{"loc": ("body", field), "msg": message, "type": "value_error"}])


async def _save(c: Context, duplicate: str) -> None:
    """Flush, turning a unique index clash into a 409 that does not repeat the value."""
    try:
        await c.db.flush()
    except IntegrityError as exc:
        if not isinstance(exc.orig, UniqueViolation):
            raise
        await c.db.rollback()
        raise HTTPException(409, duplicate) from None


async def _audit(
    c: Context, user_id: uuid.UUID, action: str, entity: str, entity_id: uuid.UUID, fields: Any
) -> None:
    await audit.record(
        c.db,
        c.keys,
        action=action,
        user_id=user_id,
        entity=entity,
        entity_id=entity_id,
        ip=c.ip,
        detail={"fields": sorted(fields)},  # field names only, never values
    )


# ---------------------------------------------------------------- accounts

_DUPLICATE_ACCOUNT = "This account is already registered"
_ADD_LAST4 = ". Add the last 4 digits to tell two accounts apart"


def _duplicate(row: Account) -> str:
    return _DUPLICATE_ACCOUNT + (_ADD_LAST4 if row.last4_enc is None else "")


def _set_last4(c: Context, data_key: bytes, row: Account, last4: str | None) -> None:
    if last4 is None:
        row.last4_enc = row.last4_hmac = None
        return
    row.last4_enc = encrypt(data_key, last4, column="accounts.last4_enc")
    row.last4_hmac = c.keys.search_key(last4, purpose="accounts.last4")


def _set_display_name(data_key: bytes, row: Account, name: str | None) -> None:
    row.display_name_enc = (
        None if name is None else encrypt(data_key, name, column="accounts.display_name_enc")
    )


def _account_out(data_key: bytes, row: Account) -> AccountOut:
    return AccountOut.model_validate(
        {
            "id": row.id,
            "kind": row.kind,
            "institution": row.institution,
            "last4_masked": None
            if row.last4_enc is None
            else mask_account(decrypt(data_key, row.last4_enc, column="accounts.last4_enc")),
            "display_name": None
            if row.display_name_enc is None
            else decrypt(data_key, row.display_name_enc, column="accounts.display_name_enc"),
            "is_own": row.is_own,
            "created_at": row.created_at,
            "updated_at": row.updated_at,
        }
    )


@accounts.get("", response_model=AccountPage)
async def list_accounts(
    p: CurrentPrincipal, c: Context, cursor: uuid.UUID | None = None, limit: Limit = 50
) -> AccountPage:
    query = select(Account).where(Account.user_id == p.user.id)
    if cursor is not None:
        query = query.where(Account.id > cursor)  # UUID v7 ids sort by creation time
    rows = list(await c.db.scalars(query.order_by(Account.id).limit(limit + 1)))
    key = auth_service.data_key(c.keys, p.user)
    return AccountPage(
        items=[_account_out(key, r) for r in rows[:limit]],
        next_cursor=rows[limit - 1].id if len(rows) > limit else None,
    )


@accounts.post("", response_model=AccountOut, status_code=201)
async def add_account(body: AccountIn, p: CurrentPrincipal, c: Context) -> AccountOut:
    key = auth_service.data_key(c.keys, p.user)
    row = Account(
        user_id=p.user.id, kind=body.kind, institution=body.institution, is_own=body.is_own
    )
    _set_last4(c, key, row, body.last4)
    _set_display_name(key, row, body.display_name)
    c.db.add(row)
    await _save(c, _duplicate(row))
    await _audit(c, p.user.id, "account.created", "accounts", row.id, body.model_fields_set)
    await c.db.commit()
    return _account_out(key, row)


@accounts.patch("/{account_id}", response_model=AccountOut)
async def change_account(
    account_id: uuid.UUID, body: AccountPatch, p: CurrentPrincipal, c: Context
) -> AccountOut:
    row = await c.db.scalar(
        select(Account)
        .where(Account.id == account_id, Account.user_id == p.user.id)
        .with_for_update()
    )
    if row is None:
        raise HTTPException(404, "Not found")
    key = auth_service.data_key(c.keys, p.user)
    sent = body.model_fields_set
    if "last4" in sent:
        if body.last4 is None and row.kind in NEEDS_LAST4:
            raise _invalid("last4", LAST4_REQUIRED)
        _set_last4(c, key, row, body.last4)
    if "display_name" in sent:
        _set_display_name(key, row, body.display_name)
    if body.institution is not None:
        row.institution = body.institution
    if body.is_own is not None:
        row.is_own = body.is_own
    if sent:
        await _save(c, _duplicate(row))
        await _audit(c, p.user.id, "account.updated", "accounts", row.id, sent)
        await c.db.commit()
    return _account_out(key, row)


# ---------------------------------------------------------------- payment ids

_DUPLICATE_PAYMENT_ID = "This payment ID is already registered"


async def _require_own_account(c: Context, user_id: uuid.UUID, account_id: uuid.UUID) -> None:
    found = await c.db.scalar(
        select(Account.id).where(Account.id == account_id, Account.user_id == user_id)
    )
    if found is None:
        raise HTTPException(404, "Account not found")


def _set_value(c: Context, data_key: bytes, row: PaymentId, value: str) -> None:
    row.value_enc = encrypt(data_key, value, column="payment_ids.value_enc")
    row.value_hmac = c.keys.search_key(value, purpose="payment_ids.value")


def _payment_id_out(data_key: bytes, row: PaymentId) -> PaymentIdOut:
    value = decrypt(data_key, row.value_enc, column="payment_ids.value_enc")
    return PaymentIdOut.model_validate(
        {
            "id": row.id,
            "kind": row.kind,
            "value_masked": mask_upi(value) if "@" in value else mask_account(value),
            "account_id": row.account_id,
            "created_at": row.created_at,
            "updated_at": row.updated_at,
        }
    )


@payment_ids.get("", response_model=PaymentIdPage)
async def list_payment_ids(
    p: CurrentPrincipal, c: Context, cursor: uuid.UUID | None = None, limit: Limit = 50
) -> PaymentIdPage:
    query = select(PaymentId).where(PaymentId.user_id == p.user.id)
    if cursor is not None:
        query = query.where(PaymentId.id > cursor)
    rows = list(await c.db.scalars(query.order_by(PaymentId.id).limit(limit + 1)))
    key = auth_service.data_key(c.keys, p.user)
    return PaymentIdPage(
        items=[_payment_id_out(key, r) for r in rows[:limit]],
        next_cursor=rows[limit - 1].id if len(rows) > limit else None,
    )


@payment_ids.post("", response_model=PaymentIdOut, status_code=201)
async def add_payment_id(body: PaymentIdIn, p: CurrentPrincipal, c: Context) -> PaymentIdOut:
    if body.account_id is not None:
        await _require_own_account(c, p.user.id, body.account_id)
    key = auth_service.data_key(c.keys, p.user)
    row = PaymentId(user_id=p.user.id, kind=body.kind, account_id=body.account_id)
    _set_value(c, key, row, body.value)
    c.db.add(row)
    await _save(c, _DUPLICATE_PAYMENT_ID)
    await _audit(c, p.user.id, "payment_id.created", "payment_ids", row.id, body.model_fields_set)
    await c.db.commit()
    return _payment_id_out(key, row)


@payment_ids.patch("/{payment_id}", response_model=PaymentIdOut)
async def change_payment_id(
    payment_id: uuid.UUID, body: PaymentIdPatch, p: CurrentPrincipal, c: Context
) -> PaymentIdOut:
    row = await c.db.scalar(
        select(PaymentId)
        .where(PaymentId.id == payment_id, PaymentId.user_id == p.user.id)
        .with_for_update()
    )
    if row is None:
        raise HTTPException(404, "Not found")
    key = auth_service.data_key(c.keys, p.user)
    sent = body.model_fields_set
    if "value" in sent:
        if body.value is None:
            raise _invalid("value", "value cannot be empty")
        try:
            value = payment_value(row.kind, body.value)
        except ValueError as exc:
            raise _invalid("value", str(exc)) from None
        _set_value(c, key, row, value)
    if "account_id" in sent:
        if body.account_id is not None:
            await _require_own_account(c, p.user.id, body.account_id)
        row.account_id = body.account_id
    if sent:
        await _save(c, _DUPLICATE_PAYMENT_ID)
        await _audit(c, p.user.id, "payment_id.updated", "payment_ids", row.id, sent)
        await c.db.commit()
    return _payment_id_out(key, row)
