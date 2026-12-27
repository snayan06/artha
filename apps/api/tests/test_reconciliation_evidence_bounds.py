from datetime import date

from artha_api.expense_reconciliation import MatchEntry


def test_evidence_keeps_facts_and_fits_the_web_contract_with_non_bmp_labels():
    candidate = MatchEntry(
        date(2026, 2, 9),
        "expense",
        "Shop\n" + "🍎" * 160,
        "account",
        2**63 - 1,
        "23:59",
    )
    evidence = candidate.context("Similar entry already in ledger", {"account": "💳" * 100})
    assert len(evidence.encode("utf-16-le")) // 2 <= 240
    assert evidence.isprintable() and evidence.startswith("Similar entry already in ledger: Shop ")
    assert "09 Feb 2026 · 23:59 IST · 💳" in evidence
