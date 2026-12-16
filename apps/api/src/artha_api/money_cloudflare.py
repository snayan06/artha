"""Stateless Workers AI adapter. Fixed destination and model; no gateway, logs or retries."""

import asyncio
import json
import re
from os import getenv
from typing import Any

import httpx
from pydantic import BaseModel

from .money_agent import PlannerError, PlannerQuotaError, PlannerTimeout

MODEL = "@cf/google/gemma-4-26b-a4b-it"
PROVIDER = "Cloudflare Workers AI"


def credentials() -> tuple[str, str] | None:
    account = getenv("ARTHA_CLOUDFLARE_ACCOUNT_ID", "").strip()
    token = getenv("ARTHA_CLOUDFLARE_API_TOKEN", "").strip()
    if re.fullmatch(r"[0-9a-f]{32}", account) and token and not any(c.isspace() for c in token):
        return account, token
    return None


class WorkersPlanner:
    model_id = MODEL

    def __init__(
        self, account: str, token: str, *, transport: httpx.AsyncBaseTransport | None = None
    ):
        if not re.fullmatch(r"[0-9a-f]{32}", account) or not token:
            raise PlannerError
        self._url = (
            f"https://api.cloudflare.com/client/v4/accounts/{account}/ai/v1/chat/completions"
        )
        self._token = token
        self._transport = transport
        self.calls_used = 0

    async def choose[T: BaseModel](
        self, model: type[T], instruction: str, data: dict[str, Any]
    ) -> T:
        note = json.dumps(data, ensure_ascii=False, separators=(",", ":"), allow_nan=False)
        if len(note.encode()) > 32768:
            raise PlannerError
        return await self._request(model, instruction, note)

    async def choose_jpeg[T: BaseModel](
        self, model: type[T], instruction: str, jpeg: str, caption: str = ""
    ) -> T:
        if not 0 < len(jpeg) <= 4 * ((2 * 1024 * 1024 + 2) // 3):
            raise PlannerError
        return await self._request(
            model,
            instruction,
            [
                {
                    "type": "text",
                    "text": json.dumps({"user_caption": caption}, ensure_ascii=False)
                    if caption
                    else "Classify the attached image using the schema.",
                },
                {"type": "image_url", "image_url": {"url": "data:image/jpeg;base64," + jpeg}},
            ],
        )

    async def _request[T: BaseModel](
        self, model: type[T], instruction: str, content: str | list[dict[str, Any]]
    ) -> T:
        if self.calls_used >= 3:
            raise PlannerError
        self.calls_used += 1
        schema = model.model_json_schema()
        body = {
            "model": MODEL,
            "stream": False,
            "temperature": 0,
            # These are short typed choices, not prose. Leave the turn budget for ledger reads.
            "max_completion_tokens": 2400
            if model.__name__
            in {"BatchProposal", "Understanding", "ImageFacts", "CaptionedImageFacts"}
            else 480,
            "chat_template_kwargs": {"enable_thinking": False},
            "messages": [
                {
                    "role": "system",
                    "content": instruction
                    + "\nReturn only JSON matching: "
                    + json.dumps(schema, separators=(",", ":")),
                },
                {"role": "user", "content": content},
            ],
            "response_format": {
                "type": "json_schema",
                "json_schema": {"name": model.__name__, "schema": schema},
            },
        }
        try:
            async with (
                # The stream also enforces a shared deadline across model calls and reads.
                asyncio.timeout(46 if model.__name__ == "Understanding" else 28),
                httpx.AsyncClient(
                    transport=self._transport,
                    follow_redirects=False,
                    trust_env=False,
                    timeout=httpx.Timeout(
                        45 if model.__name__ == "Understanding" else 27, connect=5
                    ),
                ) as client,
                client.stream(
                    "POST",
                    self._url,
                    json=body,
                    headers={
                        "Authorization": "Bearer " + self._token,
                        "Accept": "application/json",
                        "Accept-Encoding": "identity",
                    },
                ) as reply,
            ):
                if reply.status_code == 429:
                    raise PlannerQuotaError
                if reply.status_code != 200:
                    raise PlannerError
                raw = bytearray()
                async for chunk in reply.aiter_bytes():
                    if len(raw) + len(chunk) > 131072:
                        raise PlannerError
                    raw.extend(chunk)
            choices = json.loads(raw)["choices"]
            if not isinstance(choices, list) or len(choices) != 1:
                raise PlannerError
            choice = choices[0]
            msg = choice["message"]
            if (
                choice["finish_reason"] != "stop"
                or msg["role"] != "assistant"
                or msg.get("tool_calls")
                or msg.get("function_call")
                or msg.get("refusal")
                or not isinstance(msg["content"], str)
            ):
                raise PlannerError
            return model.model_validate_json(msg["content"], strict=True)
        except (httpx.TimeoutException, TimeoutError):
            raise PlannerTimeout from None
        except (
            httpx.HTTPError,
            KeyError,
            TypeError,
            AttributeError,
            ValueError,
            RecursionError,
        ):
            raise PlannerError from None
