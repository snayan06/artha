"""Audit regression: fictional posted entries, fixed date, no real owner or hosted model."""

from datetime import date
from uuid import UUID, uuid4

import pytest

from artha_api.money_agent import AgentRequest, Entry, Overview, Plan, PreviousReport, Scope
from artha_api.money_agent_routes import run_with_tools
from artha_api.schemas import CaptureContextResponse

DAY = date(2026, 12, 2)
BANK = UUID("00000000-0000-4000-8000-000000000009")


class Tool:
    def __init__(self, plan):
        self.plan = plan

    async def choose(self, model, instruction, data):
        assert model is Plan
        assert str(BANK) not in str(data.values()) and "14500" not in str(data.values())
        return Plan(**self.plan)


async def catalog():
    return CaptureContextResponse.model_validate(
        {
            "accounts": [{"id": str(BANK), "name": "Practice bank", "kind": "bank"}],
            "categories": [
                {"id": str(i), "name": name, "kind": kind}
                for i, (name, kind) in enumerate(
                    [
                        ("Food & Dining", "expense"),
                        ("Transport", "expense"),
                        ("Groceries", "expense"),
                        ("Salary", "income"),
                        ("Other Income", "income"),
                    ]
                )
            ],
        }
    )


def entry(label, kind, category, amount, month="2026-12"):
    return Entry(
        id=uuid4(),
        label=label,
        kind=kind,
        occurred_on=date.fromisoformat(month + "-02"),
        category=category,
        amount_paise=amount,
    )


class Ledger:
    def __init__(self):
        self.calls = []
        self.rows = [
            entry("meal", "expense", "Food & Dining", 14500),
            entry("bus", "expense", "Transport", 21700),
            entry("tea", "expense", "Food & Dining", 4000, "2026-11"),
            entry("Acme refund", "income", "Other Income", 8400),
            entry("Bookshop refund", "income", "Other Income", 2150),
            entry("salary", "income", "Salary", 1000000),
            entry("pending refund", "income", "Other Income", 100),
            entry("refund postage", "expense", "Transport", 200, "2026-11"),
        ]

    async def overview(self, scope, kind):
        self.calls.append((scope, kind))
        result = [
            r
            for r in self.rows
            if str(r.occurred_on)[:7] == scope.month
            and r.kind == kind
            and (not scope.category or scope.category == r.category)
            and (
                not scope.search
                or scope.search.casefold() in (r.label + " " + r.category).casefold()
            )
        ]
        return Overview(
            month=scope.month,
            source_count=len(result),
            has_more=False,
            entries=result[:100],
            categories=[],
            merchants=[],
            income_paise=sum(r.amount_paise for r in result if r.kind == "income"),
            spend_paise=sum(r.amount_paise for r in result if r.kind == "expense"),
            income_count=sum(r.kind == "income" for r in result),
            expense_count=sum(r.kind == "expense" for r in result),
        )

    async def ask(self, message, plan, previous=None, scope=None):
        req = AgentRequest(
            turn_id=uuid4(),
            message=message,
            scope=scope or Scope(month="2026-12"),
            previous_report=previous,
        )
        events = [
            r
            async for r in run_with_tools(
                req, Tool(plan), today=DAY, load_context=catalog, load_overview=self.overview
            )
        ]
        return events[-1][1]


@pytest.mark.parametrize(
    "query,proposal",
    [
        ("How much did I spend on food this month?", {"action": "spending", "category": "food"}),
        ("How much did I spend on FOOD this month?", {"action": "spending", "search": "food"}),
        ("How much did I spend on food this month?", {"action": "clarify"}),
        ("Food & Dining in December 2026", {"action": "spending", "category": "Food & Dining"}),
        (
            "How much did I spend on DINNING this month?",
            {"action": "spending", "category": "dinning"},
        ),
    ],
)
async def test_grounded_category_not_empty(query, proposal):
    result = await Ledger().ask(query, proposal)
    assert result["amount_paise"] == 14500 and result["source_count"] == 1
    assert result["scope_label"] == "Food & Dining · December 2026 · All accounts"
    assert result["scope"]["category"] == "Food & Dining"
    assert result["calculated_at"] and result["rows"][0]["label"] == "meal"


@pytest.mark.parametrize("wrong", [
    {"action": "refunds"}, {"action": "spending", "month": "2026-12", "search": "month"},
])
async def test_period_only_followup_preserves_report_not_unrequested_planner_fields(wrong):
    ledger = Ledger()
    r = await ledger.ask("What about last month?", wrong, previous={
        "operation": "spending", "scope": {"month": "2026-12", "category": "Food & Dining"},
    })
    assert r["kind"] == "answer" and r["operation"] == "spending"
    assert r["scope"] == {"month": "2026-11", "category": "Food & Dining"}


async def test_followup_chain_filters_and_new_topic():
    ledger = Ledger()
    total = await ledger.ask("What did I spend this month?", {"action": "spending"})
    assert total["amount_paise"] == 36200
    prior = PreviousReport(operation=total["operation"], scope=Scope(**total["scope"]))
    food = await ledger.ask("How much of that was food?", {"action": "clarify"}, prior)
    assert food["amount_paise"] == 14500
    prior = PreviousReport(operation=food["operation"], scope=Scope(**food["scope"]))
    last = await ledger.ask("What about last month?", {"action": "clarify"}, prior)
    assert last["amount_paise"] == 4000 and last["scope"]["category"] == "Food & Dining"
    new = await ledger.ask("What did I spend this month?", {"action": "spending"}, prior)
    assert new["amount_paise"] == 36200 and "category" not in new["scope"]
    standalone = await ledger.ask("How much of that was food?", {"action": "spending"})
    assert standalone["kind"] == "clarify"


@pytest.mark.parametrize(
    "query,proposal",
    [
        (
            "How much did I spend on xylophones this month?",
            {"action": "spending", "category": "xylophones"},
        ),
        (
            "How much did I spend on xylophones this month?",
            {"action": "spending", "search": "xylophones"},
        ),
        ("How much did I spend on xylophones this month?", {"action": "spending"}),
        ("How much did I spend last week?", {"action": "spending"}),
        ("What is my pension forecast?", {"action": "clarify"}),
    ],
)
async def test_unsupported_is_not_a_zero(query, proposal):
    ledger = Ledger()
    result = await ledger.ask(query, proposal)
    assert result["kind"] == "clarify" and "No matching" not in result["text"] and not ledger.calls


async def test_balances_link_has_no_live_bank_claim():
    ledger = Ledger()
    result = await ledger.ask("How much money is in Practice bank?", {"action": "clarify"})
    assert result["destination"] == "balances" and "not a live feed" in result["text"]
    assert not ledger.calls


async def test_unknown_account_or_conflicting_dashboard_filter_never_widens():
    ledger = Ledger()
    result = await ledger.ask(
        "How much food from Nimbus bank?", {"action": "spending", "category": "food"}
    )
    assert result["kind"] == "clarify" and not ledger.calls
    result = await ledger.ask(
        "How much did I spend on food?",
        {"action": "spending"},
        scope=Scope(month="2026-12", category="Transport"),
    )
    assert result["kind"] == "clarify" and not ledger.calls
    result = await ledger.ask(
        "How much did I spend on food from Practice bank?", {"action": "spending"}
    )
    assert result["scope"]["account_id"] == str(BANK) and "Practice bank" in result["scope_label"]


@pytest.mark.parametrize("plan", ["prepare", "spending", "income", "refunds", "clarify"])
async def test_refunds_only_report_identified_received_credits(plan):
    ledger = Ledger()
    result = await ledger.ask("How much did I get in refunds this month?", {"action": plan})
    assert result["operation"] == "refunds" and result["amount_paise"] == 10550
    assert result["source_count"] == 2 and len(result["rows"]) == 2
    assert [kind for _, kind in ledger.calls] == ["income"]
    assert {r["label"] for r in result["rows"]} == {"Acme refund", "Bookshop refund"}


async def test_filtered_empty_and_unverifiable_refunds_distinct():
    ledger = Ledger()
    result = await ledger.ask("Show refunds from Acme this month", {"action": "refunds"})
    assert result["amount_paise"] == 8400 and result["scope"]["search"] == "Acme"
    result = await ledger.ask("Show refunds from Atlas this month", {"action": "refunds"})
    assert result["source_count"] == 0 and result["amount_paise"] is None
    for q in (
        "Show my pending refunds",
        "When will Acme refund me?",
        "Show net spending after refunds",
        "Issue a refund",
        "I got a refund of 200",
    ):
        result = await ledger.ask(q, {"action": "prepare"})
        assert result["kind"] == "clarify" and "source_count" not in result
    ledger.rows.extend(entry(f"shop {i} refund", "income", "Other Income", 200) for i in range(105))
    result = await ledger.ask("Show refunds this month", {"action": "refunds"})
    assert result["kind"] == "clarify" and "partial total" in result["text"]


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("Any refunds?", 10550),
        ("Refunds this month", 10550),
        ("Show me refunds this month", 10550),
        ("Did I get a refund from Acme?", 8400),
        ("Did Acme refund me?", 8400),
        ("Any ACME refunds?", 8400),
        ("Show my Acme refunds", 8400),
        ("Show refunds for December 2026", 10550),
        ("Show refunds from Bookshop", 2150),
    ],
)
async def test_conversational_refund_wording(question, expected):
    result = await Ledger().ask(question, {"action": "income"})
    assert result["operation"] == "refunds" and result["amount_paise"] == expected


@pytest.mark.parametrize(
    "question",
    [
        "Refund status?",
        "How much was my average refund?",
        "Did I get 200 back in refunds?",
        "How much tax will I owe on this spending?",
        "Can I afford food?",
        "What is my pension forecast?",
    ],
)
async def test_wrong_planner_never_returns_a_spending_total(question):
    ledger = Ledger()
    result = await ledger.ask(question, {"action": "spending"})
    assert result["kind"] == "clarify" and not ledger.calls


async def test_ambiguous_followup_never_repeats_correct_but_unrelated_total():
    result = await Ledger().ask(
        "What about a mortgage?",
        {"action": "clarify"},
        PreviousReport(
            operation="spending", scope=Scope(month="2026-12", category="Food & Dining")
        ),
    )
    assert result["kind"] == "clarify" and not result["rows"]


async def test_spelling_multiple_and_invented_filters_stay_grounded():
    ledger = Ledger()
    for text in (
        "How much did I spend on food and groceries?",
        "How much did I spend this month on xylophones?",
        "What was my spending on Friday?",
    ):
        assert (await ledger.ask(text, {"action": "spending"}))["kind"] == "clarify"
    result = await ledger.ask(
        "Any refunds?", {"action": "income", "category": "Other Income", "search": "received"}
    )
    assert result["amount_paise"] == 10550


async def test_busy_month_queries_only_refund_candidates_without_displaying_an_invented_filter():
    ledger = Ledger()
    ledger.rows = [entry("pay", "income", "Salary", 12000) for _ in range(140)]
    ledger.rows.append(entry("Bakery refund", "income", "Other Income", 850))
    result = await ledger.ask("Any refunds?", {"action": "refunds"})
    assert result["amount_paise"] == 850 and result["source_count"] == 1
    assert result["rows"][0]["label"] == "Bakery refund"
    assert result["scope"] == {"month": "2026-12"} and "Search:" not in result["scope_label"]
    assert [(s.search, kind) for s, kind in ledger.calls] == [("refund", "income")]
