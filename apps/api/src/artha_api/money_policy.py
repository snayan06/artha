"""Money Chat provider commissioning. No historical flag or client claim grants access."""

from __future__ import annotations

import json
from os import getenv
from typing import Any
from uuid import UUID

import httpx
from pydantic import BaseModel, ValidationError

from .money_agent import Planner, PlannerError
from .money_cloudflare import WorkersPlanner, credentials
from .money_gemini import PersonalGeminiPlanner, gemini_api_key

LOCAL_MODEL = "qwen3:4b-instruct"


def assistant_default_on(owner: str, mode: str | None) -> bool:
    """A separate, explicit owner approval, never inherited by another provider."""
    if mode != "cloudflare":
        return False
    approved = getenv("ARTHA_MONEY_CHAT_CLOUDFLARE_DEFAULT_ON_OWNERS", "").split(",")
    return bool(owner) and owner.lower() in {v.strip().lower() for v in approved if v.strip()}


def example_key() -> str | None:
    # The operator must verify the project's free/billing-disabled status in AI Studio.
    if getenv("ARTHA_MONEY_CHAT_GEMINI_TIER") != "free_verified":
        return None
    return gemini_api_key()


def private_mode(owner: str) -> str | None:
    try:
        uid = str(UUID(owner))
    except ValueError:
        return None
    allowed = {v.strip().lower() for v in getenv("ARTHA_MONEY_CHAT_PRIVATE_OWNERS", "").split(",")}
    if uid not in allowed:
        return None
    mode = getenv("ARTHA_MONEY_CHAT_PRIVATE_PROVIDER", "")
    if mode == "cloudflare":
        # Separate from legacy Gemini policy. Never opt another surface into data sharing.
        return (
            mode if getenv("ARTHA_CLOUDFLARE_TIER") == "free_verified" and credentials() else None
        )
    if mode == "ollama_local":
        # A serverless host's localhost is not the owner's Mac.
        return mode if not getenv("VERCEL") else None
    if (
        mode == "gemini"
        and getenv("ARTHA_MONEY_CHAT_GEMINI_TIER") == "paid_reviewed"
        and getenv("ARTHA_AI_DATA_POLICY") == "private_approved"
        and gemini_api_key()
    ):
        return mode
    return None


class LocalPlanner:
    """Explicit self-host mode, never a failover. Only a fixed loopback, local model."""

    def __init__(self, transport: httpx.AsyncBaseTransport | None = None):
        self.calls = 0
        self.transport = transport

    async def choose[T: BaseModel](
        self, model: type[T], instruction: str, data: dict[str, Any]
    ) -> T:
        if self.calls >= 3:
            raise PlannerError
        self.calls += 1
        try:
            async with (
                httpx.AsyncClient(
                    transport=self.transport,
                    trust_env=False,
                    follow_redirects=False,
                    timeout=15,
                ) as client,
                client.stream(
                    "POST",
                    "http://127.0.0.1:11434/api/chat",
                    json={
                        "model": LOCAL_MODEL,
                        "stream": False,
                        "think": False,
                        "format": model.model_json_schema(),
                        "options": {"temperature": 0, "num_predict": 750},
                        "messages": [
                            {"role": "system", "content": instruction},
                            {"role": "user", "content": json.dumps(data, ensure_ascii=False)},
                        ],
                    },
                ) as res,
            ):
                res.raise_for_status()
                body = bytearray()
                async for chunk in res.aiter_bytes():
                    body.extend(chunk)
                    if len(body) > 131072:
                        raise PlannerError
            reply = json.loads(body)
            if reply.get("done") is not True or reply.get("done_reason") == "length":
                raise PlannerError
            return model.model_validate_json(reply["message"]["content"])
        except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError, ValidationError):
            raise PlannerError from None


def personal_planner(owner: str) -> Planner | None:
    mode = private_mode(owner)
    if mode == "cloudflare" and (config := credentials()):
        return WorkersPlanner(*config)
    if mode == "ollama_local":
        return LocalPlanner()
    key = gemini_api_key() if mode == "gemini" else None
    return PersonalGeminiPlanner(key) if key else None
