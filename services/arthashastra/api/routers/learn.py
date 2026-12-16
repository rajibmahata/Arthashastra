"""/ml/train and /llm/proxy (docs/04). Stateless: the examples and prompts are not stored.

The only things kept are the token counts of an LLM call (table llm_usage, no text).
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

import anyio
from fastapi import APIRouter, Depends, HTTPException, Request
from sqlalchemy import func, select

from arthashastra.api.deps import Context, CurrentPrincipal, current_principal
from arthashastra.api.schemas.process import LlmIn, LlmOut, TrainIn, TrainOut
from arthashastra.classify import llm, ml
from arthashastra.db.models import LlmUsage
from arthashastra.db.seed import load_seed_files
from arthashastra.security.masking import mask_for_llm
from arthashastra.security.ratelimit import limiter

router = APIRouter(tags=["learn"], dependencies=[Depends(current_principal)])
LLM_LIMIT = "30/hour"
_TRAINING = anyio.CapacityLimiter(1)


def _fit(body: TrainIn) -> TrainOut:
    samples = [
        ml.Sample(
            e.text.upper(),
            tuple(e.codes),
            e.mode,
            e.direction,
            10 ** (e.amount_bucket - 1) * 100,  # any amount of that many digits
            e.label,
        )
        for e in body.examples
    ]
    model = ml.train(samples)
    if model is None:
        return TrainOut(trained=False, reason="too-few-labels")
    return TrainOut(trained=True, weights=ml.export_weights(model), eval_accuracy=model.accuracy)


@router.post("/ml/train", response_model=TrainOut)
@limiter.limit("6/hour")
async def train(request: Request, body: TrainIn, p: CurrentPrincipal) -> TrainOut:
    """Fits on the examples in memory and returns weights as JSON. Nothing is kept."""
    known = {c.key for c in load_seed_files().categories}
    if any(e.label not in known for e in body.examples):
        raise HTTPException(422, "A label is not a known category")
    return await anyio.to_thread.run_sync(_fit, body, limiter=_TRAINING)


def _client(request: Request) -> llm.Client:
    """The real client only when the owner turned the LLM on and gave a key."""
    override: llm.Client | None = getattr(request.app.state, "llm_client", None)
    if override is not None:
        return override
    settings = request.app.state.settings
    if settings.openai_api_key is None:
        raise HTTPException(403, "The language model is not available")
    return llm.OpenAiClient(settings.openai_api_key.get_secret_value())


@router.post("/llm/proxy", response_model=LlmOut)
@limiter.limit(LLM_LIMIT)
async def llm_proxy(request: Request, body: LlmIn, p: CurrentPrincipal, c: Context) -> LlmOut:
    """403 while LLM_ENABLED is false or the monthly token cap is used up (AC7.4). The prompt
    must already be masked on the device; a prompt that masking would still change is refused
    (AC7.5)."""
    settings = request.app.state.settings
    if not settings.llm_enabled:
        raise HTTPException(403, "The language model is turned off")
    if mask_for_llm(body.masked_prompt) != body.masked_prompt:
        raise HTTPException(422, "The prompt still holds personal data")
    month = datetime.now(UTC).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    used = await c.db.scalar(
        select(func.coalesce(func.sum(LlmUsage.input_tokens + LlmUsage.output_tokens), 0)).where(
            LlmUsage.user_id == p.user.id, LlmUsage.created_at >= month
        )
    )
    if (used or 0) >= settings.llm_monthly_token_cap:
        raise HTTPException(403, "The monthly limit of the language model is used up")
    schema: dict[str, Any] = body.schema_ or {"type": "object"}
    reply = await _client(request).complete(
        system=llm.SYSTEM, user=body.masked_prompt, schema=schema
    )
    c.db.add(
        LlmUsage(
            user_id=p.user.id,
            input_tokens=reply.input_tokens,
            output_tokens=reply.output_tokens,
            cost_micro_usd=round(
                reply.input_tokens * llm.INPUT_MICRO_USD
                + reply.output_tokens * llm.OUTPUT_MICRO_USD
            ),
        )
    )
    await c.db.commit()
    return LlmOut(
        text=reply.text, input_tokens=reply.input_tokens, output_tokens=reply.output_tokens
    )
