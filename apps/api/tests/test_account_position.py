import pytest

from artha_api.account_position import account_position


def test_cash_card_debt_and_separate_card_credit_never_cancel_each_other():
    def row(kind, balance, **extras):
        return {"kind": kind, "current_balance_paise": balance, **extras}

    rows = [
        row("bank", 11000), row("cash", 1020), row("wallet", 450),
        row("bank", -201), row("credit_card", -3399, credit_limit_paise=90000),
        row("credit_card", 430), row("credit_card", 0),
        row("other", 7000), row("bank", 200000, is_archived=True),
    ]
    assert account_position(rows) == {
        "accounts": rows[:-1], "available_paise": 12269,
        "card_owed_paise": 3399, "card_credit_paise": 430,
    }


def test_empty_position_and_incompatible_currency():
    assert account_position([])["available_paise"] == 0
    with pytest.raises(ValueError, match="currencies"):
        account_position([{"kind": "bank", "current_balance_paise": 100, "currency": "USD"}])
