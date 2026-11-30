import asyncio
import json
from datetime import date
from typing import Any

import httpx
import pytest

from artha_api.money_agent import Draft, Plan, PlannerError
from artha_api.money_gemini import (
    GEMINI_MODEL,
    INTERACTIONS_URL,
    GeminiBudgetError,
    GeminiPlanner,
    GeminiQuotaError,
    gemini_api_key,
)


def completed(text: str) -> dict[str, Any]:
    return {
        "status": "completed",
        "steps": [
            {"type": "thought", "irrelevant": "never render or reuse"},
            {"type": "model_output", "content": [{"type": "text", "text": text}]},
        ],
    }


def test_key_is_explicit_server_config(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("GEMINI_API_KEY", "another-project")
    monkeypatch.setenv("ARTHA_GEMINI_API_KEY", " ")
    assert gemini_api_key() is None
    monkeypatch.setenv("ARTHA_GEMINI_API_KEY", " fixture-key ")
    assert gemini_api_key() == "fixture-key"


@pytest.mark.asyncio
async def test_no_storage_tools_history_credentials_or_retries_in_payload() -> None:
    def respond(req: httpx.Request) -> httpx.Response:
        assert str(req.url) == INTERACTIONS_URL and req.method == "POST"
        assert req.headers["x-goog-api-key"] == "fixture-only"
        assert req.headers["api-revision"] == "2026-05-20"
        wire = json.loads(req.content)
        assert set(wire) == {
            "model",
            "input",
            "system_instruction",
            "generation_config",
            "response_format",
            "store",
        }
        assert wire["model"] == GEMINI_MODEL and wire["store"] is False
        assert wire["response_format"]["mime_type"] == "application/json"
        assert json.loads(wire["input"]) == {"message": "sample"}
        assert "fixture-only" not in req.content.decode()
        return httpx.Response(200, json=completed('{"action":"spending"}'))

    planner = GeminiPlanner("fixture-only", transport=httpx.MockTransport(respond))
    assert (await planner.choose(Plan, "Read-only", {"message": "sample"})).action == "spending"
    assert planner.calls_used == 1


@pytest.mark.asyncio
async def test_quota_including_simultaneous_calls_has_one_shared_ceiling() -> None:
    sent = 0

    async def quota(_: httpx.Request) -> httpx.Response:
        nonlocal sent
        sent += 1
        await asyncio.sleep(0)
        return httpx.Response(429, text="must-not-be-disclosed")

    planner = GeminiPlanner("fictional", transport=httpx.MockTransport(quota))
    outcomes = await asyncio.gather(
        *(planner.choose(Plan, "Plan", {}) for _ in range(5)),
        return_exceptions=True,
    )
    assert sent == planner.calls_used == 3
    assert sum(isinstance(e, GeminiQuotaError) for e in outcomes) == 3
    assert sum(isinstance(e, GeminiBudgetError) for e in outcomes) == 2
    assert not any("must-not-be-disclosed" in str(e) for e in outcomes)


@pytest.mark.parametrize(
    "payload",
    [
        completed('{"action":"bank_transfer"}'),
        completed('{"action":"income","extra":true}'),
        completed("not json"),
        {"status": "failed", "steps": completed("{}")["steps"]},
        {"status": "completed", "steps": [{"type": "thought", "content": "do not render"}]},
        {"status": "completed", "steps": [{"type": "function_call"}, *completed("{}")["steps"]]},
        {"status": "completed", "steps": []},
        {"status": "requires_action"},
        completed("x" * 135_000),
    ],
    ids=[
        "invalid-action",
        "extra-key",
        "not-json",
        "failed",
        "thought-only",
        "unrequested-tool",
        "no-steps",
        "incomplete",
        "oversize",
    ],
)
@pytest.mark.asyncio
async def test_invalid_results_fail_closed_without_data_leaks(payload: dict[str, Any]) -> None:
    planner = GeminiPlanner(
        "fake",
        transport=httpx.MockTransport(
            lambda _: httpx.Response(200, json=payload),
        ),
    )
    with pytest.raises(PlannerError) as err:
        await planner.choose(Plan, "Plan", {"message": "never-in-error"})
    assert str(err.value) == ""


@pytest.mark.parametrize("status", [301, 400, 401, 500])
@pytest.mark.asyncio
async def test_http_failures_do_not_follow_redirects_or_retry(status: int) -> None:
    calls = []

    def respond(req: httpx.Request) -> httpx.Response:
        calls.append(req.url.host)
        return httpx.Response(status, headers={"location": "https://redirect.invalid/"})

    planner = GeminiPlanner("fixture", transport=httpx.MockTransport(respond))
    with pytest.raises(PlannerError):
        await planner.choose(Plan, "Plan", {"message": "fixture"})
    assert calls == ["generativelanguage.googleapis.com"]


@pytest.mark.asyncio
async def test_ignores_echoed_user_input_and_thoughts() -> None:
    reply = completed('{"action":"spending"}')
    reply["steps"].insert(
        0,
        {
            "type": "user_input",
            "content": [{"type": "text", "text": '{"action":"prepare"}'}],
        },
    )
    planner = GeminiPlanner(
        "fake",
        transport=httpx.MockTransport(
            lambda _: httpx.Response(200, json=reply),
        ),
    )
    assert (await planner.choose(Plan, "Plan", {})).action == "spending"


@pytest.mark.parametrize(
    "steps",
    [
        [{"type": "user_input", "content": [{"type": "text", "text": '{"action":"income"}'}]}],
        [*completed("{}")["steps"], {"type": "user_input"}, *completed("{}")["steps"]],
        [{"type": "user_input"}, {"type": "function_call"}, *completed("{}")["steps"]],
        [{"type": "user_input"}, {"type": "unknown"}, *completed("{}")["steps"]],
    ],
)
@pytest.mark.asyncio
async def test_rejects_misplaced_input_or_unrequested_step(steps: list[dict[str, Any]]) -> None:
    response = {"status": "completed", "steps": steps}
    planner = GeminiPlanner(
        "fake",
        transport=httpx.MockTransport(
            lambda _: httpx.Response(200, json=response),
        ),
    )
    with pytest.raises(PlannerError):
        await planner.choose(Plan, "Plan", {})


@pytest.mark.asyncio
async def test_strict_integer_money_and_dates_on_json_wire() -> None:
    data = {
        "kind": "expense",
        "description": "Fictional tea",
        "amount_paise": 4900,
        "occurred_on": "2026-11-30",
    }
    planner = GeminiPlanner(
        "fake",
        transport=httpx.MockTransport(
            lambda _: httpx.Response(200, json=completed(json.dumps(data))),
        ),
    )
    draft = await planner.choose(Draft, "draft", {})
    assert draft.amount_paise == 4900 and draft.occurred_on == date(2026, 11, 30)
    data["amount_paise"] = "49.0"
    with pytest.raises(PlannerError):
        await planner.choose(Draft, "draft", {})
    data.update(amount_paise=4900, occurred_on="2026-11-31")
    with pytest.raises(PlannerError):
        await planner.choose(Draft, "draft", {})
