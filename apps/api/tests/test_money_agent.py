from __future__ import annotations

import json
from datetime import date
from uuid import UUID

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from pydantic import ValidationError

from artha_api.auth import AuthContext, get_auth_context
from artha_api.intent_routes import get_intent_assistant
from artha_api.intent_routes import router as intent_router
from artha_api.money_agent import (
    AgentRequest,
    Draft,
    Drill,
    Plan,
    PlannerError,
    Scope,
    checked_draft,
    resolve_scope,
)
from artha_api.money_agent_routes import router, run_turn, run_with_tools
from artha_api.money_gemini import GeminiPlanner
from artha_api.production_routes import production_client
from artha_api.schemas import CaptureContextResponse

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


@pytest.mark.parametrize(("text", "action", "title"), [
    ("My 200 payment failed", "payment_failed", "Payment failed"),
    ("Bank says the 200 is pending", "payment_pending", "Payment not confirmed"),
    ("Artha timed out saving my lunch", "save_uncertain", "Check whether the entry was saved"),
])
async def test_adk_handles_unsuccessful_turn_without_drafting(text, action, title):
    from artha_api.money_adk import orchestrate

    reads = Reads()
    model = Script(Plan(action=action))
    events = [ev async for ev in orchestrate(lambda: run_turn(req(text), model, reads, AUTH))]
    assert events[-1][0] == "result" and events[-1][1]["title"] == title
    assert events[-1][1]["kind"] == "answer" and not reads.calls
    assert len(model.calls) == 1 and model.calls[0][1]["message"] == text


async def test_definition_does_not_open_household_and_clarification_calculates_nothing():
    for plan in (Plan(action="explain", topic="credit"), Plan(action="clarify")):
        reads = Reads()
        turns = [r async for r in run_turn(req("What is credit?"), Script(plan), reads, AUTH)]
        assert turns[-1][0] == "result"
        assert turns[-1][1]["rows"] == [] and not reads.calls


async def test_monthly_tool_uses_verified_report_without_widening_filters():
    from artha_api.monthly_review import MonthlyReview

    months = []

    async def report(month):
        months.append(month)
        return MonthlyReview(month=month, purchase_count=0, spend_paise=0, income_paise=0,
                             refund_paise=0, card_repaid_paise=0, categories=[], other_activity=[])

    async def unused(*args):
        pytest.fail("Unexpected tool")

    for scope, expected in [(SCOPE, "clarify"), (Scope(month="2026-11"), "answer")]:
        request = req("Show my monthly review").model_copy(update={"scope": scope})
        events = [ev async for ev in run_with_tools(
            request, Script(Plan(action="monthly_review")), today=date(2026, 12, 1),
            load_context=unused, load_overview=unused, read_month=report)]
        assert events[-1][1]["kind"] == expected
    assert months == ["2026-11"] and "not extra spending" in events[-1][1]["text"]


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
    assert checked and checked.account_id is None and checked.tags == []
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


CARD = UUID("84ec66bd-7407-4db9-8897-6dcc8433087f")
SECOND_CARD = UUID("ca6a5944-91be-40fb-81c6-9643e244bcc4")
CASH = UUID("bcea3095-7408-49a5-9cad-cc8493e0932d")


@pytest.mark.parametrize(
    "message,proposed,expected",
    [
        ("850 guesthouse paid via Cedar credit card", ID, None),
        ("850 guesthouse paid via Cedar credit card", CARD, None),
        ("850 guesthouse on an unknown Nimbus credit-card", CARD, None),
        ("850 guesthouse paid by credit card", CARD, None),
        ("850 from Cedar OR Cedar Platinum credit card", CARD, None),
        ("850 at Cedar Platinum paid by credit card", CARD, None),
        ("850 guesthouse paid via CEDAR PLATINUM credit-card", CARD, CARD),
        ("850 guesthouse on credit card from Cedar Platinum", CARD, CARD),
        ("850 for credit card holder paid from Cedar bank", ID, ID),
        ("850 cash for replacement credit card", CASH, CASH),
        ("850 credit card sleeve paid in cash", CASH, CASH),
        ("850 Cedar bank transfer for a credit card holder", ID, ID),
        ("850 card sleeve paid via Cedar Platinum credit card", CARD, CARD),
    ],
)
async def test_credit_card_purchases_use_owner_account_type_and_explicit_name(
    message, proposed, expected
):
    today = date(2026, 11, 30)

    async def context():
        return CaptureContextResponse.model_validate(
            {
                "accounts": [
                    {"id": str(ID), "name": "Cedar", "kind": "bank"},
                    {"id": str(CASH), "name": "Cash", "kind": "cash"},
                    {"id": str(CARD), "name": "Cedar Platinum", "kind": "credit_card"},
                ],
                "categories": [{"id": "travel", "name": "Travel", "kind": "expense"}],
            }
        )

    async def no_ledger(*_args):
        pytest.fail("Preparing a purchase must not access the ledger")

    planner = Script(
        Plan(action="prepare"),
        Draft(
            kind="expense",
            description="Guesthouse",
            amount_paise=85000,
            occurred_on=today,
            account_id=proposed,
            category="Travel",
        ),
    )
    events = [
        event
        async for event in run_with_tools(
            req(message),
            planner,
            today=today,
            load_context=context,
            load_overview=no_ledger,
        )
    ]
    result = events[-1][1]
    assert result["kind"] == "draft"
    assert result["draft"]["account_id"] == (str(expected) if expected else None)
    assert result["draft"]["amount_paise"] == 85000 and result["draft"]["category"] == "Travel"


@pytest.mark.parametrize(
    "message,accounts",
    [
        ("850 guesthouse on my credit card", {CARD: "My Credit Card"}),
        ("850 guesthouse via Cedar credit card", {CARD: "Cedar", SECOND_CARD: "Cedar"}),
        ("850 guesthouse via Mint credit card", {CARD: "Mint", SECOND_CARD: "Mint credit card"}),
    ],
)
def test_generic_or_duplicate_card_nickname_never_supplies_an_account(message, accounts):
    today = date(2026, 11, 30)
    candidate = Draft(
        kind="expense", description="Room", amount_paise=85000, occurred_on=today, account_id=CARD
    )
    draft = checked_draft(
        candidate, message, accounts, {}, today, credit_card_ids=frozenset(accounts)
    )
    assert draft and draft.account_id is None


@pytest.mark.parametrize(
    "message",
    [
        "paid Cedar credit card bill 850 from Birch",
        "paid off my Cedar credit card 850 from Birch",
        "card bill 850 from Birch to Cedar",
    ],
)
def test_card_repayment_keeps_bank_to_card_direction_and_is_never_an_expense(message):
    today = date(2026, 11, 30)
    accounts = {ID: "Birch", CARD: "Cedar"}
    fields = dict(
        description="Card repayment",
        amount_paise=85000,
        occurred_on=today,
        account_id=ID,
        to_account_id=CARD,
    )
    cards = frozenset([CARD])
    draft = checked_draft(
        Draft(kind="transfer", **fields), message, accounts, {}, today, credit_card_ids=cards
    )
    assert draft and draft.account_id == ID and draft.to_account_id == CARD
    assert (
        checked_draft(
            Draft(kind="expense", **fields), message, accounts, {}, today, credit_card_ids=cards
        )
        is None
    )


def test_card_bill_with_no_funding_source_cannot_be_funded_from_the_billed_card():
    today = date(2026, 11, 30)
    proposed = Draft(
        kind="transfer",
        description="Repayment",
        amount_paise=85000,
        occurred_on=today,
        account_id=CARD,
        to_account_id=CARD,
    )
    result = checked_draft(
        proposed,
        "850 Cedar credit card bill",
        {CARD: "Cedar"},
        {},
        today,
        credit_card_ids=frozenset([CARD]),
    )
    assert result and result.account_id is None and result.to_account_id == CARD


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


@pytest.mark.parametrize("mode", ["gemini", "cloudflare"])
async def test_stream_yields_ordered_facts_and_sanitized_errors(monkeypatch, mode):
    from artha_api import money_cloudflare as cf

    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[get_auth_context] = lambda: AUTH
    app.dependency_overrides[production_client] = Reads
    monkeypatch.setenv("ARTHA_GEMINI_API_KEY", "synthetic")
    monkeypatch.setenv("ARTHA_MONEY_CHAT_GEMINI_TIER", "paid_reviewed")
    monkeypatch.setenv("ARTHA_AI_DATA_POLICY", "private_approved")
    monkeypatch.setenv("ARTHA_MONEY_CHAT_PRIVATE_PROVIDER", mode)
    monkeypatch.setenv("ARTHA_CLOUDFLARE_ACCOUNT_ID", "b" * 32)
    monkeypatch.setenv("ARTHA_CLOUDFLARE_API_TOKEN", "fixture")
    monkeypatch.setenv("ARTHA_CLOUDFLARE_TIER", "free_verified")
    monkeypatch.setenv("ARTHA_MONEY_CHAT_PRIVATE_OWNERS", AUTH.user_id)

    async def choose(self, model, instruction, data):
        return Plan(action="spending")

    active = cf.WorkersPlanner if mode == "cloudflare" else GeminiPlanner
    monkeypatch.setattr(active, "choose", choose)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as endpoint:
        payload = req(allow_private_model=True).model_dump(mode="json")
        url = "/api/v1/money-chat/agent/stream"
        if mode == "cloudflare":
            assert (await endpoint.post(url, json=payload)).status_code == 409
            payload["expected_provider"] = cf.PROVIDER
        response = await endpoint.post(url, json=payload)
        assert (
            response.status_code == 200 and "text/event-stream" in response.headers["content-type"]
        )
        frames = response.text.strip().split("\n\n")
        assert [int(f.splitlines()[0][4:]) for f in frames] == list(range(1, len(frames) + 1))
        assert frames[0].splitlines()[1] == "event: accepted" and "event: result" in frames[-1]
        body = json.loads(frames[-1].splitlines()[2][6:])
        assert body["amount_paise"] == 55555 and body["rows"][0]["id"] == str(ID)
        trace = body["request_trace"]
        assert UUID(trace["id"]).version == 4 and trace["status"] == "done"
        assert trace["id"] != str(TURN)
        assert {s["stage"] for s in trace["steps"]} >= {"ledger_report", "model_route"}
        assert all(s["status"] == "done" and s["duration_ms"] >= 0 for s in trace["steps"])
        assert not any(x in str(trace) for x in (AUTH.user_id, str(ID), "delivery", "55555"))

        async def fail(self, model, instruction, data):
            raise PlannerError("PRIVATE DEBUG TEXT SHOULD NEVER BE SHOWN")

        monkeypatch.setattr(active, "choose", fail)
        failure = await endpoint.post(url, json=payload)
        assert "event: error" in failure.text and "PRIVATE DEBUG" not in failure.text
        retry = json.loads(failure.text.strip().splitlines()[-1][6:])["request_trace"]
        assert retry["id"] != trace["id"] and retry["status"] == "failed"
        assert retry["steps"][-1]["status"] == "failed"

        async def timeout(self, model, instruction, data):
            from artha_api.money_agent import PlannerTimeout

            raise PlannerTimeout

        monkeypatch.setattr(active, "choose", timeout)
        failure = await endpoint.post(url, json=payload)
        terminal = json.loads(failure.text.strip().splitlines()[-1][6:])
        assert terminal["code"] == "timeout"
        assert terminal["request_trace"]["steps"][0]["status"] == "timeout"


async def test_relative_retry_uses_original_owner_message_day_in_india():
    class Original:
        async def request(self, method, table, *, params):
            assert table == "money_chat_messages" and params["id"] == f"eq.{TURN}"
            return [{"text": "today", "created_at": "2025-02-04T21:15:00+00:00"}]

    plan = Script(Plan(action="clarify"))
    events = [e async for e in run_turn(req("today"), plan, Original(), AUTH)]
    assert plan.calls[0][1]["today"] == "2025-02-05"
    assert events[-1][1]["kind"] == "clarify"


@pytest.mark.parametrize(
    ("message", "inherits"), [("What about last month?", True), ("What is credit?", False)]
)
async def test_only_followup_supplies_the_previous_report_to_the_model(message, inherits):
    prev = {"operation": "spending", "scope": {"month": "2026-10", "category": "Groceries"}}

    class Probe:
        async def choose(self, model, instruction, data):
            prior = data["previous_report"]
            assert (prior is not None) == inherits
            if inherits:
                assert prior["category"] == "Groceries" and prior["operation"] == "spending"
            raise PlannerError

    with pytest.raises(PlannerError):
        async for _ in run_turn(req(message, previous_report=prev), Probe(), Reads(), AUTH):
            pass
