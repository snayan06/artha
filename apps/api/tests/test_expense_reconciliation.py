from datetime import date
from uuid import UUID

import pytest

from artha_api.expense_reconciliation import Checksum, Fact, Remainder, Understanding, clean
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


def fact(source, label, account):
    return Fact(source=source, purchase=label, account=account, category="Dining")


def understanding(facts, *, intent="review_missing", checks=()):
    return Understanding(
        intent=intent,
        day="8 Dec",
        purchases=facts,
        checks=list(checks),
        question="",
    )


def report():
    lines = [
        f"{label} – ₹{value:,} ({tender})"
        for (label, value), tender in zip(ROWS, TENDERS, strict=True)
    ]
    return understanding(
        [
            fact(line, row[0], tender)
            for line, row, tender in zip(lines, ROWS, TENDERS, strict=True)
        ],
        checks=[
            Checksum(source=s, account=a)
            for s, a in zip(
                TEXT.splitlines()[-4:], ["Cedar CC", "Hazel CC", "Birch", ""], strict=True
            )
        ],
    )


def entry(merchant, amount, account):
    return {"merchant": merchant, "amount_paise": amount * 100, "account_id": account}


async def test_paste_uses_full_model_input_and_only_offers_unmatched_purchases():
    posted = [
        entry("BREAKFAST", 11, CARD),
        entry("Cafe receipt", 11, CARD),
        entry("Tea", 11, BANK),
        entry("Tram", 149, BANK),
    ]
    result, calls, reads = await run(TEXT, report(), posted=posted)
    assert calls[0][1]["message"] == TEXT and calls[1][1]["message"] == clean(TEXT)
    assert [kind for kind, _ in calls] == [Plan, Understanding]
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
        ("Soap", "Card bill"),
        ("Tulips", "Refund"),
        ("₹149", "-₹149"),
        ("8 Dec Expenses", "8 Dec\n9 Dec"),
    ],
)
async def test_discrepancies_do_not_create_partial_drafts(before, after):
    proposal = report()
    for row in [*proposal.purchases, *proposal.checks]:
        row.source = row.source.replace(before, after)
    r, _, reads = await run(TEXT.replace(before, after), proposal)
    assert r["kind"] == "clarify" and "items" not in r and not reads


async def test_plain_speech_uses_literal_model_spans_and_never_invents_a_tender():
    text = "8 Dec\nI spent ₹12 on chai using Birch\nI paid ₹13 for coffee\nJust check"
    readings = understanding(
        [
            fact("I spent ₹12 on chai using Birch", "chai", "Birch"),
            fact("I paid ₹13 for coffee", "coffee", ""),
        ],
        intent="compare_only",
    )
    r, calls, _ = await run(text, readings, Remainder(role="compare_only", question=""))
    assert (
        r["kind"] == "answer"
        and "1 missing" in r["text"]
        and "1 need a payment account" in r["text"]
    )
    assert "items" not in r and calls[-1][1]["unassigned"] == "Just check"
    readings.purchases[0].account = "Invented"
    r, _, reads = await run(text, readings)
    assert r["kind"] == "clarify" and not reads


async def test_multiplicity_all_present_one_missing_or_incomplete_day():
    text = "8 Dec\nTea – ₹11 (Cedar CC)\nTea – ₹11 (Cedar CC)"
    old = entry("tea", 11, CARD)
    proposal = understanding([fact("Tea – ₹11 (Cedar CC)", "Tea", "Cedar CC")] * 2)
    r, _, _ = await run(text, proposal, posted=[old])
    # One stored receipt covers one occurrence. The second might be an accidental
    # repeated paste or a second purchase; keep it visible for the owner's choice.
    assert len(r["items"]) == 1 and r["items"][0]["comparison"] == "possible"
    assert "1 already recorded; 0 missing; 1 possible" in r["text"]
    r, _, _ = await run(text, proposal, posted=[old, old])
    assert r["kind"] == "answer" and "2 already recorded; 0 missing" in r["text"]
    r, _, _ = await run(text, proposal, posted=[old] * 501)
    assert r["kind"] == "clarify" and "items" not in r


async def test_compare_only_does_not_create_drafts_or_guess_an_account():
    text = "8 Dec\nBreakfast – ₹11 (Unknown CC)\nWhich ones are missing?"
    r, _, _ = await run(
        text,
        understanding(
            [fact("Breakfast – ₹11 (Unknown CC)", "Breakfast", "Unknown CC")],
            intent="compare_only",
        ),
        Remainder(role="compare_only", question=""),
    )
    assert r["kind"] == "answer" and "1 need a payment account" in r["text"]
    assert "items" not in r and "draft" not in r


async def test_conversational_wrapper_and_unpriced_purchase_are_not_the_same():
    msg = "Hey, did I miss anything from this outing?\n8 Dec\nSupper – ₹18 (Cedar CC)"
    r, calls, reads = await run(
        msg,
        understanding(
            [fact("Supper – ₹18 (Cedar CC)", "Supper", "Cedar CC")],
            intent="compare_only",
        ),
        Remainder(role="compare_only", question=""),
    )
    assert r["kind"] == "answer" and reads == [DAY] and len(calls) == 3
    r, _, reads = await run(
        msg.replace("Hey, did I miss anything from this outing?", "Add coffee"),
        understanding([fact("Supper – ₹18 (Cedar CC)", "Supper", "Cedar CC")]),
        Remainder(role="needs_review", question="What did the coffee cost?"),
    )
    assert r["kind"] == "clarify" and "coffee" in r["text"] and not reads


async def test_prose_needs_no_heading_bullets_or_footer_and_model_can_ask_a_question():
    msg = (
        "On 8 Dec I paid ₹12 for soup using Birch and ₹18 for flowers on Cedar CC. "
        "Did I miss either?"
    )
    p = understanding(
        [
            fact("I paid ₹12 for soup using Birch", "soup", "Birch"),
            fact("₹18 for flowers on Cedar CC", "flowers", "Cedar CC"),
        ],
        intent="compare_only",
    )
    r, _, _ = await run(msg, p, Remainder(role="compare_only", question=""),
                        posted=[entry("Soup", 12, BANK)])
    assert r["kind"] == "answer" and "1 already recorded; 1 missing" in r["text"]
    p.intent = "clarify"
    p.question = "Was the second amount a purchase or a refund?"
    r, _, reads = await run(msg, p)
    assert r["text"] == p.question and not reads


@pytest.mark.parametrize(
    ("suffix", "intent", "kind"),
    [("", "review_missing", "batch_draft"), ("pls check and add", "review_missing", "batch_draft"),
     ("just check", "compare_only", "answer")],
)
async def test_over_capacity_model_batch_reinterprets_complete_message(suffix, intent, kind):
    parsed = report()
    parsed.intent = intent
    remainder = [Remainder(role="compare_only" if intent == "compare_only" else "same_request",
                           question="")] if suffix else []
    msg = TEXT + ("\n" + suffix if suffix else "")
    result, calls, reads = await run(msg, parsed, *remainder, action="prepare_batch",
                                     posted=[entry("BREAKFAST", 11, CARD)])
    assert [m for m, _ in calls] == [Plan, Understanding] + ([Remainder] if suffix else [])
    assert calls[1][1]["message"] == clean(msg) and reads == [DAY]
    assert result["kind"] == kind and "1 already recorded" in result["text"]
    assert len(result.get("items", [])) == (13 if kind == "batch_draft" else 0)


async def test_layout_cannot_override_the_models_choice_of_tool():
    m = Model([Plan(action="explain", topic="budget")])

    async def deny(*args):
        pytest.fail("Must not run the reconciliation tool based on visible formatting")

    results = [
        data
        async for _, data in run_with_tools(
            AgentRequest(turn_id=UUID(int=42), message=TEXT),
            m,
            today=TODAY,
            load_context=deny,
            read_day=deny,
            load_overview=deny,
        )
    ]
    assert results[-1]["kind"] == "answer" and len(m.calls) == 1


async def test_short_literal_citations_can_be_grounded_without_dropping_another_purchase():
    proposal = understanding(
        [fact("₹12", "Breakfast", "Cedar CC")],
        checks=[Checksum(source="₹12", account="Cedar CC"), Checksum(source="₹12", account="")],
    )
    msg = "8 Dec\nBreakfast ₹12 (Cedar CC)\nCedar CC: ₹12\nGrand total: ₹12"
    r, _, _ = await run(msg, proposal)
    assert r["kind"] == "batch_draft" and len(r["items"]) == 1
    r, _, reads = await run(
        msg.replace("Cedar CC: ₹12", "another meal ₹12; Cedar CC: ₹12"), proposal
    )
    assert r["kind"] == "clarify" and not reads


async def test_disputed_grand_total_explains_both_numbers_even_if_model_mislabels_tender():
    p = understanding([fact("#2", "Bread", "Birch")], checks=[Checksum(source="#3", account="₹32")])
    r, _, reads = await run("8 Dec\nBread ₹30 (Birch)\nGrand total: ₹32", p)
    assert r["kind"] == "clarify" and "list says ₹32, but I found ₹30" in r["text"]
    assert reads == [DAY] and "1 missing" in r["text"] and "items" not in r
