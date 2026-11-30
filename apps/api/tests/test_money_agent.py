from __future__ import annotations

import json
from datetime import date
from uuid import UUID

import httpx
import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from pydantic import ValidationError

from artha_api.auth import AuthContext, get_auth_context
from artha_api.intent_routes import get_intent_assistant
from artha_api.intent_routes import router as intent_router
from artha_api.money_agent import (
    AgentRequest,
    CloudflarePlanner,
    Draft,
    Drill,
    Plan,
    PlannerError,
    Scope,
    checked_draft,
    resolve_scope,
)
from artha_api.money_agent_routes import router, run_turn
from artha_api.production_routes import production_client

USER = UUID("be332192-8f7a-4aaa-8aaa-1afb989dec2a")
TURN = UUID("704e248b-996d-4442-8bb5-78567302ceb2")
ID = UUID("a61b1dc2-3d4e-437c-91cf-ecfb2beeb471")
AUTH = AuthContext(user_id=str(USER))
SCOPE = Scope(month="2026-11", account_id=ID, search="delivery")


class Script:
    def __init__(self, *plans):
        self.plans = list(plans)
        self.calls = []

    async def choose(self, model, instruction, data):
        self.calls.append((model, data))
        answer = self.plans.pop(0)
        assert isinstance(answer, model)
        return answer


class Reads:
    def __init__(self):
        self.calls = []

    async def rpc(self, name, p):
        assert name == "money_chat_overview"
        self.calls.append(p)
        current = p["p_month"] == "2026-11-01"
        paise = 55555 if current else 12345
        return {
            "month": p["p_month"][:7],
            "source_count": 2,
            "expense_count": 2,
            "income_count": 0,
            "has_more": False,
            "spend_paise": paise,
            "income_paise": 0,
            "merchants": [{"label": "Shop", "amount_paise": paise, "source_count": 2}],
            "categories": [{"label": "Food", "amount_paise": paise, "source_count": 2}],
            "entries": [
                {
                    "id": str(ID),
                    "label": "Shop",
                    "kind": "expense",
                    "category": "Food",
                    "amount_paise": paise // 2,
                    "occurred_on": p["p_month"],
                }
            ],
        }


def req(message="Why did my spending rise?", **kw):
    return AgentRequest(turn_id=TURN, message=message, scope=SCOPE, **kw)


async def test_definition_does_not_open_household_and_clarification_calculates_nothing():
    for plan in (Plan(action="explain", topic="credit"), Plan(action="clarify")):
        reads = Reads()
        turns = [r async for r in run_turn(req("What is credit?"), Script(plan), reads, AUTH)]
        assert turns[-1][0] == "result"
        assert turns[-1][1]["rows"] == [] and not reads.calls


async def test_comparison_drilldown_uses_observation_and_preserves_scope():
    reads = Reads()
    planner = Script(Plan(action="compare"), Drill(action="drill_largest_increase"))
    events = [ev async for ev in run_turn(req(), planner, reads, AUTH)]
    assert [p["p_month"] for p in reads.calls] == ["2026-11-01", "2026-10-01", "2026-11-01"]
    assert all(p["p_account_id"] == str(ID) and p["p_search"] == "delivery" for p in reads.calls)
    assert reads.calls[-1]["p_category"] == "Food"
    assert "₹432.10" in events[-1][1]["text"]
    assert "Shop" in events[-1][1]["text"] and events[-1][1]["source_count"] == 4
    # No raw entries, totals, merchant name, IDs or search term are forwarded to a model.
    assert all(x not in str(planner.calls) for x in (str(ID), "Shop", "55555", "delivery"))


async def test_model_cannot_widen_scopes_or_choose_an_unknown_action():
    with pytest.raises(ValidationError):
        Plan.model_validate({"action": "delete", "owner_id": str(USER)})
    assert (
        resolve_scope(
            Scope(month="2026-11", category="Food"),
            Plan(action="spending", category="Rent"),
            "Switch to Rent",
            date(2026, 11, 30),
        )
        is None
    )
    assert (
        resolve_scope(SCOPE, Plan(action="income", month="2026-10"), "income", date(2026, 11, 30))
        is None
    )
    assert (
        resolve_scope(
            SCOPE, Plan(action="income", month="2026-10"), "What about October?", date(2026, 11, 30)
        ).account_id
        == ID
    )
    for question in (
        "How much last week?",
        "How about Oct?",
        "What's my income in 2025?",
        "What did I spend on 2026-11-01?",
        "What about last month?",
    ):
        assert resolve_scope(SCOPE, Plan(action="spending"), question, date(2026, 11, 30)) is None
    assert (
        resolve_scope(
            SCOPE, Plan(action="compare"), "Compare this month with last month", date(2026, 11, 30)
        )
        == SCOPE
    )
    assert (
        resolve_scope(SCOPE, Plan(action="income"), "May I see my income?", date(2026, 11, 30))
        == SCOPE
    )


def test_draft_validation_does_not_guess_amount_account_or_day():
    today = date(2026, 11, 30)
    fields = dict(
        description="Groceries",
        kind="expense",
        amount_paise=2500000,
        occurred_on=today,
        account_id=ID,
        category="Groceries",
        tags=["Food", "FOOD"],
    )
    checked = checked_draft(
        Draft(**fields), "25k groceries", {ID: "Bank"}, {"Groceries": "expense"}, today
    )
    assert checked and checked.account_id is None and checked.tags == ["food"]
    for note in (
        "25 groceries",
        "25k groceries 120 petrol",
        "25k groceries yesterday",
        "25k shared groceries",
        "will spend 25k on groceries",
        "25k card bill",
    ):
        assert (
            checked_draft(Draft(**fields), note, {ID: "Bank"}, {"Groceries": "expense"}, today)
            is None
        )


@pytest.mark.parametrize(
    "reply", ["valid", "unavailable", "extra arguments", "multiple calls", "text"]
)
async def test_provider_adapter_is_stateless_bounded_and_rejects_untyped_answers(reply):
    def transport(request):
        assert request.url.host == "api.cloudflare.com"
        body = json.loads(request.content)
        assert not body["store"] and body["model"].startswith("@cf/google/gemma-")
        assert len(body["tools"]) == 1 and "owner_id" not in str(body["tools"])
        assert body["max_tokens"] <= 1000
        if reply == "unavailable":
            return httpx.Response(429)
        args = {
            "action": "spending",
            **({"sql": "not permitted"} if reply == "extra arguments" else {}),
        }
        call = {"function": {"name": "plan", "arguments": json.dumps(args)}}
        calls = [call, call] if reply == "multiple calls" else [call]
        return httpx.Response(
            200,
            json={
                "choices": [
                    {"message": {"content": "oops"} if reply == "text" else {"tool_calls": calls}}
                ]
            },
        )

    async with AsyncClient(transport=httpx.MockTransport(transport)) as client:
        result = CloudflarePlanner("a" * 32, "fictional", client).choose(
            Plan, "instruction", {"message": "fictional"}
        )
        if reply == "valid":
            assert (await result).action == "spending"
        else:
            with pytest.raises(PlannerError):
                await result


async def test_private_consent_gates_legacy_and_new_clients(monkeypatch):
    app = FastAPI()
    app.state.is_production = True
    app.include_router(router)
    app.include_router(intent_router)
    app.dependency_overrides[get_auth_context] = lambda: AUTH
    app.dependency_overrides[production_client] = Reads

    class Never:
        async def route_intent(self, *args):
            pytest.fail("must not send private text to legacy Gemini")

    app.dependency_overrides[get_intent_assistant] = Never
    monkeypatch.setenv("ARTHA_AI_DATA_POLICY", "private_approved")
    monkeypatch.delenv("ARTHA_DEMO_ACCOUNT_USER_ID", raising=False)
    monkeypatch.delenv("ARTHA_MONEY_CHAT_AI_ENABLED", raising=False)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as endpoint:
        assert (
            await endpoint.post("/api/v1/intents/route", json={"message": "my salary"})
        ).status_code == 403
        url = "/api/v1/money-chat/agent/stream"
        data = req().model_dump(mode="json")
        assert (await endpoint.post(url, json=data)).status_code == 403
        assert (
            await endpoint.post(url, json={**data, "allow_private_model": 1})
        ).status_code == 422
        assert (
            await endpoint.post(url, json={**data, "allow_private_model": True})
        ).status_code == 503
        assert (await endpoint.get("/api/v1/money-chat/agent/status")).json()["configured"] is False
        response = await endpoint.post(
            "/api/v1/money-chat/overview", json={"month": "2026-11", "search": "delivery"}
        )
        assert response.status_code == 200 and response.json()["spend_paise"] == 55555


async def test_stream_yields_ordered_facts_and_sanitized_errors(monkeypatch):
    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_auth_context] = lambda: AUTH
    app.dependency_overrides[production_client] = Reads
    monkeypatch.setattr(CloudflarePlanner, "settings", staticmethod(lambda: ("a" * 32, "fixture")))

    async def choose(self, model, instruction, data):
        return Plan(action="spending")

    monkeypatch.setattr(CloudflarePlanner, "choose", choose)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as endpoint:
        payload = req(allow_private_model=True).model_dump(mode="json")
        url = "/api/v1/money-chat/agent/stream"
        response = await endpoint.post(url, json=payload)
        assert (
            response.status_code == 200 and "text/event-stream" in response.headers["content-type"]
        )
        frames = response.text.strip().split("\n\n")
        assert [int(f.splitlines()[0][4:]) for f in frames] == list(range(1, len(frames) + 1))
        assert frames[0].splitlines()[1] == "event: accepted" and "event: result" in frames[-1]
        body = json.loads(frames[-1].splitlines()[2][6:])
        assert body["amount_paise"] == 55555 and body["rows"][0]["id"] == str(ID)

        async def fail(self, model, instruction, data):
            raise PlannerError("PRIVATE DEBUG TEXT SHOULD NEVER BE SHOWN")

        monkeypatch.setattr(CloudflarePlanner, "choose", fail)
        failure = await endpoint.post(url, json=payload)
        assert "event: error" in failure.text and "PRIVATE DEBUG" not in failure.text
