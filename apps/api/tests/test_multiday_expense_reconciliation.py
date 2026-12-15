"""Fictional recall lists; no personal ledger contents, writes or network in CI."""

from datetime import date

import pytest
from test_expense_reconciliation import BANK, CARD, CATALOG, Model, entry

from artha_api.expense_reconciliation import Checksum, Fact, Remainder, Understanding, reconcile

DATES = [date(2026, 5, n) for n in (4, 6, 8, 9)]
LABELS = (
    "Tram|Tea|Canvas|Museum|Jam|Book|Badge|Metro|Lunch|Gift|Gloves|Kite|Snack|Bread|"
    "Pebbles|Soap|Postcard|Tea|Towel|Lamp|Cocoa|Puzzle|Oranges|Tram|Hat|Figs|Bowls|Rice|Ferry"
).split("|")


def fixture(*, wrong=False, intent="review_missing", note=""):
    lines: list[str] = []
    facts: list[Fact] = []
    checks: list[Checksum] = []
    totals = {"Cedar CC": 0, "Birch": 0}
    i = 0
    for d, count in zip(DATES, (14, 9, 5, 1), strict=True):
        lines.append(f"{d.day} May Expenses")
        for _ in range(count):
            account = "Birch" if i % 3 == 0 else "Cedar CC"
            value = 41 if LABELS[i] == "Tea" else 31 + i * 3
            totals[account] += value
            lines.append(f"• {LABELS[i]} – ₹{value:,} ({account})")
            facts.append(
                Fact(
                    source=f"#{len(lines)}", purchase=LABELS[i], account=account, category="Dining"
                )
            )
            i += 1
    for account, value in totals.items():
        value += (137 if account == "Cedar CC" else 455) if wrong else 0
        lines.append(f"{account}: ₹{value:,}")
        checks.append(Checksum(source=f"#{len(lines)}", account=account))
    if note:
        lines.append(note)
    return "\n".join(lines), Understanding(
        intent=intent,
        day="4 May",
        additional_days=["6 May", "8 May", "9 May"],
        purchases=facts,
        checks=checks,
        question="",
    )


async def evaluate(text, parsed, *, tail=None, posted=None):
    reads = []
    model = Model([parsed] + ([tail] if tail else []))

    async def reader(day):
        reads.append(day)
        return (posted or {}).get(day, [])

    reply = await reconcile(text, date(2026, 6, 1), model, CATALOG, reader)
    assert not model.replies
    return reply, reads


@pytest.mark.parametrize("intent", ["compare_only", "review_missing"])
async def test_four_dates_correct_totals_and_independent_matching(intent):
    text, parsed = fixture(intent=intent)
    reply, reads = await evaluate(
        text,
        parsed,
        posted={
            DATES[0]: [
                entry("Tea", 41, CARD),
                entry("Receipt label differs", 31, BANK),
                entry("Unrelated monthly purchase", 800, CARD),
            ],
            DATES[-1]: [entry("Ferry", 114, CARD)],  # same merchant, amount corrected by one rupee
        },
    )
    assert set(reads) == set(DATES) and len(reads) == 4
    assert (
        "29 purchases" in reply["text"]
        and "1 already recorded; 26 missing; 2 possible" in reply["text"]
    )
    assert "Unrelated" not in str(reply)
    if intent == "compare_only":
        assert reply["kind"] == "answer" and "items" not in reply
    else:
        assert reply["kind"] == "batch_draft"
        assert len(reply["items"]) == 28
        tea = [d for d in reply["items"] if d["draft"]["description"] == "Tea"]
        assert len(tea) == 1 and tea[0]["comparison"] == "missing"
        assert tea[0]["draft"]["occurred_on"] == DATES[1].isoformat()
        assert {x["draft"]["occurred_on"] for x in reply["items"]} == {d.isoformat() for d in DATES}


@pytest.mark.parametrize("intent", ["compare_only", "review_missing"])
async def test_conflicting_footer_compares_partial_recollection_without_any_drafts(intent):
    text, parsed = fixture(wrong=True, intent=intent)
    # Even if the model mistakenly scopes the trailing totals to the final date,
    # the backend checks them against all listed purchases, not that last date.
    for c in parsed.checks:
        c.day = "9 May"
    reply, reads = await evaluate(text, parsed, posted={DATES[0]: [entry("Tea", 41, CARD)]})
    assert "items" not in reply and set(reads) == set(DATES)
    for expected in ["29 purchases", "1 already recorded", "28 missing", "₹137", "₹455", "₹592"]:
        assert expected in reply["text"]
    assert reply["kind"] == ("answer" if intent == "compare_only" else "clarify")


async def test_explicit_choice_to_use_listed_amounts_does_not_promote_readonly():
    for intent in ("compare_only", "review_missing"):
        text, parsed = fixture(wrong=True, intent=intent, note="Use the listed amounts instead")
        r, _ = await evaluate(text, parsed, tail=Remainder(role="use_listed_amounts", question=""))
        assert r["kind"] == ("answer" if intent == "compare_only" else "batch_draft")
        if intent == "review_missing":
            assert len(r["items"]) == 29 and "conflicting totals" in r["text"]


@pytest.mark.parametrize(
    "problem",
    ["missing date", "missing row", "repeated citation", "future date", "overfull ledger read"],
)
async def test_no_partial_list_on_unverified_source_or_incomplete_read(problem):
    text, p = fixture()
    if problem == "missing date":
        p.additional_days.pop()
    elif problem == "missing row":
        p.purchases.pop()
    elif problem == "repeated citation":
        p.purchases[-1] = p.purchases[1]
    elif problem == "future date":
        text = text.replace("9 May Expenses", "9 July Expenses")
        p.additional_days[-1] = "9 July"
    r, reads = await evaluate(text, p, posted={DATES[1]: [entry("Tea", 42, CARD)] * 501})
    assert r["kind"] == "clarify" and "items" not in r
    if problem != "overfull ledger read":
        assert reads == []


async def test_daily_subtotal_and_final_combined_totals_are_not_interchanged():
    text = "4 May\nTea ₹41 Cedar CC\nCedar CC: ₹41\n6 May\nPie ₹25 Cedar CC\nGrand total: ₹66"
    parsed = Understanding(
        intent="compare_only",
        day="4 May",
        additional_days=["6 May"],
        purchases=[
            Fact(source="#2", purchase="Tea", account="Cedar CC"),
            Fact(source="#5", purchase="Pie", account="Cedar CC"),
        ],
        checks=[
            Checksum(source="#3", account="Cedar CC", day="4 May"),
            Checksum(source="#6", account=""),
        ],
        question="",
    )
    r, _ = await evaluate(text, parsed)
    assert r["kind"] == "answer" and "totals differ" not in r["title"]
    assert "totals you supplied match" in r["text"]
    text = text.replace("Grand total: ₹66", "Grand total: ₹67")
    r, _ = await evaluate(text, parsed)
    assert "difference ₹1" in r["text"] and "Cedar CC matches at ₹41" in r["text"]


async def test_cited_account_caption_can_ground_only_one_complete_untouched_footer():
    text, p = fixture(wrong=True)
    for c in p.checks:
        c.source = c.account
    r, reads = await evaluate(text, p)
    assert len(reads) == 4 and "₹592" in r["text"]
    with_extra, reads = await evaluate(text + "\nCedar CC: ₹52", p)
    assert with_extra["kind"] == "clarify" and not reads


async def test_omitted_relative_date_keeps_the_list_out_of_review():
    text, p = fixture()
    text = text.replace("9 May Expenses", "Yesterday")
    p.additional_days.pop()
    r, reads = await evaluate(text, p)
    assert r["kind"] == "clarify" and not reads and "items" not in r
