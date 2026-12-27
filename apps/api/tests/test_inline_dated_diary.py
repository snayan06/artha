"""A fictional diary with per-entry dates, repeated prices and optional times."""

from datetime import date

import pytest
from test_expense_reconciliation import BANK, CARD, CATALOG, Model, entry

from artha_api.expense_reconciliation import Fact, Understanding, purchase_category, reconcile
from artha_api.money_agent_routes import itemized_input
from artha_api.schemas import CaptureContextResponse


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
        assert "Similar entry already in ledger: Dock ticket · ₹47" in reply["text"]
        return
    bag, snack, ferry = reply["items"]
    assert [bag["comparison"], snack["comparison"], ferry["comparison"]] == [
        "missing",
        "missing",
        "possible",
    ]
    assert snack["draft"]["occurred_on"] == "2026-05-06"
    assert "match_context" not in bag and "match_context" not in snack
    assert ferry["match_context"] == (
        "Similar entry already in ledger: Dock ticket · ₹47 · 03 May 2026 · "
        "time not recorded · Cedar Rewards"
    )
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
    if status == "possible":
        assert b["match_context"] == (
            "Also in this list: Locker · ₹29 · 03 May 2026 · 19:48 IST · Cedar Rewards"
        )
    else:
        assert "match_context" not in b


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
    assert "19:48 IST" in reply["items"][0]["match_context"]
    assert reply["items"][0]["draft"]["occurred_time"] == "20:12"


async def test_untimed_first_visit_stays_visible_when_later_time_matches_ledger():
    lines, proposal = sample()
    lines[0] = lines[0].removesuffix(" — 7:48 PM")
    lines[1] = lines[1].replace("Bag", "Tram") + " — 7:48 PM"
    proposal.purchases[1].purchase = "Tram"
    reply, _ = await compare(lines, proposal)
    untimed = reply["items"][0]
    assert untimed["comparison"] == "possible" and "occurred_time" not in untimed["draft"]
    assert untimed["match_context"].startswith("Also in this list: Tram")
    assert "19:48 IST" in untimed["match_context"]


async def test_ledger_evidence_uses_actual_other_account_and_noon_placeholder_is_not_a_time():
    lines, proposal = sample()

    async def read(day):
        if day.day == 3:
            return [dict(entry("Tram", 29, BANK), occurred_at="2026-05-03T12:00:00Z")]
        return []

    reply = await reconcile("\n".join(lines), date(2026, 5, 7), Model([proposal]), CATALOG, read)
    tram = reply["items"][0]
    assert tram["comparison"] == "possible" and tram["draft"]["account_id"] == CARD
    assert tram["match_context"] == (
        "Similar entry already in ledger: Tram · ₹29 · 03 May 2026 · time not recorded · Birch Bank"
    )


@pytest.mark.parametrize(
    ("merchant", "catalogue", "expected"),
    [
        ("Station parking", ["Transport", "Fuel"], "Transport"),
        ("Parking fee", ["Transport", "Parking"], None),
        ("Petrol", ["Fuel"], "Fuel"),
        ("Diesel", ["Petrol"], None),
        ("Car fuel", ["Food & Dining", "Transportation"], "Transportation"),
        ("Petrol pump", ["Transport", "Fuel"], None),
        ("Fuel", ["Dining"], None),
        ("Parking cafe", ["Transport"], None),
        ("Parking fine", ["Transport"], None),
        ("Petrol station snack", ["Transport"], None),
    ],
)
def test_transport_suggestions_require_a_clear_item_and_one_catalogue_choice(
    merchant, catalogue, expected
):
    assert purchase_category("₹50 — " + merchant, None, catalogue, merchant=merchant) == expected


async def test_review_uses_expense_categories_only_and_respects_a_written_category():
    lines = [
        "3 May",
        "Parking — ₹50 (Cedar CC)",
        "Petrol — ₹70 (Work costs | Cedar CC)",
        "Car fuel — ₹60 (Holiday | Cedar CC)",
        "Coffee — ₹20 (Fuel Bank)",
    ]
    parsed = Understanding(
        intent="review_missing",
        day="3 May",
        checks=[],
        question="",
        purchases=[
            Fact(source=f"#{i + 2}", purchase=m, account="Fuel Bank" if i == 3 else "Cedar CC")
            for i, m in enumerate(["Parking", "Petrol", "Car fuel", "Coffee"])
        ],
    )
    ctx = CaptureContextResponse.model_validate(
        {
            **CATALOG.model_dump(),
            "categories": [
                {"id": "a", "name": "Transport", "kind": "expense"},
                {"id": "b", "name": "Work costs", "kind": "both"},
                {"id": "c", "name": "Fuel", "kind": "income"},
            ],
        }
    )

    async def empty(day):
        assert day == date(2026, 5, 3)
        return []

    reply = await reconcile("\n".join(lines), date(2026, 5, 7), Model([parsed]), ctx, empty)
    assert [i["draft"]["category"] for i in reply["items"]] == [
        "Transport",
        "Work costs",
        None,
        None,
    ]
