from __future__ import annotations

from datetime import timedelta
from uuid import uuid4

import pytest

from artha_api.money_agent import Draft, Drill, Plan, PlannerError, checked_draft
from artha_api.money_examples import EXAMPLES, HDFC, ICICI, SAMPLE_DAY, example_result


class Script:
    def __init__(self, *replies):
        self.replies = iter(replies)
        self.calls = []

    async def choose(self, schema, instruction, data):
        self.calls.append((schema.__name__, data))
        reply = next(self.replies)
        assert type(reply) is schema
        return reply


def transfer(**overrides):
    return Draft(
        **{
            "kind": "transfer",
            "amount_paise": 2_500_000,
            "occurred_on": SAMPLE_DAY,
            "account_id": ICICI,
            "to_account_id": HDFC,
            "description": "Untrusted model label",
            "tags": ["untrusted"],
            **overrides,
        }
    )


@pytest.mark.parametrize(
    "note",
    [
        "self transfer 25k icici -> HDFC",
        "transfer from ICICI to HDFC 25k",
        "transfer 25k to HDFC from ICICI",
        "transfer ICICI → HDFC 25k",
    ],
)
def test_real_draft_validator_rejects_reversed_meaning(note):
    accounts = {ICICI: "ICICI", HDFC: "HDFC"}
    assert checked_draft(transfer(), note, accounts, {}, SAMPLE_DAY)
    assert (
        checked_draft(
            transfer(account_id=HDFC, to_account_id=ICICI), note, accounts, {}, SAMPLE_DAY
        )
        is None
    )


def test_real_validator_preserves_literal_and_more_specific_names_and_card_suffixes():
    generic, other = uuid4(), uuid4()
    accounts = {generic: "Cash", ICICI: "Cash (work+)", HDFC: "HDFC 8844", other: "HDFC"}
    checked = checked_draft(
        transfer(), "self transfer 25k Cash  (work+) -> HDFC 8844", accounts, {}, SAMPLE_DAY
    )
    assert checked and checked.account_id == ICICI and checked.to_account_id == HDFC
    assert (
        checked_draft(
            transfer(account_id=generic),
            "self transfer 25k Cash (work+) -> HDFC 8844",
            accounts,
            {},
            SAMPLE_DAY,
        )
        is None
    )


@pytest.mark.parametrize(
    "note,extra",
    [
        ("self transfer 25k ICICI -> HDFC", {uuid4(): "icici"}),
        ("self transfer 25k ICICI or Wallet -> HDFC", {uuid4(): "Wallet"}),
        ("transfer 25k ICICI HDFC", {}),
        ("transfer 25k ICICI -> HDFC -> ICICI", {}),
        ("transfer 25k ICICI -> HDFCX", {}),
        ("transfer 25k from ICICI to unknown", {}),
    ],
)
def test_ambiguous_or_unknown_directed_accounts_clarify(note, extra):
    assert (
        checked_draft(transfer(), note, {ICICI: "ICICI", HDFC: "HDFC", **extra}, {}, SAMPLE_DAY)
        is None
    )


async def test_examples_only_use_public_data_not_current_auth_or_db(monkeypatch):
    from artha_api import money_agent_routes

    def forbidden(*args, **kwargs):
        pytest.fail("Example touched a live ledger capability")

    monkeypatch.setattr(money_agent_routes, "capture_context", forbidden)
    monkeypatch.setattr(money_agent_routes, "read_overview", forbidden)
    for example, script in [
        ("transfer", Script(Plan(action="prepare"), transfer())),
        ("spending", Script(Plan(action="spending", month="2026-11"))),
        ("compare", Script(Plan(action="compare"), Drill(action="drill_largest_increase"))),
        ("clarify", Script(Plan(action="clarify"))),
    ]:
        card = await example_result(example, script)
        assert script.calls[0][1]["message"] == EXAMPLES[example][0]
        assert all(data["message"] == EXAMPLES[example][0] for _, data in script.calls)
        assert all("user_id" not in data and "email" not in data for _, data in script.calls)
        if example == "transfer":
            assert [s for s, _ in script.calls] == ["Plan", "Draft"]
            assert card["kind"] == "draft" and card["draft"]["amount_paise"] == 2_500_000
            assert card["draft"]["description"] == "Self transfer: ICICI → HDFC"
            assert card["draft"]["tags"] == []
        elif example == "spending":
            assert card["amount_paise"] == 65_000
            assert len(card["rows"]) == card["source_count"] == 3
            assert sum(r["amount_paise"] for r in card["rows"]) == 65_000
        elif example == "compare":
            assert len(card["rows"]) == len({r["id"] for r in card["rows"]}) == 6
            assert "₹190" in card["text"] and "Dining, up ₹140.50" in card["text"]
            assert "Lantern Lunchroom" in card["text"]
            assert "Lantern Lunchroom" not in str(script.calls)
        else:
            assert card["kind"] == "clarify" and card["rows"] == []


@pytest.mark.parametrize(
    "changes",
    [
        {"amount_paise": 2_500},
        {"amount_paise": 25_000},
        {"kind": "expense"},
        {"account_id": HDFC, "to_account_id": ICICI},
        {"to_account_id": None},
        {"account_id": uuid4()},
        {"to_account_id": ICICI},
        {"occurred_on": SAMPLE_DAY - timedelta(1)},
    ],
)
async def test_unverified_transfer_output_never_looks_like_a_valid_example(changes):
    with pytest.raises(PlannerError):
        await example_result("transfer", Script(Plan(action="prepare"), transfer(**changes)))


@pytest.mark.parametrize(
    "example,plan",
    [
        ("spending", Plan(action="income")),
        ("spending", Plan(action="spending", search="pretend")),
        ("spending", Plan(action="spending", month="2026-10")),
        ("clarify", Plan(action="prepare")),
        ("compare", Plan(action="merchants")),
    ],
)
async def test_an_unrelated_but_schema_valid_model_decision_is_a_failure(example, plan):
    with pytest.raises(PlannerError):
        await example_result(example, Script(plan))


async def test_refuses_unrecognized_input_before_model_and_refuses_skipping_promised_drill():
    script = Script()
    with pytest.raises(PlannerError):
        await example_result("my private custom message", script)
    assert not script.calls
    with pytest.raises(PlannerError):
        await example_result("compare", Script(Plan(action="compare"), Drill(action="finish")))


async def test_fictional_eval_scores_route_and_fields_separately_from_schema_validity():
    from artha_api.money_examples_eval import CASES, evaluate

    cases = {c.id: c for c in CASES}
    assert len(cases) == len(CASES) >= 15
    for case in CASES:
        assert isinstance(case.note, str) and case.note.strip()
    assert await evaluate(cases["transfer-arrow"], Script(Plan(action="prepare"), transfer())) == (
        True,
        2,
    )
    assert await evaluate(
        cases["transfer-arrow"],
        Script(Plan(action="prepare"), transfer(account_id=HDFC, to_account_id=ICICI)),
    ) == (False, 2)
    assert await evaluate(cases["spend-evidence"], Script(Plan(action="spending"))) == (True, 1)
    assert await evaluate(
        cases["compare-driver"], Script(Plan(action="compare"), Drill(action="finish"))
    ) == (False, 2)


async def test_eval_inventory_and_free_tier_check_do_not_call_a_provider(capsys):
    import json

    from artha_api.money_examples_eval import _cli

    assert await _cli(["--case", "explicit-date"]) == 0
    assert json.loads(capsys.readouterr().out) == {
        "cases": ["explicit-date"],
        "mode": "inventory",
        "model_calls": 0,
    }
    with pytest.raises(SystemExit):
        await _cli(["--hosted", "--case", "relative-date"])


async def test_all_eval_cases_are_reachable_with_the_oracle_not_an_inference_benchmark():
    from artha_api.money_examples_eval import CASES, evaluate

    for case in CASES:
        replies = [
            Plan(action=case.action, topic="repayment" if case.action == "explain" else None)
        ]
        if case.action == "prepare":
            replies.append(Draft.model_validate({"description": "Example", **dict(case.expected)}))
        elif case.action == "compare":
            replies.append(Drill(action="drill_largest_increase"))
        ok, count = await evaluate(case, Script(*replies))
        assert ok and 1 <= count <= 2, case.id


async def test_multimodal_smoke_requires_operator_verified_free_key(monkeypatch, capsys):
    from artha_api.money_gemini import GeminiPlanner
    from artha_api.money_multimodal_smoke import SmokePlanner, main

    monkeypatch.setenv("ARTHA_GEMINI_API_KEY", "test-only")
    monkeypatch.setenv("ARTHA_MONEY_CHAT_GEMINI_TIER", "unverified")
    assert await main([]) == 0
    assert "Zero provider calls" in capsys.readouterr().out
    with pytest.raises(SystemExit):
        await main(["--hosted"])
    assert SmokePlanner.model_id != GeminiPlanner.model_id
