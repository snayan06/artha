"""A fictional diary with per-entry dates, repeated prices and optional times."""

from datetime import date

import pytest
from test_expense_reconciliation import BANK, CARD, CATALOG, Model, entry

from artha_api.expense_reconciliation import Fact, Understanding, reconcile
from artha_api.money_agent_routes import itemized_input


def sample(intent="review_missing", clock=True):
    # Interleave dates: reading the first two as section headings is not safe.
    rows = [
        (29, "Tram", "3 May", "Cedar CC", "7:48 PM"),
        (29, "Bag", "3 May", "Cedar CC", ""),
        (81, "Snack", "6 May", "Birch Bank", ""),
        (47, "Ferry", "3 May", "Cedar CC", "7:43 PM"),
        (59, "Picnic", "6 May", "Birch Bank", ""),
    ]
    lines = [
        " — ".join([f"₹{n}", m, d, a] + ([t] if clock and t else [])) for n, m, d, a, t in rows
    ]
    proposal = Understanding(
        intent=intent,
        day="3 May",
        additional_days=["6 May"],
        checks=[],
        question="",
        purchases=[
            Fact(source=f"#{i}", purchase=m, account=a) for i, (_, m, _, a, _) in enumerate(rows, 1)
        ],
    )
    return lines, proposal


async def compare(lines, proposal, today=date(2026, 5, 7)):
    reads = []

    async def ledger(day):
        reads.append(day)
        return (
            [
                dict(entry("Tram", 29, CARD), occurred_at="2026-05-03T14:18:00+00:00"),
                entry("Dock ticket", 47, CARD),
            ]
            if day.day == 3
            else [entry("Picnic", 59, BANK)]
        )

    result = await reconcile("\n\n".join(lines), today, Model([proposal]), CATALOG, ledger)
    return result, reads


@pytest.mark.parametrize("clock", [False, True])
@pytest.mark.parametrize("intent", ["compare_only", "review_missing"])
async def test_inline_dates_check_each_posted_payment_once(clock, intent):
    lines, proposal = sample(intent, clock)
    assert itemized_input("\n".join(lines))
    reply, reads = await compare(lines, proposal)
    assert sorted(reads) == [date(2026, 5, 3), date(2026, 5, 6)]
    assert "2 already recorded; 2 missing; 1 possible" in reply["text"]
    if intent == "compare_only":
        assert reply["kind"] == "answer" and "items" not in reply
        return
    bag, snack, ferry = reply["items"]
    assert [bag["comparison"], snack["comparison"], ferry["comparison"]] == [
        "missing",
        "missing",
        "possible",
    ]
    assert snack["draft"]["occurred_on"] == "2026-05-06"
    assert ferry["text"] == lines[3] and ferry["draft"]["amount_paise"] == 4700
    assert ferry["draft"].get("occurred_time") == ("19:43" if clock else None)


@pytest.mark.parametrize("error", ["future", "invalid clock", "second price", "omitted row"])
async def test_unverified_or_future_rows_never_create_partial_drafts(error):
    lines, proposal = sample()
    if error == "invalid clock":
        lines[0] = lines[0].replace("7:48 PM", "19:78 PM")
    elif error == "second price":
        lines[0] = lines[0].replace("₹29", "₹29 or ₹33")
    elif error == "omitted row":
        proposal.purchases.pop()
    reply, reads = await compare(lines, proposal, date(2026, 5, 4 if error == "future" else 7))
    assert not reads and reply["kind"] == "clarify" and "items" not in reply


@pytest.mark.parametrize(
    ("later", "status"), [("", "possible"), (" — 19:48", "possible"), (" — 8:15 PM", "missing")]
)
async def test_two_visits_are_not_discarded_and_an_unknown_time_is_not_proof(later, status):
    lines, proposal = sample()
    lines[0] = lines[0].replace("Tram", "Locker")
    lines[1] = lines[1].replace("Bag", "locker") + later
    proposal.purchases[0].purchase = "Locker"
    proposal.purchases[1].purchase = "locker"

    async def empty(_day):
        return []

    result = await reconcile("\n".join(lines), date(2026, 5, 7), Model([proposal]), CATALOG, empty)
    a, b = result["items"][:2]
    assert a["comparison"] == "missing" and b["comparison"] == status
    assert ("more than once" in result["text"]) == (status == "possible")


async def test_one_posted_payment_does_not_silently_absorb_two_pasted_rows():
    lines, proposal = sample()
    lines[1] = lines[1].replace("Bag", "tram")
    proposal.purchases[1].purchase = "tram"
    reply, _ = await compare(lines, proposal)
    assert reply["items"][0]["comparison"] == "possible"
    assert reply["items"][0]["draft"]["description"] == "tram"


async def test_same_saved_amount_at_a_different_time_still_offers_review():
    lines, proposal = sample()
    lines[0] = lines[0].replace("7:48 PM", "8:12 PM")
    reply, _ = await compare(lines, proposal)
    assert reply["items"][0]["draft"]["description"] == "Tram"
    assert reply["items"][0]["comparison"] == "possible"
