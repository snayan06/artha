"""Verify the date and exact value of one completed diary entry, without a provider."""

import re
from calendar import month_abbr, month_name
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal

_MONTHS = {name.casefold(): i for i in range(1, 13) for name in (month_abbr[i], month_name[i])} | {
    "sept": 9
}
_MONTH = "(?:" + "|".join(sorted(_MONTHS, key=len, reverse=True)) + ")"
_DAY = r"[0-9]{1,2}(?:st|nd|rd|th)?"
_DATE = re.compile(
    r"\b(?:on\s+)?(?:"
    r"(?P<iso>\d{4}-\d{2}-\d{2})|(?P<rel>today|yesterday|\d{1,3}\s+days?\s+ago)|"
    rf"(?:(?P<d1>{_DAY})\s+(?P<m1>{_MONTH})|(?P<m2>{_MONTH})\s+(?P<d2>{_DAY}))"
    r"(?:(?:,\s*|[ \t]+)(?P<year>\d{4}))?)\b",
    re.I,
)
_UNRESOLVED_DATE = re.compile(
    rf"\b(?:{_MONTH}|\d+(?:st|nd|rd|th)|(?:last|next|this)\s+(?:week|month|year)|"
    r"monday|tuesday|wednesday|thursday|friday|saturday|sunday|tomorrow|ago|"
    r"in\s+(?:a|one|two|three|\d+)\s+(?:days?|weeks?|months?))\b|"
    r"\b\d+(?:[/-]\d+)+\b",
    re.I,
)
_VALUE = re.compile(
    r"(?<![\w.\-])(?:₹\s*)?([0-9]+(?:,[0-9]+)*(?:\.[0-9]{1,2})?)"
    r"(?:[ \t]*(k|lakh|lac))?(?![\w.]|,[0-9])",
    re.I,
)


@dataclass(frozen=True)
class CaptureValues:
    occurred_on: date
    amount_paise: int
    addition: bool
    without_date: str  # Preserve account names for payment-source verification.


def without_capture_date(message: str) -> str:
    return _DATE.sub(" ", message.casefold())


def _day(match: re.Match[str], today: date) -> date | None:
    if iso := match["iso"]:
        return date.fromisoformat(iso)
    if rel := match["rel"]:
        days = int(rel.split()[0]) if rel[0].isdigit() else int(rel == "yesterday")
        return today - timedelta(days=days)
    month = _MONTHS[match["m1"] or match["m2"]]
    token = match["d1"] or match["d2"]
    number = int(token.rstrip("stndrh"))
    if not token.isdigit():
        suffix = (
            "th" if 10 <= number % 100 <= 20 else {1: "st", 2: "nd", 3: "rd"}.get(number % 10, "th")
        )
        if token != f"{number}{suffix}":
            return None
    # An omitted year normally means this year. The clear year boundary is December
    # recalled in January; do not turn tomorrow's date into a year-old purchase.
    year = int(match["year"]) if match["year"] else today.year - (today.month == 1 and month == 12)
    return date(year, month, number)


def date_heading(text: str, today: date) -> date | None:
    """Verify a model-referenced, date-only heading; never discard prose as a heading."""
    m = _DATE.fullmatch(text.strip().rstrip(":").strip().casefold())
    try:
        result = _day(m, today) if m else None
        return result if result and result <= today else None
    except (ValueError, OverflowError):
        return None


def capture_values(
    message: str, today: date, account_spans: Iterable[tuple[int, int]]
) -> CaptureValues | None:
    text = message.casefold()
    anchors = list(_DATE.finditer(text))
    if len(anchors) > 1:
        return None
    if anchors and re.search(r"\b(?:next|last|before|after)\s*$", text[: anchors[0].start()]):
        return None
    without_date = without_capture_date(text)
    if _UNRESOLVED_DATE.search(without_date):
        return None
    try:
        day = _day(anchors[0], today) if anchors else today
    except (ValueError, OverflowError):
        return None
    if day is None or day > today:
        return None

    # Mask at original offsets so a saved nickname like "Pocket (8844)" (or "Work+")
    # doesn't look like another amount or operator. Never hide a bare numeric name.
    chars = list(text)
    for start, end in account_spans:
        if any(c.isalpha() for c in text[start:end]):
            chars[start:end] = " " * (end - start)
    if anchors:
        start, end = anchors[0].span()
        chars[start:end] = " " * (end - start)
    numeric = "".join(chars)
    values = list(_VALUE.finditer(numeric))
    if not values:
        return None
    if len(values) > 1 and any(
        not re.fullmatch(r"[ \t]*\+[ \t]*", text[a.end() : b.start()])
        for a, b in zip(values, values[1:], strict=False)
    ):
        return None
    # Unmatched operators or digits signal a negative, malformed expression, quantity,
    # second item, or unknown date. Never salvage a partial numeric match.
    before, after = numeric[: values[0].start()], numeric[values[-1].end() :]
    if (
        re.search(r"[+*÷×=%]|\d", before + " " + after)
        or re.search(r"[-−/]\s*(?:(?:₹|rs\.?|inr)\s*)?$", before)
        or len(values) > 1
        and re.search(r"[\n\r]|\b(?:discount|less|minus|each|either|or)\b", text)
    ):
        return None
    total = 0
    for value in values:
        n, unit = value.groups()
        if "," in n and not re.fullmatch(
            r"(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d{1,2})?", n
        ):
            return None
        digits = n.replace(",", "")
        if len(digits) > 14:
            return None
        scale = {None: 1, "k": 1000, "lakh": 100000, "lac": 100000}[unit]
        paise = int(Decimal(digits) * 100) * scale
        if paise <= 0:
            return None
        total += paise
    if total > 9_999_999_999:
        return None
    return CaptureValues(day, total, len(values) > 1, without_date)
