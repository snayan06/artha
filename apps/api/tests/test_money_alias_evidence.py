"""Fictional owner-scoped receipt evidence; no database, model, or external credentials."""

from datetime import date
from uuid import UUID

import pytest
from fastapi import HTTPException

from artha_api.auth import AuthContext
from artha_api.money_agent import Draft, checked_draft
from artha_api.money_alias_evidence import evidence_message, load_aliases
from artha_api.schemas import CaptureContextResponse

OWNER, HOUSE, CARD, BANK = (UUID(int=i) for i in range(1, 5))
AUTH = AuthContext(str(OWNER))
NAMES = {CARD: "Cedar Valley Bank", BANK: "Birch Savings"}
CARDS = frozenset({CARD})


def context(names=None, cards=CARDS):
    return CaptureContextResponse.model_validate(
        {
            "accounts": [
                {"id": str(key), "name": name, "kind": "credit_card" if key in cards else "bank"}
                for key, name in (names or NAMES).items()
            ],
            "categories": [],
        }
    )


def example(number, text, account=CARD):
    receipt = str(UUID(int=number + 1000))
    return (
        dict(
            owner_id=str(OWNER),
            household_id=str(HOUSE),
            status="confirmed",
            text=text,
            receipt_id=receipt,
            kind="expense",
            source=str(account),
        ),
        dict(
            id=receipt,
            household_id=str(HOUSE),
            created_by=str(OWNER),
            status="posted",
            direction="expense",
            account_id=str(account),
        ),
    )


class LedgerReads:
    def __init__(self, *examples):
        self.messages = [example[0] for example in examples]
        self.transactions = [example[1] for example in examples]
        self.calls = []

    async def request(self, method, path, *, params):
        assert method == "GET"
        self.calls.append((path, params))
        if path == "money_chat_messages":
            assert params["owner_id"] == f"eq.{OWNER}"
            assert params["status"] == "eq.confirmed" and params["draft->>kind"] == "eq.expense"
            assert params["receipt_id"] == "not.is.null"
            assert not any(key in params["select"] for key in ("reply", "amount", "balance"))
            return self.messages
        assert path == "transactions"
        assert params["created_by"] == f"eq.{OWNER}" and params["direction"] == "eq.expense"
        assert params["status"] == "eq.posted"
        assert not any(key in params["select"] for key in ("merchant", "note", "balance", "amount"))
        # Respect the requested receipts, simulating RLS-filtered PostgREST.
        ids = params["id"].removeprefix("in.(").removesuffix(")").split(",")
        return [t for t in self.transactions if t["id"] in ids]


@pytest.mark.parametrize("alias", ["cedar cc", "cedar bank", "cedar credit card"])
async def test_two_distinct_confirmations_support_only_the_current_phrase(alias):
    first = example(1, "192 meal at Fictional Catering paid via " + alias)
    second = example(2, "13 stationery " + alias.upper())
    db = LedgerReads(first, second, example(3, "24 supplies via birch bank", BANK))
    message = "6th Jan 2020 coffee 12.25 + 7 via " + alias.replace(" ", "  ").upper()
    aliases = await load_aliases(db, AUTH, context(), message)
    assert aliases == {alias: CARD}
    assert len(db.calls) == 2 and "Fictional" not in str(db.calls) and "cedar" not in str(db.calls)
    assert evidence_message(message, CARD, aliases, NAMES, CARDS) == (
        "6th Jan 2020 coffee 12.25 + 7 via Cedar Valley Bank credit card"
    )
    for proposed in (None, BANK):
        assert evidence_message(message, proposed, aliases, NAMES, CARDS) == message
    original = Draft(
        kind="expense",
        account_id=CARD,
        amount_paise=1925,
        occurred_on=date(2020, 1, 6),
        description="Coffee",
        category="Dining",
    )
    accepted = checked_draft(
        original,
        message,
        NAMES,
        {"Dining": "expense"},
        date(2020, 1, 8),
        credit_card_ids=CARDS,
        bank_ids=frozenset({BANK}),
        purchase_evidence=evidence_message(
            message,
            original.account_id,
            aliases,
            NAMES,
            CARDS,
        ),
    )
    assert accepted and accepted.account_id == CARD and accepted.amount_paise == 1925
    assert accepted.occurred_on == date(2020, 1, 6)


async def test_mixed_batch_checks_current_phrases_once_without_pooling_evidence():
    first = example(1, "192 meal cedar cc")
    second = example(2, "13 stationery cedar cc")
    third = example(3, "85 rs bauble cedar bank")
    fourth = example(4, "91 rs pastry cedar bank")
    other = example(5, "22 cup via birch bank", BANK)
    note = (
        "2nd January 2020\n"
        "20 snacks cedar cc\n"
        "11 rs tea cedar bank\n"
        "42 juice cedar bank\n"
        "32 pastry birch bank\n"
        "19 food at the Cedar Bank"
    )
    db = LedgerReads(first, second, third, fourth, other)
    aliases = await load_aliases(db, AUTH, context(), note)
    assert aliases == {"cedar cc": CARD, "cedar bank": CARD}
    assert len(db.calls) == 2
    assert evidence_message(note, CARD, aliases, NAMES, CARDS) == note
    merchant = note.splitlines()[-1]
    assert evidence_message(merchant, CARD, aliases, NAMES, CARDS) == merchant
    # One contrary posted receipt invalidates *that exact phrase*, not both.
    db = LedgerReads(first, second, third, fourth, example(6, "12 tea cedar bank", BANK))
    assert await load_aliases(db, AUTH, context(), note) == {"cedar cc": CARD}
    assert len(db.calls) == 2


async def test_does_not_treat_multi_line_alternative_as_two_independent_purchases():
    db = LedgerReads()
    assert not await load_aliases(db, AUTH, context(), "23 lunch cedar cc\nor cash")
    assert not db.calls


async def test_bank_uses_its_own_alias_and_does_not_become_a_credit_card():
    names = {BANK: "Birch Meadow Bank"}
    db = LedgerReads(example(4, "80 lunch birch bank", BANK), example(5, "70 tea birch bank", BANK))
    msg = "44 juice birch bank se"
    aliases = await load_aliases(db, AUTH, context(names), msg)
    assert aliases == {"birch bank": BANK}
    assert evidence_message(msg, BANK, aliases, names, CARDS) == "44 juice Birch Meadow Bank se"


@pytest.mark.parametrize(
    "msg",
    [
        "70 lunch at cedar bank",
        "70 lunch at the cedar bank",
        "70 lunch at cedar",
        "70 lunch at Cedar, paid by credit card",
        "70 lunch at Cedar cc or cash",
        "70 lunch from Birch via Cedar cc",
        "70 lunch via cedar bank and birch",
        "70 paid via cedar cc and cash",
        "70 lunch cash or cedar cc",
        "70 lunch via cedar cc via pine",
        "70 lunch cedar cc / birch",
        "70 lunch cedar cc 88",
        "which purchase of 70 came from cedar cc",
        "70 lunch cedar cc?",
        "70 lunch settled with foreign cash via cedar cc",
        "70 lunch from Cedar Bank Road",
        "70 for a Cedar cc holder",
        "paid 70 cedar cc bill",
        "planned 70, not cedar bank",
        "70 lunch via cedar bank using my wallet",
        "70 lunch via cedar cc from Birch",
        "70 seat by Pine via Cedar bank",
        "70 lunch on my cedar cc or 70 on birch",
        "80 tea wasn't cedar cc",
        "80 tea with gift voucher, cedar cc",
    ],
)
async def test_non_tender_ambiguous_or_question_does_not_touch_history(msg):
    db = LedgerReads()
    aliases = {"cedar cc": CARD, "cedar bank": CARD}
    assert await load_aliases(db, AUTH, context(), msg) == {} and not db.calls
    assert evidence_message(msg, CARD, aliases, NAMES, CARDS) == msg


@pytest.mark.parametrize("extra_label", ["Cedar", "Cedar Bank", "My Cedar Rewards", "Cedar Cash"])
async def test_new_competitor_blocks_even_otherwise_verified_history(extra_label):
    names = {**NAMES, UUID(int=100): extra_label}
    db = LedgerReads(example(1, "100 tea cedar cc"), example(2, "120 meal cedar cc"))
    msg = "45.84 ferry cedar cc"
    assert await load_aliases(db, AUTH, context(names), msg) == {} and not db.calls
    assert evidence_message(msg, CARD, {"cedar cc": CARD}, names, CARDS) == msg


@pytest.mark.parametrize(
    "names,alias,cards",
    [
        (NAMES, "cedar cc", frozenset()),
        ({CARD: "Cedar 771 Bank"}, "cedar cc", CARDS),
        ({CARD: "Cedar Platinum"}, "cedar bank", CARDS),
    ],
)
async def test_never_add_numbers_or_reinterpret_an_unqualified_account_kind(names, alias, cards):
    msg = "80 ferry " + alias
    db = LedgerReads()
    assert await load_aliases(db, AUTH, context(names, cards), msg) == {} and not db.calls
    assert evidence_message(msg, CARD, {alias: CARD}, names, cards) == msg


@pytest.mark.parametrize(
    "fault",
    [
        "one",
        "same-receipt",
        "different-alias",
        "merchant-history",
        "prior-conflict",
        "archived-account-conflict",
        "voided",
        "removed",
        "other-owner-message",
        "other-owner-receipt",
        "other-household-receipt",
        "different-account",
        "pending-message",
        "income-receipt",
        "malformed",
        "truncated",
    ],
)
async def test_weak_conflicting_or_mismatched_evidence_is_never_used(fault):
    first, second = example(11, "44.50 juice cedar cc"), example(12, "70 tea cedar cc")
    db = LedgerReads(first, second)
    if fault == "one":
        db.messages.pop()
    elif fault == "same-receipt":
        second[0]["receipt_id"] = first[0]["receipt_id"]
    elif fault == "different-alias":
        second[0]["text"] = "70 tea cedar bank"
    elif fault == "merchant-history":
        second[0]["text"] = "70 tea at cedar cc"
    elif fault in {"prior-conflict", "archived-account-conflict"}:
        account = BANK if fault == "prior-conflict" else UUID(int=99)
        contrary = example(13, "55 lassi cedar cc", account)
        db.messages.append(contrary[0])
        db.transactions.append(contrary[1])
    elif fault == "voided":
        second[1]["status"] = "voided"
    elif fault == "removed":
        db.transactions.pop()
    elif fault == "other-owner-message":
        second[0]["owner_id"] = str(UUID(int=8))
    elif fault == "other-owner-receipt":
        second[1]["created_by"] = str(UUID(int=8))
    elif fault == "other-household-receipt":
        second[1]["household_id"] = str(UUID(int=8))
    elif fault == "different-account":
        second[1]["account_id"] = str(BANK)
    elif fault == "pending-message":
        second[0]["status"] = "pending"
    elif fault == "income-receipt":
        second[1]["direction"] = "income"
    elif fault == "malformed":
        second[0]["receipt_id"] = "invalid"
    elif fault == "truncated":
        db.messages = [*db.messages, *([first[0]] * 250)]
    assert await load_aliases(db, AUTH, context(), "40 coffee cedar cc") == {}


async def test_optional_read_outage_keeps_the_original_message():
    class Unavailable(LedgerReads):
        async def request(self, method, path, *, params):
            raise HTTPException(503, "not available")

    msg = "13 coffee cedar cc"
    aliases = await load_aliases(Unavailable(), AUTH, context(), msg)
    assert not aliases and evidence_message(msg, CARD, aliases, NAMES, CARDS) == msg
