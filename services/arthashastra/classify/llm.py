"""Layer 7: GPT-5 nano through the ``openai`` SDK, off unless LLM_ENABLED is true.

Only masked text goes out: the normalised merchant text with account numbers, UPI IDs, names,
phone numbers, e-mail and PAN replaced, the mode, the direction and a rough size. A payee that is
a person is never sent. The reply must be one category of the fixed list. Confidence is capped
at 0.85 so that the model alone never makes an automatic label above the rules.

The client is a small protocol, so the tests use a fake one and no test makes a network call.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Protocol

from arthashastra.security.masking import mask_for_llm

MODEL = "gpt-5-nano"
MAX_CONFIDENCE = 0.85
# Micro dollars per token (USD 0.05 and 0.40 per million). Update when the price changes.
INPUT_MICRO_USD = 0.05
OUTPUT_MICRO_USD = 0.40
MAX_OUTPUT_TOKENS = 200
SYSTEM = (
    "You label one Indian bank transaction for a personal budget. Reply with JSON only: "
    '{"category": <one of the given keys>, "confidence": <0 to 1>}. Never invent a key.'
)


@dataclass(frozen=True)
class Reply:
    text: str
    input_tokens: int
    output_tokens: int


class Client(Protocol):
    async def complete(self, *, system: str, user: str, schema: dict[str, object]) -> Reply: ...


@dataclass(frozen=True)
class LlmLabel:
    category_key: str
    confidence: float
    input_tokens: int
    output_tokens: int

    @property
    def cost_micro_usd(self) -> int:
        return round(self.input_tokens * INPUT_MICRO_USD + self.output_tokens * OUTPUT_MICRO_USD)


def build_request(
    *,
    match_text: str,
    mode: str,
    direction: str,
    amount_paise: int,
    categories: Sequence[str],
    known_names: Sequence[str] = (),
) -> tuple[str, dict[str, object]]:
    """The user message and the JSON schema. Everything in it has been masked."""
    payload = {
        "text": mask_for_llm(match_text, known_names),
        "mode": mode,
        "direction": direction,
        "amount_rupees_digits": len(str(amount_paise // 100)),
        "categories": list(categories),
    }
    schema: dict[str, object] = {
        "type": "object",
        "properties": {
            "category": {"type": "string", "enum": list(categories)},
            "confidence": {"type": "number", "minimum": 0, "maximum": 1},
        },
        "required": ["category", "confidence"],
        "additionalProperties": False,
    }
    return json.dumps(payload), schema


def parse_reply(reply: Reply, categories: Sequence[str]) -> LlmLabel | None:
    """None for anything that is not exactly what was asked for."""
    try:
        data = json.loads(reply.text)
        category, stated = data["category"], float(data["confidence"])
    except (ValueError, KeyError, TypeError):
        return None
    if category not in categories or not 0 <= stated <= 1:
        return None
    return LlmLabel(category, min(stated, MAX_CONFIDENCE), reply.input_tokens, reply.output_tokens)


async def classify(
    client: Client,
    *,
    match_text: str,
    mode: str,
    direction: str,
    amount_paise: int,
    categories: Sequence[str],
    known_names: Sequence[str] = (),
) -> LlmLabel | None:
    user, schema = build_request(
        match_text=match_text,
        mode=mode,
        direction=direction,
        amount_paise=amount_paise,
        categories=categories,
        known_names=known_names,
    )
    return parse_reply(await client.complete(system=SYSTEM, user=user, schema=schema), categories)


class OpenAiClient:
    """The real client. Created only when LLM_ENABLED is true and a key is configured."""

    def __init__(self, api_key: str) -> None:
        from openai import AsyncOpenAI

        self._client = AsyncOpenAI(api_key=api_key, timeout=30, max_retries=1)

    async def complete(self, *, system: str, user: str, schema: dict[str, object]) -> Reply:
        response = await self._client.chat.completions.create(
            model=MODEL,
            messages=[{"role": "system", "content": system}, {"role": "user", "content": user}],
            response_format={
                "type": "json_schema",
                "json_schema": {"name": "label", "strict": True, "schema": schema},
            },
            max_completion_tokens=MAX_OUTPUT_TOKENS,
        )
        usage = response.usage
        return Reply(
            response.choices[0].message.content or "",
            usage.prompt_tokens if usage else 0,
            usage.completion_tokens if usage else 0,
        )
