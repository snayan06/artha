"""Keep money available and card debt independent, even if a card is overpaid."""

from typing import Any


def account_position(rows: list[dict[str, Any]]) -> dict[str, Any]:
    accounts = [r for r in rows if not r.get("is_archived")]
    available = owed = card_credit = 0
    for row in accounts:
        if row.get("currency", "INR") != "INR":
            raise ValueError("Cannot combine balances in different currencies")
        kind, balance = row["kind"], row["current_balance_paise"]
        if kind in {"bank", "cash", "wallet"}:
            available += balance
        elif kind == "credit_card":
            owed += max(0, -balance)
            card_credit += max(0, balance)
    return {
        "accounts": accounts,
        "available_paise": available,
        "card_owed_paise": owed,
        "card_credit_paise": card_credit,
    }
