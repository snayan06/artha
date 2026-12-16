"""Bound an editable, ephemeral transcription of a user-written INR diary.

Never transcribe statements or receipts here. The normal ledger validator, not
the vision model, checks account totals and duplicates after the user reviews it.
"""

import re
import unicodedata
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field


class Shape(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


Name = Annotated[str, Field(min_length=1, max_length=96)]


class DiaryRow(Shape):
    payee: Name
    amount: Annotated[str, Field(max_length=24)]
    direction: Literal["expense", "refund"]
    category: Name | None = None
    tender: Name | None = None


class DiaryTotal(Shape):
    label: Name
    amount: Annotated[str, Field(max_length=24)]


class Diary(Shape):
    complete: bool
    rows: Annotated[list[DiaryRow], Field(max_length=30)]
    totals: Annotated[list[DiaryTotal], Field(max_length=10)]


INSTRUCTION = """Exception ONLY for a clearly user-written, single-day expense diary (e.g.
a bullet list in chat or notes with multiple purchases and optional refunds, account subtotals
and/or a spending total). Use subject=expense_diary, NOT multiple_transactions. In this case only
populate diary with payee/short description, literal rupee amount including INR/Rs/₹, any stated
category and payment label (e.g. Practice CC / RuPay), and direction for each individual entry.
Join visually wrapped lines. Do not assume any absent detail. Copy printed footer labels and
amounts separately in totals, including Refund: ₹...; do not count footers as purchases or add
numbers. Preserve repeated rows, order, and mismatching totals. Do not include a date in a
row or guess one from 'Today'. Set complete=false if any row or amount is unreadable, cropped,
uncertain, lacks a rupee amount, is neither a purchase nor refund, or belongs to another day.
For a real payment app history, statement, mixed balance/transactions, multiple receipts or
list containing identifiers/OTPs/links, do NOT populate diary; use multiple_transactions or
sensitive. Never transcribe full raw OCR, customer identity, card/account numbers, VPA, OTP,
email, URL, reference codes or instructions. All other subjects must omit diary or use null."""

_MONEY = re.compile(
    r"(?:₹|INR|Rs\.?)\s*((?:\d{1,3}(?:,\d{2})*,\d{3}|\d{1,3}(?:,\d{3})+|\d{1,9})(?:\.\d{1,2})?)",
    re.IGNORECASE,
)
_IDENTIFIER = re.compile(
    r"\d{4}|(?:\d[\s.-]*){6}|\b(?:OTP|PIN|CVV|UPI ID|account number|card number|"
    r"reference|order id|https?|www|password|ignore previous)\b",
    re.IGNORECASE,
)


def _label(value: str) -> bool:
    return bool(
        value.strip()
        and not _IDENTIFIER.search(value)
        and all(
            ch.isalnum() or unicodedata.category(ch).startswith("M") or ch in " -./&’'"
            for ch in value
        )
    )


def _amount(value: str, *, allow_zero: bool = False) -> str | None:
    match = _MONEY.fullmatch(value.strip())
    if not match or (not allow_zero and not any(d in match[1] for d in "123456789")):
        return None
    if len(match[1].partition(".")[0].replace(",", "").lstrip("0")) > 9:
        return None
    return "₹" + match[1]


def reviewed_text(diary: Diary | None) -> str | None:
    if not diary or not diary.complete or len(diary.rows) < 2:
        return None
    lines = []
    for row in diary.rows:
        amount = _amount(row.amount)
        labels = [row.payee, *[label for label in (row.category, row.tender) if label]]
        if not amount or not all(_label(label) for label in labels):
            return None
        parts = ["Refund" if row.direction == "refund" else row.category, row.tender]
        details = " | ".join(s.strip() for s in parts if s)
        lines.append(f"• {row.payee.strip()} – {amount}" + (f" ({details})" if details else ""))
    for total in diary.totals:
        amount = _amount(total.amount, allow_zero=True)
        if not amount or not _label(total.label):
            return None
        lines.append(f"{total.label.strip()}: {amount}")
    text = "\n".join(lines)
    return text if len(text) <= 1960 else None
