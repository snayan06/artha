from datetime import date
from uuid import UUID

import pytest

from artha_api.expense_reconciliation import LineReading, Readings, ReviewLabels
from artha_api.money_agent import AgentRequest, Plan
from artha_api.money_agent_routes import run_with_tools
from artha_api.schemas import CaptureContextResponse

DAY, TODAY = date(2026, 12, 8), date(2026, 12, 14)
CARD, BANK, SECOND = (str(UUID(int=i)) for i in (20, 21, 22))
CATALOG = CaptureContextResponse.model_validate(
    {
        "accounts": [
            {"id": CARD, "name": "Cedar Rewards", "kind": "credit_card"},
            {"id": BANK, "name": "Birch Bank", "kind": "bank"},
            {"id": SECOND, "name": "Hazel Card", "kind": "credit_card"},
        ],
        "categories": [{"id": "food", "name": "Dining", "kind": "expense"}],
    }
)

ROWS = [
    ("Breakfast", 11),
    ("Tea", 11),
    ("Bookmark", 11),
    ("Ferry", 32),
    ("Postcards", 49),
    ("Bread", 51),
    ("Museum", 68),
    ("Lunch", 79),
    ("Soap", 91),
    ("Kites", 104),
    ("Supper", 1150),
    ("Tulips", 126),
    ("Crayons", 132),
    ("Tram", 149),
]
TENDERS = ["Cedar CC"] * 10 + ["Hazel CC"] + ["Birch"] * 3
TEXT = "\n".join(
    [
        "8 Dec Expenses",
        "",
        *(
            f"•\u2060  \u2060{label} – ₹{value:,} ({tender})"
            for (label, value), tender in zip(ROWS, TENDERS, strict=True)
        ),
        "",
        "Cedar CC: ₹507",
        "Hazel CC: ₹1,150",
        "Birch: ₹407",
        "Grand Total: ₹2,064",
    ]
)


class Model:
    def __init__(self, replies):
        self.replies = list(replies)
        self.calls = []

    async def choose(self, kind, instruction, payload):
        self.calls.append((kind, payload))
        reply = self.replies.pop(0)
        assert isinstance(reply, kind)
        return reply


async def run(text, *replies, posted=(), action="reconcile_expenses"):
    reads = []
    model = Model([Plan(action=action), *replies])

    async def day_reader(day):
        reads.append(day)
        return posted

    async def catalog():
        return CATALOG

    async def forbidden(*args):
        pytest.fail("reconciliation must not invoke unrelated tools")

    result = [
        item
        async for item in run_with_tools(
            AgentRequest(turn_id=UUID(int=42), message=text),
            model,
            today=TODAY,
            load_context=catalog,
            read_day=day_reader,
            load_overview=forbidden,
        )
    ]
    assert not model.replies
    return result[-1][1], model.calls, reads


def classification(count, intent="review_missing"):
    return ReviewLabels(intent=intent, categories=["Dining"] * count)


def entry(merchant, amount, account):
    return {"merchant": merchant, "amount_paise": amount * 100, "account_id": account}


async def test_paste_uses_full_model_input_and_only_offers_unmatched_purchases():
    posted = [
        entry("BREAKFAST", 11, CARD),
        entry("Cafe receipt", 11, CARD),
        entry("Tea", 11, BANK),
        entry("Tram", 149, BANK),
    ]
    result, calls, reads = await run(
        TEXT, classification(14), posted=posted, action="prepare_batch"
    )
    assert calls[0][1]["message"] == calls[1][1]["message"] == TEXT
    assert [kind for kind, _ in calls] == [Plan, ReviewLabels]
    assert reads == [DAY] and "Cafe receipt" not in str(calls)
    assert "14 purchases · ₹2,064" in result["text"]
    assert "2 already recorded; 10 missing; 2 possible" in result["text"]
    assert len(result["items"]) == 12
    assert [(x["draft"]["description"], x["comparison"]) for x in result["items"][:2]] == [
        ("Tea", "possible"),
        ("Bookmark", "possible"),
    ]
    assert all(x["draft"]["occurred_on"] == DAY.isoformat() for x in result["items"])
    assert sum(x["draft"]["amount_paise"] for x in result["items"]) == (2064 - 11 - 149) * 100


@pytest.mark.parametrize(
    "before,after",
    [
        ("₹2,064", "₹2,065"),
        ("Cedar CC: ₹507", "Cedar CC: ₹500"),
        ("Soap", "Card bill"),
        ("Tulips", "Refund"),
        ("₹149", "-₹149"),
        ("8 Dec Expenses", "8 Dec\n9 Dec"),
    ],
)
async def test_discrepancies_do_not_create_partial_drafts(before, after):
    r, _, reads = await run(TEXT.replace(before, after), action="prepare")
    assert r["kind"] == "clarify" and "items" not in r and not reads


async def test_plain_speech_uses_literal_model_spans_and_never_invents_a_tender():
    text = "8 Dec\nI spent ₹12 on chai using Birch\nI paid ₹13 for coffee\nJust check"
    readings = Readings(
        lines=[
            LineReading(line=2, purchase="chai", account="Birch"),
            LineReading(line=3, purchase="coffee", account=""),
        ]
    )
    r, calls, _ = await run(text, readings, classification(2))
    assert (
        r["kind"] == "answer"
        and "1 missing" in r["text"]
        and "1 need a payment account" in r["text"]
    )
    assert "items" not in r and len(calls) == 3
    readings.lines[0].account = "Invented"
    r, _, reads = await run(text, readings)
    assert r["kind"] == "clarify" and not reads


async def test_multiplicity_all_present_one_missing_or_incomplete_day():
    text = "8 Dec\nTea – ₹11 (Cedar CC)\nTea – ₹11 (Cedar CC)"
    old = entry("tea", 11, CARD)
    r, _, _ = await run(text, classification(2), posted=[old])
    assert len(r["items"]) == 1 and r["items"][0]["comparison"] == "missing"
    r, _, _ = await run(text, classification(2), posted=[old, old])
    assert r["kind"] == "answer" and "2 already recorded; 0 missing" in r["text"]
    r, _, _ = await run(text, classification(2), posted=[old] * 501)
    assert r["kind"] == "clarify" and "items" not in r


async def test_compare_only_does_not_create_drafts_or_guess_an_account():
    text = "8 Dec\nBreakfast – ₹11 (Unknown CC)\nWhich ones are missing?"
    r, _, _ = await run(text, classification(1, "compare_only"))
    assert r["kind"] == "answer" and "1 need a payment account" in r["text"]
    assert "items" not in r and "draft" not in r


async def test_conversational_wrapper_and_unpriced_purchase_are_not_the_same():
    msg = "Hey, did I miss anything from this outing?\n8 Dec\nSupper – ₹18 (Cedar CC)"
    r, calls, reads = await run(
        msg, Readings(lines=[], whole_list_requests=[1]), classification(1, "compare_only")
    )
    assert r["kind"] == "answer" and reads == [DAY] and len(calls) == 3
    r, _, reads = await run(
        msg.replace("Hey, did I miss anything from this outing?", "Add coffee"), Readings(lines=[])
    )
    assert r["kind"] == "clarify" and "price" in r["text"] and not reads
