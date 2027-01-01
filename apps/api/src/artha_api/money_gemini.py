"""A turn-scoped, stateless Gemini planner. No tools or access to a ledger.

Callers decide which data may leave Artha *before* invoking this adapter.
store=False is an interaction-storage switch, not a provider privacy policy.
"""

from __future__ import annotations

import asyncio
import json
from os import getenv
from typing import Any

import httpx
from pydantic import BaseModel, ValidationError

from .money_agent import PlannerError, PlannerQuotaError, PlannerTimeout

GEMINI_MODEL = "gemini-4-hydrogen"
PERSONAL_MODEL = "gemini-3.5-flash-lite"
INTERACTIONS_URL = "https://generativelanguage.googleapis.com/v1beta/interactions"
MAX_CALLS = 3
MAX_REPLY_BYTES = 128 * 1024


def gemini_api_key() -> str | None:
    """Presence alone never grants permission to use the model."""
    key = getenv("ARTHA_GEMINI_API_KEY", "").strip()
    return key or None


class GeminiQuotaError(PlannerQuotaError):
    """The provider declined this call for quota; do not retry or switch model."""


class GeminiBudgetError(PlannerError):
    """This particular turn already used its allowance."""


def _wire_schema(
    schema: dict[str, Any],
    definitions: dict[str, Any] | None = None,
    ancestors: tuple[str, ...] = (),
) -> dict[str, Any]:
    """Send the supported JSON Schema subset; validate the full schema on return."""
    definitions = schema.get("$defs", {}) if definitions is None else definitions
    if "$ref" in schema:
        ref = schema["$ref"]
        key = ref.removeprefix("#/$defs/")
        # Only expand finite local model definitions; never resolve external URLs.
        if ref == key or key not in definitions or key in ancestors:
            raise PlannerError
        return _wire_schema(definitions[key], definitions, (*ancestors, key))
    supported = ("type", "enum", "required", "additionalProperties")
    wire = {k: schema[k] for k in supported if k in schema}
    if schema.get("format") in ("date", "date-time"):
        wire["format"] = schema["format"]
    if "properties" in schema:
        wire["properties"] = {
            k: _wire_schema(v, definitions, ancestors) for k, v in schema["properties"].items()
        }
    if "anyOf" in schema:
        wire["anyOf"] = [_wire_schema(v, definitions, ancestors) for v in schema["anyOf"]]
    if "items" in schema:
        wire["items"] = _wire_schema(schema["items"], definitions, ancestors)
    if "const" in schema:
        wire["enum"] = [schema["const"]]
    return wire


def _output(raw: bytearray) -> str:
    response = json.loads(raw)
    if not isinstance(response, dict) or response.get("status") != "completed":
        raise PlannerError
    steps = response.get("steps")
    if not isinstance(steps, list) or not steps or not isinstance(steps[-1], dict):
        raise PlannerError
    # create ordinarily contains model-generated steps only. If an API revision
    # also echoes inputs before them, discard the entire prefix without inspecting
    # its content. Never treat user/tool input or a thought as a candidate answer.
    seen_model_step = False
    for step in steps:
        if not isinstance(step, dict):
            raise PlannerError
        kind = step.get("type")
        if kind == "user_input" and not seen_model_step:
            continue
        if kind not in ("thought", "model_output"):
            raise PlannerError
        seen_model_step = True
    last = steps[-1]
    parts = last.get("content")
    if last.get("type") != "model_output" or not isinstance(parts, list) or not parts:
        raise PlannerError
    if any(
        not isinstance(p, dict) or p.get("type") != "text" or not isinstance(p.get("text"), str)
        for p in parts
    ):
        raise PlannerError
    return "".join(p["text"] for p in parts)


class GeminiPlanner:
    """Construct exactly one instance per turn. Failed attempts consume budget too."""

    model_id = GEMINI_MODEL

    def __init__(self, api_key: str, *, transport: httpx.AsyncBaseTransport | None = None):
        self._key = api_key
        self._transport = transport
        self.calls_used = 0

    async def choose[T: BaseModel](
        self, model: type[T], instruction: str, data: dict[str, Any]
    ) -> T:
        payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        if len(payload.encode()) > 32_768:
            raise PlannerError
        return await self._choose(model, instruction, payload)

    async def choose_jpeg[T: BaseModel](
        self, model: type[T], instruction: str, jpeg_base64: str, caption: str = ""
    ) -> T:
        """Only accepts an already reduced, re-encoded image from the private preview route."""
        if not 0 < len(jpeg_base64) <= 4 * ((2 * 1024 * 1024 + 2) // 3):
            raise PlannerError
        return await self._choose(
            model,
            instruction,
            [
                {
                    "type": "text",
                    "text": json.dumps({"user_caption": caption}, ensure_ascii=False)
                    if caption
                    else "Classify the attached image using the schema.",
                },
                {"type": "image", "mime_type": "image/jpeg", "data": jpeg_base64},
            ],
            max_reply=MAX_REPLY_BYTES + len(jpeg_base64),
        )

    async def _choose[T: BaseModel](
        self,
        model: type[T],
        instruction: str,
        payload: str | list[dict[str, str]],
        *,
        max_reply: int = MAX_REPLY_BYTES,
    ) -> T:
        if not self._key:
            raise PlannerError
        if self.calls_used >= MAX_CALLS:
            raise GeminiBudgetError
        # No intervening await; even concurrently scheduled chooses share one ceiling.
        self.calls_used += 1
        image = model.__name__ in {"ImageFacts", "CaptionedImageFacts"}
        long_list = model.__name__ == "Understanding" or image
        # An image can contain an entire list. Keep the vision wait under the
        # 45s browser deadline, including the separately bounded 15s upload.
        # The first token for even a short route can take over ten seconds.
        deadline = 28 if image else 46 if long_list else 24 if model.__name__ == "Plan" else 12
        body = {
            "model": self.model_id,
            "input": payload,
            "system_instruction": instruction,
            "response_format": {
                "type": "text",
                "mime_type": "application/json",
                "schema": _wire_schema(model.model_json_schema()),
            },
            "generation_config": {
                "thinking_level": "low",
                "max_output_tokens": 4096 if long_list else 2048,
            },
            "store": False,
        }
        try:
            async with (
                asyncio.timeout(deadline),
                httpx.AsyncClient(
                    transport=self._transport,
                    timeout=httpx.Timeout(deadline - 2, connect=5),
                    trust_env=False,
                    follow_redirects=False,
                ) as client,
                client.stream(
                    "POST",
                    INTERACTIONS_URL,
                    json=body,
                    headers={
                        "x-goog-api-key": self._key,
                        "Api-Revision": "2026-05-20",
                    },
                ) as reply,
            ):
                if reply.status_code == 429:
                    raise GeminiQuotaError
                if reply.status_code != 200:
                    raise PlannerError
                content = bytearray()
                async for chunk in reply.aiter_bytes():
                    # A multimodal revision may echo the inline image as an input prefix;
                    # it is discarded by _output and can never supply the structured result.
                    if len(content) + len(chunk) > max_reply:
                        raise PlannerError
                    content.extend(chunk)
            result = _output(content)
            if len(result.encode()) > MAX_REPLY_BYTES:
                raise PlannerError
            return model.model_validate_json(result, strict=True)
        except (httpx.TimeoutException, TimeoutError):
            raise PlannerTimeout from None
        except (httpx.HTTPError, ValueError, ValidationError, RecursionError):
            # Do not expose prompts, API keys, provider diagnostics or rejected output.
            raise PlannerError from None


class PersonalGeminiPlanner(GeminiPlanner):
    """Personal ADK traffic is configured separately from legacy fictional examples."""

    model_id = PERSONAL_MODEL
