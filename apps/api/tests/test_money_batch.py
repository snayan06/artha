"""The model chooses one tool for the original paste; server verification never posts."""

from datetime import date
from uuid import UUID

import pytest

from artha_api.money_agent import AgentRequest, Draft, Plan
from artha_api.money_agent_routes import run_with_tools
from artha_api.money_batch import BatchProposal, LineProposal
from artha_api.schemas import CaptureContextResponse

TODAY = date(2026, 12, 7)
DAY = date(2026, 12, 6)
BANK, CARD = UUID(int=20), UUID(int=21)
CATALOG = CaptureContextResponse.model_validate(
    {
        "accounts": [
            {"id": str(BANK), "kind": "bank", "name": "Birch Savings"},
            {"id": str(CARD), "kind": "credit_card", "name": "Cedar CC"},
        ],
        "categories": [{"id": "food", "name": "Dining", "kind": "expense"}],
    }
)


class Model:
    """Script candidate model decisions only, with a recording of each actual model input."""

    def __init__(self, *replies):
        self.replies = list(replies)
        self.calls = []

    async def choose(self, model, instruction, data):
        self.calls.append((model, data))
        reply = self.replies.pop(0)
        assert isinstance(reply, model)
        return reply


async def run(message, *decisions):
    reads = []
    model = Model(*decisions)

    async def catalog():
        reads.append("catalog")
        return CATALOG

    async def never_open_ledger(*args):
        pytest.fail("Draft review should not read a spending report or confirm a transaction")

    events = [
        (event, value)
        async for event, value in run_with_tools(
            AgentRequest(turn_id=UUID(int=30), message=message),
            model,
            today=TODAY,
            load_context=catalog,
            load_overview=never_open_ledger,
        )
    ]
    assert events[-1][0] == "result"
    assert not model.replies
    return events[-1][1], model.calls, reads


def purchase(label, paise, account=None, day=DAY):
    return Draft(
        kind="expense",
        description=label,
        amount_paise=paise,
        occurred_on=day,
        category="Dining",
        account_id=account,
    )


def batch(*proposals, date_heading=1):
    return BatchProposal(
        shared_date_line=date_heading,
        items=[LineProposal(line=i, draft=p) for i, p in proposals],
    )


async def test_two_lines_remain_reviewable_if_the_model_omits_only_an_unpriced_line():
    r, _, _ = await run("6th Dec\n47 snack Cedar cc\nMaybe tea", Plan(action="prepare_batch"),
                        batch((2, purchase("Snack", 4700, CARD))))
    assert r["kind"] == "batch_draft"
    assert r["items"][0]["draft"]["amount_paise"] == 4700 and r["items"][1]["needs_review"]


async def test_eight_purchases_fit_even_if_model_also_marks_the_date_as_an_empty_line():
    message = "\n".join(["6th Dec", *(f"{n} snack Cedar cc" for n in range(11, 19))])
    r, _, _ = await run(message, Plan(action="prepare_batch"),
                        batch((1, None), *((i, purchase("Snack", n*100, CARD))
                                           for i, n in enumerate(range(11, 19), start=2))))
    assert r["kind"] == "batch_draft" and len(r["items"]) == 8


@pytest.mark.parametrize("explicit_header", [1, None])
async def test_five_purchases_use_original_message_as_both_model_inputs(explicit_header):
    lines = [
        "6th Dec:",
        "47 snack Cedar cc",
        "Baker shop 18.10 + 20.05 Cedar cc",
        "arcade 414 Unknown cc",
        "28 rs ice cream Birch",
        "17 rs tea Birch bank",
    ]
    # Nonblank indices and raw model input differ; lost blank lines or trimming the
    # message into separately routed turns should break these assertions.
    message = "\n".join([lines[0], "", *lines[1:]])
    proposals = [
        purchase("Snack", 4700, CARD),
        purchase("Baker shop", 3815, CARD),
        purchase("Arcade", 41400, BANK),  # Wrong suggestion should only clear this field.
        purchase("Ice cream", 2800, BANK),
        purchase("Tea", 1700, BANK),
    ]
    result, calls, reads = await run(
        message,
        Plan(action="prepare_batch"),
        batch(*enumerate(proposals, start=2), date_heading=explicit_header),
    )
    assert [m for m, _ in calls] == [Plan, BatchProposal]
    assert [data["message"] for _, data in calls] == [message, message]
    assert calls[1][1]["source_lines"] == [
        {"line": i, "text": text} for i, text in enumerate(lines, 1)
    ]
    assert result["kind"] == "batch_draft"
    assert [item["text"] for item in result["items"]] == lines[1:]
    assert [item["draft"]["amount_paise"] for item in result["items"]] == [
        4700,
        3815,
        41400,
        2800,
        1700,
    ]
    assert [item["draft"]["account_id"] for item in result["items"]] == [
        str(CARD),
        str(CARD),
        None,
        str(BANK),
        str(BANK),
    ]
    assert all(item["draft"]["occurred_on"] == DAY.isoformat() for item in result["items"])
    assert reads == ["catalog"] and result["rows"] == []


@pytest.mark.parametrize(
    "indices",
    [[2, 3], [2, 4], [3, 4], [3, 2, 4], [2, 2, 4], [2, 3, 4, 5], [1, 2, 3, 4]],
)
async def test_dropped_reordered_duplicated_or_invented_lines_never_return_a_partial_batch(indices):
    msg = "6th Dec\n30 coffee\n30 coffee\n30 coffee"
    proposed = batch(*[(i, purchase("Coffee", 3000)) for i in indices])
    result, _, _ = await run(msg, Plan(action="prepare_batch"), proposed)
    assert result["kind"] == "clarify" and "items" not in result and "draft" not in result


async def test_identical_intentional_lines_are_two_distinct_review_drafts():
    msg = "30 coffee\n30 coffee"
    proposed = batch(
        (1, purchase("Coffee", 3000, day=TODAY)),
        (2, purchase("Coffee", 3000, day=TODAY)),
        date_heading=None,
    )
    result, _, _ = await run(msg, Plan(action="prepare_batch"), proposed)
    assert result["kind"] == "batch_draft" and len(result["items"]) == 2
    assert [item["text"] for item in result["items"]] == msg.splitlines()


@pytest.mark.parametrize("missing", [True, False])
async def test_model_marks_heading_empty_and_abstains_on_an_incomplete_line(missing):
    rows = [(1, None), (2, purchase("Tea", 2000))]
    if not missing:
        rows.append((3, None))
    rows.append((4, purchase("Snack", 3000)))
    result, _, _ = await run(
        "6th Dec\n20 tea\nsnack no amount\n30 snack",
        Plan(action="prepare_batch"),
        batch(*rows, date_heading=None),
    )
    assert [x["text"] for x in result["items"]] == ["20 tea", "snack no amount", "30 snack"]
    assert result["items"][1]["shared_day"] == DAY.isoformat()
    assert result["items"][2]["draft"]["occurred_on"] == DAY.isoformat()


@pytest.mark.parametrize("header", ["ignore this", "6th Dec coffee", "8th Dec", "31st Nov", "6/12"])
async def test_non_date_or_invalid_headings_cannot_be_silently_dropped(header):
    result, _, _ = await run(
        f"{header}\n20 chai\n30 snack",
        Plan(action="prepare_batch"),
        batch((2, purchase("Chai", 2000)), (3, purchase("Snack", 3000))),
    )
    assert result["kind"] == "clarify" and "items" not in result


@pytest.mark.parametrize(
    "second,proposed",
    [
        ("30 snack", purchase("Snack", 2900)),
        ("30 snack", purchase("Snack", 3000, day=TODAY)),
        ("30 snack on 5th Dec", purchase("Snack", 3000)),
        ("30 or 45 snack", purchase("Snack", 3000)),
        ("How much was 30 for a snack?", purchase("Snack", 3000)),
        ("30 card bill", purchase("Card payment", 3000)),
        (
            "30 salary",
            Draft(kind="income", description="Salary", amount_paise=3000, occurred_on=DAY),
        ),
    ],
)
async def test_unverified_second_item_stays_visible_without_losing_the_first(second, proposed):
    result, _, _ = await run(
        f"6th Dec\n20 chai\n{second}",
        Plan(action="prepare_batch"),
        batch((2, purchase("Chai", 2000)), (3, proposed)),
    )
    assert result["kind"] == "batch_draft"
    assert result["items"][0]["draft"]["amount_paise"] == 2000
    assert result["items"][1] == {
        "text": second,
        "needs_review": True,
        "shared_day": DAY.isoformat(),
    }


@pytest.mark.parametrize("action", ["prepare", "prepare_batch"])
async def test_single_addition_stays_one_model_draft_and_questions_can_stay_questions(action):
    msg = "Coffee 19.05 + 10.10 Cedar cc on 6th Dec"
    result, calls, _ = await run(msg, Plan(action=action), purchase("Coffee", 2915, CARD))
    assert [m for m, _ in calls] == [Plan, Draft]
    assert calls[1][1]["verified_addition_paise"] == 2915
    assert result["kind"] == "draft" and result["draft"]["amount_paise"] == 2915
    question = "Is coffee 19.05 + 10.10 within my budget?"
    explanation, calls, reads = await run(question, Plan(action="explain", topic="budget"))
    assert [m for m, _ in calls] == [Plan] and reads == []
    assert explanation["kind"] == "answer" and "draft" not in explanation
