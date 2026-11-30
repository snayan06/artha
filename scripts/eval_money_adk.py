"""Optional ADK single-agent harness. Public, fixed scenarios only; offline by default.

Run from the repo root:
uv run --no-project --isolated --with google-adk==2.15.1 --with-editable ./apps/api \
    --python 3.13 python scripts/eval_money_adk.py
"""

from __future__ import annotations

import argparse
import asyncio
import json
import os
from collections.abc import AsyncGenerator
from uuid import uuid4

# Must precede any OpenTelemetry/ADK imports; do not register external exporters.
os.environ["OTEL_SDK_DISABLED"] = "true"
os.environ["OTEL_TRACES_EXPORTER"] = "none"
os.environ["OTEL_METRICS_EXPORTER"] = "none"
os.environ["OTEL_LOGS_EXPORTER"] = "none"

import httpx
from artha_api.money_agent import ROOT_PROMPT, Plan, PlannerError
from artha_api.money_examples import EXAMPLES, SAMPLE_DAY, SAMPLE_MONTH
from artha_api.money_gemini import (
    GEMINI_MODEL,
    GeminiPlanner,
    gemini_api_key,
)
from google.adk.agents import LlmAgent
from google.adk.agents.run_config import RunConfig
from google.adk.models.base_llm import BaseLlm
from google.adk.models.llm_request import LlmRequest
from google.adk.models.llm_response import LlmResponse
from google.adk.runners import InMemoryRunner
from google.genai import types
from pydantic import PrivateAttr

CASES: dict[str, tuple[str, str]] = dict(EXAMPLES)


class ArthaModel(BaseLlm):
    """ADK calls a fixed fixture bridge, not its stateful native Gemini adapter."""

    _planner: GeminiPlanner = PrivateAttr()
    _case: str = PrivateAttr()

    async def generate_content_async(
        self,
        llm_request: LlmRequest,
        stream: bool = False,
    ) -> AsyncGenerator[LlmResponse]:
        # No arbitrary CLI, session, ADK state or ledger content can cross the boundary.
        prompt = CASES[self._case][0]
        incoming = llm_request.contents[-1]
        if not incoming.parts or len(incoming.parts) != 1 or incoming.parts[0].text != prompt:
            raise ValueError("Only the built-in fictional scenarios may be evaluated.")
        plan = await self._planner.choose(
            Plan,
            ROOT_PROMPT,
            {
                "message": prompt,
                "today": SAMPLE_DAY.isoformat(),
                "selected_month": SAMPLE_MONTH,
                "has_category_filter": False,
                "has_account_filter": False,
                "has_search_filter": False,
            },
        )
        yield LlmResponse(
            content=types.Content(
                role="model",
                parts=[types.Part(text=plan.model_dump_json(exclude_none=True))],
            )
        )


async def run_case(case: str, *, live: bool) -> bool:
    prompt, expected = CASES[case]
    if live:
        key = gemini_api_key()
        if not key:
            raise ValueError("Live mode needs the server-side Artha Gemini key.")
        planner = GeminiPlanner(key)
    else:
        # Offline tests exercise the actual ADK event loop, budget and wire-schema parser,
        # not Gemini accuracy. Unlike a fake model passed to ADK they cover our real adapter.
        fixture = {
            "status": "completed",
            "steps": [
                {
                    "type": "model_output",
                    "content": [
                        {"type": "text", "text": json.dumps({"action": expected})},
                    ],
                }
            ],
        }
        planner = GeminiPlanner(
            "test-only",
            transport=httpx.MockTransport(
                lambda _: httpx.Response(200, json=fixture),
            ),
        )
    bridge = ArthaModel(model=GEMINI_MODEL)
    bridge._planner, bridge._case = planner, case
    agent = LlmAgent(name="artha_planner", model=bridge, instruction=ROOT_PROMPT, tools=[])
    runner = InMemoryRunner(agent=agent, app_name="artha_money_eval", plugins=[])
    user, session = "fictional-owner", str(uuid4())
    observed = None
    try:
        await runner.session_service.create_session(
            app_name="artha_money_eval",
            user_id=user,
            session_id=session,
        )
        async for event in runner.run_async(
            user_id=user,
            session_id=session,
            new_message=types.Content(role="user", parts=[types.Part(text=prompt)]),
            run_config=RunConfig(max_llm_calls=1, save_input_blobs_as_artifacts=False),
        ):
            if event.is_final_response() and event.content and event.content.parts:
                observed = Plan.model_validate_json(event.content.parts[0].text or "{}").action
    finally:
        await runner.close()
    return observed == expected and planner.calls_used == 1


if __name__ == "__main__":
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--scenario", choices=(*CASES, "all"), default="all")
    cli.add_argument("--live", action="store_true", help="send only the fixed synthetic examples")
    args = cli.parse_args()
    if args.live and os.environ.get("ARTHA_MONEY_CHAT_GEMINI_TIER") != "free_verified":
        cli.error("Verify that the selected Google project is free, then set ARTHA_MONEY_CHAT_GEMINI_TIER=free_verified.")
    try:
        selected = list(CASES) if args.scenario == "all" else [args.scenario]
        results = [asyncio.run(run_case(n, live=args.live)) for n in selected]
    except (PlannerError, ValueError):
        raise SystemExit(
            "Provider, budget or schema unavailable; no financial data was used."
        ) from None
    print(f"ADK {'live' if args.live else 'offline fixture'}: {sum(results)}/{len(results)} passed")
    raise SystemExit(0 if all(results) else 1)
