"""Provider boundaries and the signed-in, keyless report path. All data fictional."""

import json

import httpx
import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from artha_api import money_agent_routes as routes
from artha_api.auth import AuthContext, get_auth_context
from artha_api.money_agent import Plan, PlannerError
from artha_api.money_gemini import GeminiQuotaError
from artha_api.money_policy import LocalPlanner, example_key, personal_planner, private_mode
from artha_api.production_routes import production_client

OWNER = "00000000-0000-4000-8000-000000000081"
OTHER = "00000000-0000-4000-8000-000000000082"
SCOPE = {"month": "2026-11", "account_id": OTHER, "category": "Food", "search": "private marker"}


class ScopedReads:
    def __init__(self):
        self.queries = []

    async def rpc(self, name, data):
        assert name == "money_chat_overview"
        assert data["p_account_id"] == OTHER and data["p_search"] == "private marker"
        assert data["p_category"] == "Food"
        self.queries.append(data)
        return {
            "month": data["p_month"][:7],
            "income_paise": 0,
            "spend_paise": 0,
            "source_count": 0,
            "income_count": 0,
            "expense_count": 0,
            "entries": [],
            "merchants": [],
            "categories": [],
            "has_more": False,
        }


@pytest.fixture
def app(monkeypatch):
    for k in (
        "ARTHA_MONEY_CHAT_GEMINI_TIER",
        "ARTHA_MONEY_CHAT_PRIVATE_OWNERS",
        "ARTHA_AI_DATA_POLICY",
        "ARTHA_MONEY_CHAT_PRIVATE_PROVIDER",
        "ARTHA_GEMINI_API_KEY",
    ):
        monkeypatch.delenv(k, raising=False)
    routes._samples.clear()
    routes._sample_backoff.clear()
    routes._sample_locks.clear()
    application = FastAPI()
    application.state.is_production = True
    application.include_router(routes.router)
    application.dependency_overrides[get_auth_context] = lambda: AuthContext(user_id=OWNER)
    return application


def test_keys_and_historical_approvals_do_not_enable_personal_data(app, monkeypatch):
    monkeypatch.setenv("ARTHA_GEMINI_API_KEY", "fictional-key")
    monkeypatch.setenv("ARTHA_MONEY_CHAT_PRIVATE_OWNERS", OWNER)
    monkeypatch.setenv("ARTHA_MONEY_CHAT_GEMINI_TIER", "free_verified")
    monkeypatch.setenv("ARTHA_MONEY_CHAT_PRIVATE_PROVIDER", "gemini")
    monkeypatch.setenv("ARTHA_AI_DATA_POLICY", "private_approved")
    assert example_key() and personal_planner(OWNER) is None
    monkeypatch.setenv("ARTHA_MONEY_CHAT_GEMINI_TIER", "paid_reviewed")
    assert private_mode(OWNER) == "gemini" and private_mode(OTHER) is None and not example_key()
    monkeypatch.setenv("ARTHA_MONEY_CHAT_PRIVATE_OWNERS", "*")
    assert private_mode(OWNER) is None
    monkeypatch.setenv("ARTHA_MONEY_CHAT_PRIVATE_PROVIDER", "ollama_local")
    monkeypatch.setenv("ARTHA_MONEY_CHAT_PRIVATE_OWNERS", OWNER)
    monkeypatch.delenv("VERCEL", raising=False)
    assert isinstance(personal_planner(OWNER), LocalPlanner)
    monkeypatch.setenv("VERCEL", "1")
    assert personal_planner(OWNER) is None


@pytest.mark.parametrize("choice", ["spending", "income", "merchants", "compare", "refunds"])
async def test_private_buttons_keep_scope_and_never_use_a_model(app, choice, monkeypatch):
    def never(*args):
        pytest.fail("private report tried to obtain a provider")

    monkeypatch.setattr(routes, "personal_planner", never)
    monkeypatch.setattr(routes, "GeminiPlanner", never)
    reads = ScopedReads()
    app.dependency_overrides[production_client] = lambda: reads
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        r = await c.post(
            "/api/v1/money-chat/assistant/report", json={"question": choice, "scope": SCOPE}
        )
    assert r.status_code == 200 and r.json()["kind"] == "answer"
    assert r.json()["rows"] == [] and len(reads.queries) == (2 if choice == "compare" else 1)


async def test_example_forbids_submitted_text_and_ledger_fields(app, monkeypatch):
    monkeypatch.setenv("ARTHA_MONEY_CHAT_GEMINI_TIER", "free_verified")
    monkeypatch.setenv("ARTHA_GEMINI_API_KEY", "fictional-key")

    def no_db():
        pytest.fail("sample demo requested a database")

    app.dependency_overrides[production_client] = no_db
    calls = []

    async def sample(name, planner):
        calls.append(name)
        return {"kind": "clarify", "title": "Which entry?", "text": "Sample", "rows": []}

    monkeypatch.setattr(routes, "example_result", sample)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        url = "/api/v1/money-chat/assistant/example"
        for data in (
            {"example": "unknown"},
            {"example": "clarify", "message": "personal"},
            {"example": "clarify", "scope": SCOPE},
            {"example": "clarify", "owner": OWNER},
        ):
            assert (await c.post(url, json=data)).status_code == 422
        for _ in range(2):
            r = await c.post(url, json={"example": "clarify"})
            assert r.status_code == 200 and r.json()["sample"] is True
        assert calls == ["clarify"]
        app.dependency_overrides.pop(get_auth_context)
        assert (await c.post(url, json={"example": "clarify"})).status_code == 401


async def test_quota_never_fakes_answer_or_falls_back(app, monkeypatch):
    monkeypatch.setenv("ARTHA_MONEY_CHAT_GEMINI_TIER", "free_verified")
    monkeypatch.setenv("ARTHA_GEMINI_API_KEY", "fictional-key")
    calls = []

    async def fail(*args):
        calls.append(True)
        raise GeminiQuotaError

    monkeypatch.setattr(routes, "example_result", fail)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
        for _ in range(2):
            assert (
                await c.post("/api/v1/money-chat/assistant/example", json={"example": "transfer"})
            ).status_code == 429
    assert len(calls) == 1


async def test_local_planner_fixed_loopback_no_redirect_or_fourth_request():
    calls = []

    def handle(req):
        assert (
            str(req.url) == "http://127.0.0.1:11434/api/chat" and "authorization" not in req.headers
        )
        assert json.loads(req.content)["model"] == "qwen3:4b-instruct"
        calls.append(True)
        return httpx.Response(
            200, json={"done": True, "message": {"content": '{"action":"spending"}'}}
        )

    planner = LocalPlanner(httpx.MockTransport(handle))
    for _ in range(3):
        assert (await planner.choose(Plan, "plan", {"month": "2026-11"})).action == "spending"
    with pytest.raises(PlannerError):
        await planner.choose(Plan, "plan", {})
    assert len(calls) == 3
    planner = LocalPlanner(
        httpx.MockTransport(
            lambda req: httpx.Response(
                307, headers={"Location": "https://example.invalid/never-followed"}
            )
        )
    )
    with pytest.raises(PlannerError):
        await planner.choose(Plan, "plan", {})
