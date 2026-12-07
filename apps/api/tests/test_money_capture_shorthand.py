"""Fictional, provider-free contracts for grounding the model's proposed diary entry."""

from datetime import date
from uuid import UUID

import pytest

from artha_api.money_agent import Draft, checked_draft

BANK = UUID(int=10)
CARD = UUID(int=11)
SECOND = UUID(int=12)
TODAY = date(2026, 12, 7)


def candidate(amount=90_00, day=TODAY, account=None, **kwargs):
    return Draft(
        kind="expense",
        description="Snack",
        amount_paise=amount,
        occurred_on=day,
        account_id=account,
        **kwargs,
    )


@pytest.mark.parametrize(
    "note,today,correct",
    [
        ("6th Dec: 90 snacks", TODAY, date(2026, 12, 6)),
        ("90 snacks on December 6th", TODAY, date(2026, 12, 6)),
        ("90 snacks on 6 December 2025", TODAY, date(2025, 12, 6)),
        ("90 snacks on Dec 6, 2025", TODAY, date(2025, 12, 6)),
        ("90 snacks on 3rd Sept", TODAY, date(2026, 9, 3)),
        ("90 snacks on 31st Dec", date(2027, 1, 2), date(2026, 12, 31)),
        ("90 snacks on 29th February 2024", TODAY, date(2024, 2, 29)),
    ],
)
def test_explicit_date_must_match_the_proposed_date(note, today, correct):
    checked = checked_draft(candidate(day=correct), note, {}, {}, today)
    assert checked and checked.occurred_on == correct
    assert checked_draft(candidate(day=today), note, {}, {}, today) is None


@pytest.mark.parametrize(
    "anchor",
    [
        "8th Dec",
        "December 9, 2027",
        "31st Nov",
        "29th Feb 2025",
        "30th Foo",
        "11st Dec",
        "13/10/2026",
        "6th Dec yesterday",
        "6th Dec or 5th Dec",
        "tomorrow",
        "next month",
        "next 6th Dec",
        "after yesterday",
        "in two days",
        "Friday",
        "2026-13-01",
    ],
)
def test_invalid_future_ambiguous_dates_do_not_fall_back_to_today(anchor):
    assert checked_draft(candidate(), "90 snacks on " + anchor, {}, {}, TODAY) is None


@pytest.mark.parametrize(
    "note,paise",
    [
        ("bakery 79 + 84", 16_300),
        ("bakery ₹20.10+₹15.05", 3_515),
        ("bakery 0.10 + 0.20", 30),
        ("bakery ₹1,250.25 + 20", 127_025),
    ],
)
def test_only_verifies_exact_integer_paise_sum(note, paise):
    assert checked_draft(candidate(paise), note, {}, {}, TODAY)
    assert checked_draft(candidate(paise + 1), note, {}, {}, TODAY) is None


@pytest.mark.parametrize(
    "note",
    [
        "bakery 35 tea 55",
        "bakery 35 tea + 55",
        "bakery 35 or 55",
        "bakery 35++55",
        "bakery +35+55",
        "bakery 35+55+",
        "bakery 35 +\n55",
        "bakery 35+55x",
        "bakery 35.000+55",
        "bakery -35+55",
        "bakery -₹35+55",
        "bakery 35 + 55%",
        "bakery 0+90",
        "bakery 35+55 discount",
        "bakery 35 + 55 each",
        "bakery 3,5 + 55",
        "bakery 35 / 55",
        "bakery 35+55 and fare 40",
        "bakery 35+55 tomorrow",
    ],
)
def test_invalid_or_non_additive_expressions_never_accept_model_total(note):
    assert checked_draft(candidate(), note, {}, {}, TODAY) is None


def test_account_or_date_between_amounts_is_not_an_adjacent_addition():
    assert checked_draft(candidate(), "snacks 35 Cedar + 55", {BANK: "Cedar"}, {}, TODAY) is None
    assert checked_draft(candidate(), "snacks 35 today + 55", {}, {}, TODAY) is None


@pytest.mark.parametrize(
    "note,accounts,proposed,expected",
    [
        ("90 snacks Cedar cc", {BANK: "Cedar Bank", CARD: "Cedar CC"}, CARD, CARD),
        ("90 snacks Cedar cc", {BANK: "Cedar Bank", CARD: "Cedar CC"}, BANK, None),
        ("90 snacks Cedar bank", {BANK: "Cedar Bank", CARD: "Cedar CC"}, BANK, BANK),
        ("90 snacks Cedar bank", {BANK: "Cedar Bank", CARD: "Cedar CC"}, CARD, None),
        ("90 snacks Cedar", {BANK: "Cedar Bank", CARD: "Cedar CC"}, BANK, None),
        ("90 snacks Cedar", {BANK: "Cedar Bank", CARD: "Cedar CC"}, CARD, None),
        ("90 snacks Birch", {BANK: "Birch Savings", CARD: "Cedar CC"}, BANK, BANK),
        ("90 snacks at Birch", {BANK: "Birch Savings"}, BANK, None),
        ("90 snacks Birch cc", {BANK: "Birch Bank", CARD: "Cedar CC"}, BANK, None),
        ("90 snacks cc", {BANK: "Cedar"}, BANK, None),
        ("90 snacks Cedar cc", {CARD: "Cedar", SECOND: "Cedar credit card"}, CARD, None),
        ("90 snacks Cedar cc", {CARD: "Cedar Bank", SECOND: "Cedar"}, SECOND, None),
        ("90 snacks Cedar cc", {CARD: "Cedar Platinum"}, CARD, None),
        ("90 snacks Cedar cc", {CARD: "Cedar"}, None, None),
        ("90 snacks Cedar bank and Pine cc", {BANK: "Cedar", CARD: "Pine"}, CARD, None),
        ("90 snacks Cedar or Birch", {BANK: "Cedar", SECOND: "Birch"}, SECOND, None),
        ("90 snacks cc", {CARD: "My CC"}, CARD, None),
    ],
)
def test_payment_qualifier_only_accepts_matching_unique_proposed_account(
    note, accounts, proposed, expected
):
    day = date(2026, 12, 6)
    checked = checked_draft(
        candidate(day=day, account=proposed),
        note + " on 6th Dec",
        accounts,
        {},
        TODAY,
        credit_card_ids=frozenset({CARD, SECOND}),
        bank_ids=frozenset({BANK}),
    )
    assert checked and checked.account_id == expected


def test_confirmed_source_evidence_cannot_change_amount_date_or_model_choice():
    day = date(2026, 12, 6)
    note = "bakery 30.10 + 15.05 Cedar bank on 6th Dec"
    args = (note, {CARD: "Cedar Valley Bank"}, {}, TODAY)
    kwargs = dict(
        credit_card_ids=frozenset({CARD}),
        purchase_evidence="bakery 1000 via Cedar Valley Bank credit card on 5th Dec",
    )
    checked = checked_draft(candidate(4515, day, CARD), *args, **kwargs)
    assert checked and checked.account_id == CARD and checked.occurred_on == day
    assert checked_draft(candidate(100_000, day, CARD), *args, **kwargs) is None
    assert checked_draft(candidate(4515, TODAY, CARD), *args, **kwargs) is None
    unproposed = checked_draft(candidate(4515, day), *args, **kwargs)
    assert unproposed and unproposed.account_id is None


def test_cc_bill_is_a_transfer_not_an_expense_even_in_abbreviated_notes():
    note = "paid Cedar cc bill 90 from Birch"
    accounts = {BANK: "Birch", CARD: "Cedar"}
    kwargs = dict(credit_card_ids=frozenset({CARD}), bank_ids=frozenset({BANK}))
    assert checked_draft(candidate(), note, accounts, {}, TODAY, **kwargs) is None
    proposed = Draft(
        kind="transfer",
        description="Card bill",
        amount_paise=9000,
        occurred_on=TODAY,
        account_id=BANK,
        to_account_id=CARD,
    )
    verified = checked_draft(proposed, note, accounts, {}, TODAY, **kwargs)
    assert verified and verified.account_id == BANK and verified.to_account_id == CARD
