"""Fictional journal entries; model proposes, backend verifies, no writes or real accounts."""

from datetime import date

import pytest
from test_expense_reconciliation import BANK, CARD, CATALOG, Model

from artha_api.expense_reconciliation import (
    Checksum,
    Fact,
    NotDiary,
    ReportIssue,
    Understanding,
    literal_amount,
    purchase_category,
    reconcile,
    resolve,
)
from artha_api.schemas import CaptureContextResponse

DAY = date(2026, 6, 9)
CAT = CaptureContextResponse.model_validate(
    {
        **CATALOG.model_dump(),
        "categories": [
            {"id": "a", "name": "Groceries", "kind": "expense"},
            {"id": "b", "name": "Food & Dining", "kind": "expense"},
            {"id": "c", "name": "Other Income", "kind": "income"},
        ],
    }
)


def mixed():
    shops = ["Bread", "Flour", "Cocoa", "Ginger", "Soap", "Spice", "Limes", "Cafe 27", "Diner"]
    prices = [12, 8, 14, 17, 16, 5, 21, 48, 9]
    accounts = ["Birch / UPI" if i in (1, 6, 7) else "Cedar CC / RuPay" for i in range(9)]
    lines = ["Today"]
    facts = []
    for i, (shop, price, account) in enumerate(zip(shops, prices, accounts, strict=True)):
        label = "Food" if i > 6 else "Grocery"
        lines.append(f"• {shop} – ₹{price} ({label} | {account})")
        facts.append(
            Fact(
                source=f"#{i + 2}",
                purchase=shop,
                account=account,
                category="Food & Dining" if label == "Food" else "Groceries",
            )
        )
    lines += [
        "• Fiction Rail – ₹155 (Refund | Birch / UPI)",
        "Cedar CC: ₹73",
        "Birch: ₹77",
        "Total spending: ₹150",
        "Refund: ₹155",
    ]
    facts.append(
        Fact(
            source="#11",
            purchase="Fiction Rail",
            account="Birch / UPI",
            kind="refund",
            category="Salary",
        )
    )  # The model cannot pick a salary category for a refund.
    checks = [
        Checksum(source=f"#{12 + i}", account=a)
        for i, a in enumerate(("Cedar CC", "Birch", "", "Refund"))
    ]
    return "\n".join(lines), Understanding(
        intent="review_missing", day="Today", question="", purchases=facts, checks=checks
    )


async def replay(text, proposal, posted=()):
    async def day(d):
        assert d == DAY
        return list(posted)

    model = Model([proposal])
    reply = await reconcile(text, DAY, model, CAT, day)
    assert not model.replies
    return reply


async def test_nine_purchases_one_received_refund_and_footers_are_not_extra_money():
    text, u = mixed()
    r = await replay(text, u)
    assert "9 purchases · ₹150; 1 incoming refund · ₹155" in r["text"]
    assert "totals you supplied match" in r["text"] and "10 missing" in r["text"]
    ds = [i["draft"] for i in r["items"]]
    assert len(ds) == 10
    assert all(d["occurred_on"] == DAY.isoformat() for d in ds)
    assert all(d["kind"] == "expense" for d in ds[:-1])
    assert sum(d["amount_paise"] for d in ds[:-1] if d["account_id"] == BANK) == 7700
    assert sum(d["amount_paise"] for d in ds[:-1] if d["account_id"] == CARD) == 7300
    cafe = ds[7]
    assert (cafe["description"], cafe["amount_paise"], cafe["category"]) == (
        "Cafe 27",
        4800,
        "Food & Dining",
    )
    refund = ds[-1]
    assert (
        refund["kind"],
        refund["account_id"],
        refund["category"],
        refund["description"],
        refund["amount_paise"],
    ) == ("income", BANK, "Other Income", "Refund from Fiction Rail", 15500)


async def test_bare_model_line_numbers_require_independent_original_evidence():
    text, proposal = mixed()
    for part in [*proposal.purchases, *proposal.checks]:
        part.source = part.source.removeprefix("#")
    assert (await replay(text, proposal))["kind"] == "batch_draft"
    proposal.purchases[0].source = "3"  # Different merchant and payment account.
    assert (await replay(text, proposal))["kind"] == "clarify"


async def test_echoed_numbered_receipt_line_may_omit_bullet_but_not_change_price():
    text, proposal = mixed()
    echoed = text.splitlines()[1].lstrip("• ")
    proposal.purchases[0].source = "#2 " + echoed
    assert (await replay(text, proposal))["kind"] == "batch_draft"
    proposal.purchases[0].source = "#2 " + echoed.replace("₹12", "₹13")
    assert (await replay(text, proposal))["kind"] == "clarify"


async def test_delimited_merchant_name_preserved_if_model_shortens_it():
    text, proposal = mixed()
    proposal.purchases[-1].purchase = "Rail"
    r = await replay(text, proposal)
    assert r["items"][-1]["draft"]["description"] == "Refund from Fiction Rail"


def test_explicit_category_is_not_overridden_by_a_model_guess():
    names = ["Groceries", "Food & Dining", "Transport"]
    assert purchase_category("Roti ₹25 (FOOD | Birch)", "Transport", names) == "Food & Dining"
    assert purchase_category("Bread ₹29 (grocery | Birch)", "Transport", names) == "Groceries"
    assert purchase_category("Roti ₹25 (Food | Birch)", "Transport", [*names, "Food"]) == "Food"
    assert purchase_category("Roti ₹25 (restaurant | Birch)", "Transport", [*names, "Food"]) is None
    assert purchase_category("Roti ₹25 (Work trip | Birch)", "Transport", names) is None
    assert purchase_category("Roti ₹25", "Food & Dining", names) == "Food & Dining"


async def test_misclassified_trailing_subtotals_never_become_transactions():
    text, proposal = mixed()
    for i, footer in enumerate(("Cedar CC", "Birch", "Total spending", "Refund")):
        proposal.purchases.append(Fact(source=f"#{12 + i}", account="", purchase=footer))
    proposal.checks = []
    result = await replay(text, proposal)
    assert result["kind"] == "batch_draft" and len(result["items"]) == 10
    assert "totals you supplied match" in result["text"]
    changed = text.replace("Cedar CC: ₹73", "Cedar CC: ₹93")
    assert (await replay(changed, proposal))["kind"] == "clarify"
    unknown = text.replace("Cedar CC: ₹73", "Flowers: ₹73")
    assert (await replay(unknown, proposal))["kind"] == "clarify"


async def test_different_intent_defers_only_in_probe_mode_without_reading_day():
    text, proposal = mixed()
    proposal.intent = "other"

    async def no_day(_):
        pytest.fail("A dashboard or budget question must not be compared against a diary.")

    with pytest.raises(NotDiary):
        await reconcile(text, DAY, Model([proposal]), CAT, no_day, probe=True)
    assert (await reconcile(text, DAY, Model([proposal]), CAT, no_day))["kind"] == "clarify"


async def test_compare_against_matching_direction_and_ambiguous_label():
    text, u = mixed()
    p = {"merchant": "Refund from Fiction Rail", "amount_paise": 15500, "account_id": BANK}
    for direction, merchant, expected in (
        ("expense", p["merchant"], "missing"),
        ("income", "Salary deposit", "missing"),
        ("income", "Travel fare refund", "possible"),
        ("income", p["merchant"], "already recorded"),
    ):
        # A purchase cannot absorb a credit, even when amount, date, account and label match.
        r = await replay(text, u, [{**p, "direction": direction, "merchant": merchant}])
        refund = [x for x in r["items"] if x["draft"]["kind"] == "income"]
        if expected == "already recorded":
            assert not refund and "1 already recorded" in r["text"]
        else:
            assert len(refund) == 1 and refund[0]["comparison"] == expected
    u.intent = "compare_only"
    result = await replay(text, u)
    assert result["kind"] == "answer" and "items" not in result


@pytest.mark.parametrize(
    "status",
    [
        "Pending refund",
        "Refund expected",
        "Refused refund",
        "Refund requested",
        "I refunded them",
        "They received a refund I issued",
        "Refund not received",
        "Refund processing",
        "Cashback",
        "Refund reversed",
    ],
)
async def test_unreceived_outgoing_or_unsupported_credit_not_posted_as_refund(status):
    text, u = mixed()
    r = await replay(text.replace("(Refund |", f"({status} |"), u)
    assert r["kind"] == "clarify" and "items" not in r


async def test_untrusted_model_cannot_hide_a_refund_as_a_footer_or_expense():
    text, u = mixed()
    u.purchases[-1].kind = "expense"
    assert (await replay(text, u))["kind"] == "clarify"
    u.purchases.pop()
    u.checks.insert(0, Checksum(source="#11", account="Birch"))
    assert (await replay(text, u))["kind"] == "clarify"
    u.checks.pop(0)
    assert (await replay(text, u))["kind"] == "clarify"


async def test_refund_footer_is_checked_independently_of_spending():
    text, u = mixed()
    r = await replay(text.replace("Refund: ₹155", "Refund: ₹159"), u)
    assert r["kind"] == "clarify" and "items" not in r
    assert "Refund total: the list says ₹159, but I found ₹155" in r["text"]
    assert "Total spending matches at ₹150" in r["text"]


def test_merchant_digits_and_rails_do_not_hide_amounts_or_ambiguous_accounts():
    assert literal_amount("• Cafe 27 – ₹48 (Food | Birch)", "Cafe 27") == 4800
    with pytest.raises(ReportIssue):
        literal_amount("Cafe 27 – ₹48 + ₹12", "Cafe 27")
    with pytest.raises(ReportIssue):
        literal_amount("Tea ₹48 + 12", "Tea")
    assert resolve("Cedar CC / RuPay", CAT) == CARD
    assert resolve("Birch / UPI", CAT) == BANK
    assert resolve("RuPay", CAT) is None and resolve("Unknown CC / RuPay", CAT) is None
