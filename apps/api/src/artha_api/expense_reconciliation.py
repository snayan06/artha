"""Review a dated expense list against posted expenses. This tool has no write capability."""

import asyncio
import re
from collections import Counter
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, date, datetime, time
from decimal import Decimal
from typing import Any, Literal, Self

from pydantic import Field

from . import report_scope
from .money_agent import IST, Planner, Shape
from .money_capture_values import date_heading
from .refund_evidence import posted_refund_label
from .schemas import CaptureContextResponse
from .transaction_metadata import grounded_chat_tags

MAX_ITEMS = 40
MAX_DAYS = 7
MONEY = re.compile(
    r"(?<![\w.,])(?:₹\s*|(?:INR|Rs\.?)\s*)?"
    r"(?P<n>\d{1,3}(?:,\d{2})*,\d{3}|\d{1,3}(?:,\d{3})+|\d+)"
    r"(?:\.(?P<p>\d{1,2}))?(?![\w.,])",
    re.I,
)


class Fact(Shape):
    source: str = Field(min_length=1, max_length=400)
    purchase: str = Field(min_length=1, max_length=160)
    account: str = Field(max_length=80)
    category: str | None = None
    kind: Literal["expense", "refund"] = "expense"


class Checksum(Shape):
    source: str = Field(min_length=1, max_length=200)
    account: str = Field(max_length=80)  # Empty for a grand total.
    day: str = Field(default="", max_length=50)  # Only for a clearly day-specific subtotal.


class Understanding(Shape):
    intent: Literal["review_missing", "compare_only", "clarify", "other"]
    day: str = Field(max_length=50)
    additional_days: list[str] = Field(default_factory=list, max_length=MAX_DAYS - 1)
    purchases: list[Fact] = Field(max_length=MAX_ITEMS)
    checks: list[Checksum] = Field(max_length=MAX_ITEMS + 1)
    question: str = Field(max_length=220)


class Remainder(Shape):
    role: Literal["same_request", "compare_only", "use_listed_amounts", "needs_review"]
    question: str = Field(max_length=220)


def key(s: str) -> str:
    return " ".join(re.findall(r"[^\W_]+", s.casefold()))


def clean(s: str) -> str:
    return re.sub(r"[\u2060\u200b\ufeff]", "", s).strip()


class ReportIssue(ValueError):
    """Safe, owner-visible explanation. Never log the original list."""


class NotDiary(Exception):
    """A structured-looking message asks for a different tool. Nothing was prepared."""


@dataclass(frozen=True)
class Purchase:
    raw: str
    merchant: str
    tender: str
    amount: int
    category: str | None
    day: date
    kind: Literal["expense", "refund"]
    clock: str = ""


_CLOCK = re.compile(r"(?:0?[1-9]|1[0-2]):[0-5][0-9]\s*[ap]m|(?:[01]?\d|2[0-3]):[0-5][0-9]", re.I)


@dataclass(frozen=True)
class ColumnRow:
    amount: str
    date_text: str
    day: date
    labels: list[str]
    clock: str


def column_row(raw: str, today: date) -> ColumnRow | None:
    """Identify disjoint printed fields; the model still identifies the buying intent and labels."""
    fields = [s.strip() for s in re.split(r"[—–]|\s+[-|]\s+", raw.strip(" \t•●▪*"))]
    if not 3 <= len(fields) <= 5 or not all(fields):
        return None
    prices = [s for s in fields if MONEY.fullmatch(s) and re.match(r"(?:₹|rs|inr)", s, re.I)]
    days = [(s, d) for s in fields if (d := date_heading(s, today))]
    clocks = [s for s in fields if _CLOCK.fullmatch(s)]
    if len(prices) != 1 or len(days) != 1 or len(clocks) > 1:
        return None
    phrase, day = days[0]
    labels = [s for s in fields if s not in (phrase, prices[0], *clocks)]
    clock = ""
    if clocks:
        components = re.fullmatch(r"(\d+):(\d+)\s*([ap]m)?", clocks[0], re.I)
        assert components  # validated above
        hour = int(components[1])
        if components[3]:
            hour = hour % 12 + (12 if components[3].lower() == "pm" else 0)
        clock = f"{hour:02d}:{components[2]}"
    return ColumnRow(prices[0], phrase, day, labels, clock)


def rupees(paise: int) -> str:
    return "₹" + f"{Decimal(paise) / 100:,.2f}".removesuffix(".00")


def literal_amount(source: str, merchant: str = "") -> int:
    evidence = source
    # A number can belong to a merchant. Mask only a verbatim, leading merchant
    # followed by a separator and an explicitly marked INR price. Never ignore a
    # second amount or a calculation just because the model called it a name.
    if len(re.findall(r"\d+", merchant)) == 1 and re.fullmatch(r"[\w .'’&/-]+", merchant):
        name = re.match(
            r"^[\s•●▪*]*(" + re.escape(merchant) + r")\s*[–—:\-]\s*(?=₹|INR\b|Rs\.?(?=\s))",
            source,
            re.I,
        )
        if (
            name
            and re.search(r"[^\W\d_]", merchant)
            and not re.search(r"\b(?:plus|and then|rs|inr)\b|\d\s*[-/]\s*\d", merchant, re.I)
        ):
            evidence = source[: name.start(1)] + " " + source[name.end(1) :]
    matches = list(MONEY.finditer(evidence))
    if len(matches) != 1 or re.search(
        r"[$€£]|\b(?:USD|EUR|GBP)\b|"
        r"(?:^|\s)[−-](?:₹|\d)|₹\s*[−-]",
        source,
        re.I,
    ):
        raise ReportIssue(f"Which INR amount did you mean in “{source[:90]}”?")
    m = matches[0]
    value = int(m["n"].replace(",", "")) * 100 + int((m["p"] or "").ljust(2, "0"))
    if not 0 <= value <= 9_999_999_999:
        raise ReportIssue("An amount is outside the supported range. Check the original.")
    return value


_RAIL = re.compile(r"\s*/\s*(?:upi|rupay|visa|mastercard)\s*$", re.I)


def original_merchant(raw: str, cited: str) -> str:
    # Models sometimes shorten "Example Fiction Rail" to "Fiction Rail".
    # If and only if this is an explicitly delimited merchant column and it
    # contains the cited label, keep the complete original name for matching.
    match = re.fullmatch(
        r"[\s•●▪*]*([\w .’'&/-]{1,160}?)\s+[–—-]\s*₹[\d,.]+\s*\([^()|]+\|[^()|]+\)\s*",
        raw,
    )
    if match and f" {key(cited)} " in f" {key(match[1])} ":
        return match[1].strip()
    return cited


def tender_key(tender: str) -> str:
    return key(_RAIL.sub("", tender))


def purchase_category(
    raw: str, proposed: str | None, categories: list[str], *, merchant: str = ""
) -> str | None:
    hint = re.search(r"\(([^()|]{1,80})\|[^()|]+\)\s*$", raw)
    if not hint:
        # Match the grounded purchase label, never the bank name or a word in a note.
        # A petrol-station cafe or a parking fine is not a clear transport purchase.
        label = key(merchant)
        if re.fullmatch(r"(?:[\w ]+ )?parking(?: (?:fees?|charges?|ticket))?", label):
            specific = {"parking"}
        elif re.fullmatch(
            r"(?:(?:car|bike|scooter|motorcycle) )?(?:fuel|petrol|diesel)"
            r"(?: (?:refill|pump))?",
            label,
        ):
            specific = {"fuel"} | ({"petrol", "diesel"} & set(label.split()))
        else:
            return proposed if proposed in categories else None
        choices = specific | {"transport"} | report_scope.ALIASES["transport"]
        fits = [n for n in categories if report_scope.key(n) in choices]
        return fits[0] if len(fits) == 1 else None
    typed = report_scope.key(hint[1])
    exact = [n for n in categories if report_scope.key(n) == typed]
    if exact:
        return exact[0] if len(exact) == 1 else None
    matches = [
        n
        for n in categories
        if typed
        in report_scope.ALIASES.get(
            report_scope.FAMILIES.get(report_scope.key(n), report_scope.key(n)), set()
        )
    ]
    # A written category is the user's choice. If their label doesn't map
    # uniquely to the catalogue, leave it open instead of substituting a guess.
    return matches[0] if len(matches) == 1 else None


_REFUND = re.compile(r"\brefund(?:ed|s)?\b", re.I)
_REFUND_TOTALS = {
    "refund",
    "refunds",
    "refund total",
    "refunds total",
    "total refund",
    "total refunds",
    "total refunded",
    "refunds received",
    "total refunds received",
}
_SPEND_TOTALS = {
    "total",
    "grand total",
    "overall total",
    "total spending",
    "total spent",
    "spending total",
    "total purchases",
    "total expenses",
}
_UNPOSTED = re.compile(
    r"\b(?:pending|expect(?:ed|ing)?|anticipated|await(?:ing|ed)?|request(?:ed)?|initiated|"
    r"process(?:ing)?|not|never|no|will|due|failed|declined|denied|refused|cancelled|canceled|"
    r"unpaid|unsuccessful|reversed|unrefunded|tomorrow|waiting|promised|should|might|may)\b",
    re.I,
)


def received_refund(raw: str) -> bool:
    if not _REFUND.search(raw) or _UNPOSTED.search(raw):
        return False
    # An explicit ledger category "(Refund | Bank / UPI)" or a received/credited
    # refund is incoming. "I refunded someone" is an outgoing operation.
    if re.search(
        r"\b(?:i|we)\s+(?:(?:paid|issued|sent)\s+(?:a\s+)?refund|refunded)\b|"
        r"\b(?:they|he|she|the customer)\s+received\b|\boutgoing\b|"
        r"\brefund(?:ed)?\s+(?:to|them|him|her|the customer)\b",
        raw,
        re.I,
    ):
        return False
    return bool(
        re.search(
            r"[(|]\s*refund\s*(?:[|)]|$)|\b(?:received|credited|deposited)\b|"
            r"\brefund\s+from\b|\brefunded\s+me\b",
            raw,
            re.I,
        )
    )


@dataclass
class VerifiedList:
    purchases: list[Purchase]
    leftover: str
    discrepancies: list[str]
    matching_totals: list[str]


def verify(message: str, today: date, result: Understanding) -> VerifiedList:
    # The model decides what each phrase means, even for a paragraph (no list structure
    # required). Code checks the evidence; it never replaces a model decision with a guess.
    source = clean(message)
    rest = source
    lines = list(re.finditer(r"[^\r\n]+", source))
    lines = [m for m in lines if m[0].strip()]
    columns = {ln.start(): row for ln in lines if (row := column_row(ln[0], today))}

    def consume(quote: str, *, anchors: tuple[str, ...] | None = None) -> tuple[int, str]:
        nonlocal rest
        quote = clean(quote)
        # Providers sometimes return bare line numbers ("2", not "#2"). Treat
        # a number as a line citation only when the still-unused line contains
        # all cited words. Footer citations must point to an actual total line;
        # verify() still grounds its label, exact amount and spending scope.
        if re.fullmatch(r"\d{1,3}", quote) and 0 < int(quote) <= len(lines):
            line = lines[int(quote) - 1]
            body = rest[line.start() : line.end()]
            grounded = anchors is not None and all(
                f" {key(a)} " in f" {key(body)} " for a in anchors if a
            )
            footer = anchors is None and bool(re.match(r"^[^₹:=\n]+\s*[:=]", body))
            if "\x00" not in body and (grounded or footer):
                quote = "#" + quote
        if ref := re.fullmatch(r"#(\d{1,3})(?:\s+(.+))?", quote):
            index = int(ref[1]) - 1
            if not 0 <= index < len(lines):
                raise ReportIssue("I couldn’t verify a reference to the original message.")
            start, quote = lines[index].start(), lines[index][0]
            if ref[2]:

                def same_printed_line(s: str) -> str:
                    # Some models echo '#N Merchant ...' without the visual bullet.
                    # Retain every word, digit, sign and payment column.
                    return " ".join(s.lstrip(" \t•●▪*").casefold().replace("—", "–").split())

                if same_printed_line(ref[2]) != same_printed_line(quote):
                    raise ReportIssue("I couldn’t verify the cited line against your message.")
        else:
            start = rest.casefold().find(quote.casefold()) if quote else -1
        if start < 0 or rest[start : start + len(quote)].lower() != quote.lower():
            raise ReportIssue("I couldn’t match a suggested detail to your original message.")
        if anchors is not None:
            # A model may cite the amount instead of the whole clause. Expand only within
            # its original, single-amount line; never cross a date, prior fact or another price.
            end = start + len(quote)
            lo = max(rest.rfind("\n", 0, start), rest.rfind("\x00", 0, start)) + 1
            stops = [n for sep in ("\n", "\x00") if (n := rest.find(sep, end)) >= 0]
            hi = min(stops, default=len(rest))
            candidate = rest[lo:hi].strip(" •●▪*\t")
            outside_quote = key(rest[lo:start] + " " + rest[end:hi])
            allowed = set(
                "i we paid spent at for from with using via on grand total subtotal".split()
            )
            for anchor in anchors:
                allowed.update(key(anchor).split())
            if (
                len(list(MONEY.finditer(candidate))) == 1
                and len(candidate) <= 400
                and not set(outside_quote.split()) - allowed
            ):
                start = rest.index(candidate, lo, hi)
                quote = candidate
        rest = rest[:start] + ("\x00" * len(quote)) + rest[start + len(quote) :]
        return start, quote

    if not result.purchases:
        raise ReportIssue("Which purchases should I check?")
    # The model cites the date phrases. Their positions in the original message,
    # not the order of the model's output, establish each section's boundary.
    headings: list[tuple[int, date]] = []
    for phrase in [result.day, *result.additional_days]:
        parsed = date_heading(phrase, today)
        if not parsed:
            raise ReportIssue(
                "Which date, including the year, were these purchases made? "
                "A completed payment cannot have a future date."
            )
        if columns:
            # The date is part of the cited payment. Do not consume it twice.
            source_day = next(
                (pos for pos, row in columns.items() if key(row.date_text) == key(phrase)), None
            )
            if source_day is None:
                raise ReportIssue("Which date applies to each payment? Include the year if needed.")
            headings.append((source_day, parsed))
        else:
            headings.append((consume(phrase)[0], parsed))
    headings.sort()
    multiple = len(headings) > 1

    def section(position: int) -> tuple[int, date]:
        if not multiple:
            return headings[0]
        if columns:
            prior = [r.day for pos, r in columns.items() if pos <= position]
            if prior:
                for anchor in headings:
                    if anchor[1] == prior[-1]:
                        return anchor
            raise ReportIssue("Which date applies to this row?")
        for anchor in reversed(headings):
            if anchor[0] <= position:
                return anchor
        raise ReportIssue("Which date applies to the purchase before the first date?")

    items = []
    last_purchase = -1
    used_sections: set[int] = set()
    groups: Counter[tuple[date | None, str]] = Counter()
    refunds: Counter[date | None] = Counter()
    # A provider can classify a printed trailing "Account: ₹amount" as an item.
    # Only reclassify an entire, unambiguous line in the final totals block.
    # Both the label and its arithmetic still need independent verification.
    footers: dict[int, str] = {}
    for ln in reversed(lines):
        lm = re.fullmatch(r"\s*([^:=(|)₹]{1,80}?)\s*[:=]\s*(.+?)\s*", ln[0])
        if not lm or not MONEY.fullmatch(lm[2]):
            break
        footers[ln.start()] = lm[1].strip()
    corrected: dict[int, Checksum] = {}
    given = list(result.checks)

    def cited_line(citation: str) -> int | None:
        if ref := re.fullmatch(r"#?(\d{1,3})", clean(citation)):
            index = int(ref[1]) - 1
            return lines[index].start() if 0 <= index < len(lines) else None
        matching = [ln.start() for ln in lines if clean(ln[0]) == clean(citation)]
        return matching[0] if len(matching) == 1 else None

    for fact in result.purchases:
        location = cited_line(fact.source)
        if location is not None and location in footers:
            footer = footers[location]
            total = key(footer) in _REFUND_TOTALS | _SPEND_TOTALS
            if total or (None, tender_key(footer)) in groups:
                corrected[location] = Checksum(source=fact.source, account="" if total else footer)
                continue
        position, raw = consume(fact.source, anchors=(fact.purchase, fact.account))
        last_purchase = max(last_purchase, position)
        col = columns.get(position)
        if columns and (col is None or not any(h[1] == col.day for h in headings)):
            raise ReportIssue("I couldn’t verify the full row and date for each payment.")
        start, day = section(position)
        used_sections.add(start)
        label = original_merchant(raw, fact.purchase)
        if col and sorted(key(s) for s in col.labels) != sorted(
            key(s) for s in (label, fact.account) if s
        ):
            raise ReportIssue(f"Which description and payment account apply to “{raw[:100]}”?")
        price = literal_amount(col.amount) if col else literal_amount(raw, label)
        merchant, tender = key(label), tender_key(fact.account)
        anchored = " " + key(raw) + " "
        if (
            not price
            or not merchant
            or f" {merchant} " not in anchored
            or (fact.account and (not tender or f" {key(fact.account)} " not in anchored))
            or re.search(
                r"\b(?:repayment|card bill|total|unpaid|pending|failed|reversed|"
                r"budget|salary|transfer)\b",
                raw,
                re.I,
            )
            or (fact.kind == "expense" and _REFUND.search(raw))
            or (tender and merchant == tender)
            or key(MONEY.sub("", raw)) in _REFUND_TOTALS
        ):
            raise ReportIssue(f"Is “{raw[:100]}” a separate completed purchase? Please check it.")
        if fact.kind == "refund" and not received_refund(raw):
            raise ReportIssue(f"Was the refund from {fact.purchase[:80]} already received?")
        if fact.kind == "refund" and len("Refund from " + label) > 160:
            raise ReportIssue("What shorter merchant name should I use for the refund?")
        # An account-only subtotal is not a purchase, even if the model presented it as one.
        amount_match = MONEY.search(raw)
        assert amount_match
        if not raw[amount_match.end() :].strip() and raw[: amount_match.start()].rstrip().endswith(
            (":", "=")
        ):
            raise ReportIssue(f"Is “{raw[:100]}” a subtotal or a purchase?")
        if fact.kind == "expense":
            groups[(day, tender)] += price
            groups[(None, tender)] += price
        else:
            refunds[day] += price
            refunds[None] += price
        items.append(
            Purchase(
                raw,
                label,
                fact.account,
                price,
                fact.category,
                day,
                fact.kind,
                col.clock if col else "",
            )
        )
    if len(used_sections) != len(headings):
        raise ReportIssue("A date has no verified purchases. Please check the date headings.")
    seen: set[tuple[date | None, str]] = set()
    seen_refunds: set[date | None] = set()
    discrepancies = []
    matching_totals = []
    stated_accounts: dict[str, int] = {}
    already_cited = {cited_line(c.source) for c in given}
    for check in [*given, *(c for pos, c in corrected.items() if pos not in already_cited)]:
        citation = check.source
        # A model may cite only the printed footer label. Expand it only if one
        # untouched line contains precisely that label and one price. Never use
        # an account-name occurrence inside a purchase, or choose between two totals.
        if key(citation) and not MONEY.search(citation):
            matches = [
                f"#{i}"
                for i, line in enumerate(lines, 1)
                if "\x00" not in rest[line.start() : line.end()]
                and len(list(MONEY.finditer(line[0]))) == 1
                and key(MONEY.sub("", line[0])) == key(citation)
            ]
            if len(matches) == 1:
                citation = matches[0]
        position, raw = consume(citation, anchors=(check.account,))
        tender = tender_key(check.account)
        # A grand-total caption names no payment account. Trust its printed label
        # rather than a model that copied the caption (or its price) as the tender.
        check_label = key(MONEY.sub("", raw))
        is_refund_total = check_label in _REFUND_TOTALS
        if _REFUND.search(raw) and not is_refund_total:
            raise ReportIssue(f"Is “{raw[:100]}” a refund entry or a refund total?")
        if check_label in _SPEND_TOTALS or is_refund_total:
            tender = ""
        elif not tender or set(check_label.split()) - set(key(check.account).split()) - {
            "total",
            "subtotal",
            "daily",
            "day",
            "spending",
            "spent",
            "overall",
            "purchases",
            "expenses",
            "on",
            "from",
            "using",
            "in",
            "paid",
            "by",
            "card",
        }:
            raise ReportIssue(f"Which total does “{raw[:100]}” represent?")
        scope_day = date_heading(check.day, today) if check.day else None
        if check.day and (scope_day is None or scope_day != section(position)[1]):
            raise ReportIssue("Which date does that subtotal cover?")
        # Bare trailing account totals in a multi-day report describe the pasted
        # list, not merely the last heading. Never trust a stray model day here.
        prior_daily = (
            any(seen_refunds) if is_refund_total else any(d for d, t in seen if t == tender)
        )
        if multiple and position > last_purchase and not prior_daily:
            if not re.search(r"\b(?:day|daily)\b", raw, re.I):
                scope_day = None
        already_seen = scope_day in seen_refunds if is_refund_total else (scope_day, tender) in seen
        if already_seen or (tender and f" {tender} " not in " " + key(raw) + " "):
            raise ReportIssue(f"Please check the subtotal in “{raw[:100]}”.")
        if is_refund_total:
            seen_refunds.add(scope_day)
            if not refunds:
                raise ReportIssue("A refund total is listed without a verified refund entry.")
        else:
            seen.add((scope_day, tender))
        stated = literal_amount(raw)
        if scope_day is None and tender:
            stated_accounts[tender] = stated
        actual = (
            refunds[scope_day]
            if is_refund_total
            else groups.get((scope_day, tender))
            if tender
            else sum(v for (d, _), v in groups.items() if d == scope_day)
        )
        prefix = f"{scope_day:%d %b} " if scope_day else ""
        caption = prefix + (
            "Refund total"
            if is_refund_total
            else check.account
            if tender
            else "Total spending"
            if refunds
            else "Grand total"
        )
        if stated != actual:
            detail = rupees(actual) if actual is not None else "no matching purchases"
            difference = (
                f" (difference {rupees(abs(stated - actual))})" if actual is not None else ""
            )
            discrepancies.append(
                f"{caption}: the list says {rupees(stated)}, but I found {detail}{difference}."
            )
        else:
            matching_totals.append(f"{caption} matches at {rupees(stated)}.")
    if (
        discrepancies
        and len(stated_accounts) > 1
        and (None, "") not in seen
        and set(stated_accounts) == {t for d, t in groups if d is None}
    ):
        stated_all = sum(stated_accounts.values())
        item_total = sum(p.amount for p in items if p.kind == "expense")
        if stated_all != item_total:
            difference = rupees(abs(stated_all - item_total))
            discrepancies.insert(
                0,
                f"Account totals: {rupees(stated_all)}; listed purchases: "
                f"{rupees(item_total)} (difference {difference}).",
            )
    # Spaces, bullet separators and connective words between exact quotes are harmless.
    connectors = set(
        "expenses expense and then on for spending purchases i paid spent using".split()
    )
    leftover = " / ".join(s.strip() for s in rest.split("\x00") if set(key(s).split()) - connectors)
    if _REFUND.search(leftover) or re.search(
        r"\b(?:pending|denied|declined|failed|expected|refused|reversed|unpaid|awaiting)\b",
        leftover,
        re.I,
    ):
        raise ReportIssue(
            "Please clarify the refund or payment status; part of it was not verified."
        )
    if re.search(r"\b(?:today|yesterday|tomorrow)\b", leftover, re.I):
        raise ReportIssue("Which purchases belong to each date? A date was not accounted for.")
    if re.search(r"[0-9₹$€£]", leftover):
        raise ReportIssue(f"Which payment does “{leftover[:100]}” refer to? Nothing was prepared.")
    return VerifiedList(items, leftover, discrepancies, matching_totals)


def resolve(tender: str, ctx: CaptureContextResponse) -> str | None:
    words = tender_key(tender).split()
    card = "cc" in words or "card" in words and "debit" not in words
    tokens = set(words) - {"bank", "cc", "credit", "debit", "card", "account", "upi"}
    candidates = [
        a
        for a in ctx.accounts
        if (not card or a.kind == "credit_card")
        and (card or not ({"bank", "debit", "upi"} & set(key(tender).split())) or a.kind == "bank")
    ]
    exact = [a for a in candidates if key(a.name) == tender_key(tender)]
    matches = exact or [a for a in candidates if tokens and tokens <= set(key(a.name).split())]
    return str(matches[0].id) if len(matches) == 1 else None


@dataclass(frozen=True)
class MatchEntry:
    day: date
    direction: str
    merchant: str
    account: str | None
    amount: int
    clock: str

    def shared_fields(self, other: Self) -> int:
        if self.day != other.day or self.direction != other.direction or not self.account:
            return 0
        return sum(
            (
                key(self.merchant) == key(other.merchant),
                self.account == other.account,
                self.amount == other.amount,
            )
        )

    def context(self, source: str, accounts: dict[str, str]) -> str:
        def label(value: str, limit: int) -> str:
            plain = " ".join("".join(c if c.isprintable() else " " for c in value).split())
            return plain if len(plain) <= limit else plain[: limit - 1] + "…"

        clock = f"{self.clock} IST" if self.clock else "time not recorded"
        account = accounts.get(self.account or "", "")
        # Keep the complete sentence under 240 JavaScript string units, even for
        # labels consisting entirely of characters represented by surrogate pairs.
        details = [
            label(self.merchant, 44),
            rupees(self.amount),
            f"{self.day:%d %b %Y}",
            clock,
            label(account, 26),
        ]
        return source + ": " + " · ".join(filter(None, details))


def ledger_clock(stamp: str | None) -> str:
    if stamp:
        instant = datetime.fromisoformat(stamp)
        # Date-only entries use noon UTC. Do not present that as a payment time.
        if instant.tzinfo is not None and instant.astimezone(UTC).time() != time(12):
            return instant.astimezone(IST).strftime("%H:%M")
    return ""


async def reconcile(
    message: str,
    today: date,
    planner: Planner,
    ctx: CaptureContextResponse,
    read_day: Callable[[date], Awaitable[list[dict[str, Any]]]],
    *,
    probe: bool = False,
) -> dict[str, Any]:
    def answer(title: str, text: str, kind: str = "clarify") -> dict[str, Any]:
        return {"kind": kind, "title": title, "text": text, "rows": []}

    categories = [c.name for c in ctx.categories if c.kind in ("both", "expense")]
    result = await planner.choose(
        Understanding,
        "Understand the user's ENTIRE message, whether a paragraph, shorthand, question, "
        "or pasted list. Decide their intent. For an unrelated question, report, explanation, "
        "budget or request for analysis of a pasted example, use intent=other with empty arrays. "
        "Never treat the presence of a list as permission to prepare drafts if the user has "
        "asked a different question. A request to check/show what's missing means "
        "compare_only; a list submitted for logging or request to add the rest means "
        "review_missing. A bare dated list of paid items is a diary submission: review_missing "
        "even without a verb. 'Just check' is compare_only; shorthand asking to both check "
        "and add is review_missing. The authenticated backend determines which entries "
        "already exist. 'Add whichever I missed' "
        "is complete authorization to PREPARE ONLY the unmatched drafts; never ask which are "
        "missing or whether to add both. A missing payment account stays empty per purchase. "
        "Ask ONE focused question only for a material uncertainty the tool cannot resolve. "
        "This may be a PARTIAL recollection across several dates, never a complete statement. "
        "Include EVERY purchase, received refund and date section, even if totals differ. "
        "Never reconcile, calculate, filter duplicates or stop at a mismatched total yourself. "
        "Extract direct, non-overlapping verbatim evidence. day = first exact date phrase; "
        "additional_days = all remaining exact date phrases in source order, without the "
        "word Expenses (e.g. day='8 Dec', additional_days=['9 Dec','10 Dec']). "
        "Dates can instead be printed on EVERY row, before or after the price: list each "
        "distinct date only once. Cite the whole numbered row, copy the FULL printed account "
        "including Bank or CC, and keep every repeated purchase even if a time is missing. "
        "A clock is not a price or a subtotal. No headings or totals are required. "
        "One fact per entry across ALL sections. A list can mix purchases (kind=expense) and "
        "incoming refunds (kind=refund). An entry explicitly tagged '(Refund | bank / UPI)' "
        "means a received refund unless contradicted by its status; an expected/pending refund "
        "is not received. For a refund put ONLY the payer/merchant in purchase, not 'Refund'. "
        "Put 'Refund: ₹…' and 'Total spending: ₹…' in checks with empty account, NOT purchases. "
        "For 'Cafe 27 – ₹48 (Food | Birch / UPI)', purchase='Cafe 27' and account='Birch'. "
        "RuPay and UPI are payment rails, not another account. Respect explicit category hints "
        "(Food to the available dining category, Grocery to Groceries). Trailing checks in a "
        "multi-day list normally cover the whole list: leave check.day empty. Set check.day only "
        "for an explicitly daily subtotal or a subtotal inside a date section before the next. "
        "For numbered lists, source is JUST '#N' if that entire numbered line describes one "
        "fact. Example: for '#2 Notebook – ₹52 (Oak)' set source='#2', purchase='Notebook', "
        "account='Oak'. For '#4 Grand total: ₹65' set source='#4', account=''. Keep "
        "all original spelling and leading zeroes in the day. Never copy '#N text'. "
        "For prose use exact short quotes, one per purchase, "
        "which cover its price and tender. Example: in 'On 4 May I paid ₹8 for tea using Oak "
        "and ₹16 for bread on Elm CC', the two sources are '₹8 for tea using Oak' and "
        "'₹16 for bread on Elm CC'; purchase labels are 'tea' and 'bread', accounts are "
        "'Oak' and 'Elm CC', and day is '4 May'. Never include prices in purchase labels. "
        "purchase and account = exact "
        "substrings, empty account if absent. Category is a catalog name or null. "
        "checks = exact subtotal and grand total clauses; account = verbatim label, empty for "
        "grand total. Cite each financial detail exactly once. Do not quote the category "
        "catalog, date heading or conversational instructions as purchases or totals. "
        "Original text left outside the facts is checked separately. "
        "Return clarify for other mixed operations or restrictions you cannot express. "
        "Never guess money, mark items as already recorded, or claim to save anything.",
        {
            # The probe supplies identical text once, with unambiguous line IDs.
            **({"message": clean(message)} if not probe or "\n" not in message else {}),
            "categories": categories,
            "numbered_lines": [
                f"#{i} {line.strip()}"
                for i, line in enumerate((s for s in clean(message).splitlines() if s.strip()), 1)
            ]
            if "\n" in message
            else [],
        },
    )
    if result.intent == "other":
        if probe:
            raise NotDiary
        return answer("What would you like to check?", "Which entries would you like to compare?")
    if result.intent == "clarify":
        return answer("One detail to check", result.question or "Which purchases should I compare?")
    try:
        validated = verify(message, today, result)
    except ReportIssue as e:
        return answer("Check the expense list", str(e))
    purchases, leftover = validated.purchases, validated.leftover
    use_listed = False
    if leftover:
        remainder = await planner.choose(
            Remainder,
            "Interpret unassigned words in context. If they are just conversational wording "
            "for the SAME requested action, return same_request. If they ask for comparison "
            "only, return compare_only even if they also say to trust the listed amounts. "
            "'Whichever I missed' or 'the rest' is NOT an ambiguous "
            "selection: the ledger comparison will resolve it, so return same_request. "
            "Use use_listed_amounts ONLY when the user's unassigned words explicitly say to "
            "trust the itemized amounts rather than the written totals. This never permits a save. "
            "For any additional purchase, excluded item, uncertainty "
            "or conflicting meaning, return needs_review and a focused clarification. "
            "Never ignore an unpriced purchase, or expand comparison into permission to add.",
            {"message": clean(message), "unassigned": leftover, "intent": result.intent},
        )
        if remainder.role == "needs_review":
            return answer(
                "One detail to check", remainder.question or f"What did “{leftover[:90]}” mean?"
            )
        if remainder.role == "compare_only":
            result.intent = "compare_only"
        use_listed = remainder.role == "use_listed_amounts"
    days = sorted({p.day for p in purchases})
    # Read only the dates actually mentioned, including for partial recall. Other
    # ledger entries on those days are not errors or part of the user's totals.
    posted_days = await asyncio.gather(*(read_day(d) for d in days))
    available: list[MatchEntry] = []
    for day, posted in zip(days, posted_days, strict=True):
        if len(posted) > 500:
            return answer(
                "Couldn’t check the whole list",
                f"Too many entries on {day:%d %b} to compare. Nothing was prepared.",
            )
        for r in posted:
            direction = r.get("direction", "expense")
            if direction not in ("expense", "income"):
                continue
            if direction == "income" and not posted_refund_label(
                r.get("merchant"), r.get("category")
            ):
                continue
            available.append(
                MatchEntry(
                    day,
                    direction,
                    r.get("merchant") or "",
                    str(r["account_id"]),
                    r["amount_paise"],
                    ledger_clock(r.get("occurred_at")),
                )
            )
    income_categories = {
        key(c.name): c.name for c in ctx.categories if c.kind in ("income", "both")
    }
    refund_category = next(
        (
            income_categories[k]
            for k in ("refund", "refunds", "other income")
            if k in income_categories
        ),
        None,
    )
    accounts = {str(a.id): a.name for a in ctx.accounts}
    listed = []
    for p in purchases:
        credit = p.kind == "refund"
        listed.append(
            MatchEntry(
                p.day,
                "income" if credit else "expense",
                f"Refund from {p.merchant}" if credit else p.merchant,
                resolve(p.tender, ctx),
                p.amount,
                p.clock,
            )
        )
    # Reserve timed matches before an undated-time row can use the same receipt.
    # A date-only ledger timestamp does not prove a different printed time is a duplicate.
    matched: set[int] = set()
    for i in sorted(range(len(listed)), key=lambda i: not listed[i].clock):
        row = listed[i]
        for j, receipt in enumerate(available):
            if row.shared_fields(receipt) == 3 and (not row.clock or row.clock == receipt.clock):
                matched.add(i)
                available.pop(j)  # Each receipt can cover only one pasted row.
                break
    items: list[dict[str, Any]] = []
    possible = unknown = repeated_count = 0
    for i, (p, row) in enumerate(zip(purchases, listed, strict=True)):
        if i in matched:
            continue
        state = "missing"
        context = ""
        if not row.account:
            state = "account"
            unknown += 1
        else:
            # The other pasted occurrence might come later if its exact time secured a receipt.
            repeat = next(
                (
                    other
                    for j, other in enumerate(listed)
                    if j != i
                    and (j < i or j in matched)
                    and row.shared_fields(other) == 3
                    and (not row.clock or not other.clock or row.clock == other.clock)
                ),
                None,
            )
            if repeat:
                context = repeat.context("Also in this list", accounts)
                repeated_count += 1
            else:
                # Three equal fields with an unverified time outrank a two-field resemblance.
                score, candidate = max(
                    ((row.shared_fields(r), r) for r in available),
                    key=lambda pair: pair[0],
                    default=(0, row),
                )
                if score >= 2:
                    context = candidate.context("Similar entry already in ledger", accounts)
            if context:
                state = "possible"
                possible += 1
        category = (
            refund_category
            if p.kind == "refund"
            else purchase_category(p.raw, p.category, categories, merchant=p.merchant)
        )
        items.append(
            {
                "text": p.raw,
                "comparison": state,
                **({"match_context": context} if context else {}),
                "draft": {
                    "kind": row.direction,
                    "description": row.merchant,
                    "amount_paise": p.amount,
                    "category": category,
                    "occurred_on": p.day.isoformat(),
                    **({"occurred_time": p.clock} if p.clock else {}),
                    "account_id": row.account,
                    "tags": list(grounded_chat_tags(p.raw, p.merchant, category))[:8]
                    if p.kind == "expense"
                    else [],
                },
            }
        )
    spending = [p for p in purchases if p.kind == "expense"]
    returned = [p for p in purchases if p.kind == "refund"]
    total = rupees(sum(p.amount for p in spending))
    label = (
        f"{days[0]:%d %b %Y}"
        if len(days) == 1
        else f"{days[0]:%d %b %Y} – {days[-1]:%d %b %Y} ({len(days)} dates)"
    )
    checked = f"{label}: {len(spending)} purchases · {total}"
    if returned:
        checked += (
            f"; {len(returned)} incoming refund{'s' if len(returned) != 1 else ''} · "
            f"{rupees(sum(p.amount for p in returned))}"
        )
    checked += ". "
    summary = (
        checked + f"{len(matched)} already recorded; {len(items) - possible - unknown} missing; "
        f"{possible} possible matches; {unknown} need a payment account."
    )
    if validated.matching_totals and not validated.discrepancies:
        summary += " The totals you supplied match the listed purchases."
    if repeated_count:
        summary += (
            " A payment appears more than once in your list. Skip the repeated row "
            "if it was one payment, or save it separately if you paid twice."
        )

    def preview(parts: list[str], limit: int) -> str:
        # Keep complete rows and counts; saved chat replies have a 4,000-character limit.
        shown: list[str] = []
        used = 0
        for part in parts:
            if used + len(part) + 20 > limit:
                return "; ".join([*shown, f"… {len(parts) - len(shown)} more"])
            shown.append(part)
            used += len(part) + 2
        return "; ".join(shown)

    def details(limit: int) -> str:
        return preview(
            [
                (f"{p['draft']['occurred_on']} " if len(days) > 1 else "")
                + f"{p['draft']['description']} ({p['comparison']})"
                + (f" — {p['match_context']}" if "match_context" in p else "")
                for p in items
            ],
            limit,
        )

    if validated.discrepancies:
        warnings = preview(validated.discrepancies + validated.matching_totals, 2400)
        if not use_listed or result.intent == "compare_only":
            advice = (
                " Nothing was added."
                if result.intent == "compare_only" or not items
                else " Nothing was added. Correct the totals, or use Add a detail to say "
                "“use the listed amounts” and review the missing purchases."
            )
            detail = details(3950 - len(summary + warnings + advice))
            return answer(
                "Listed purchases checked — totals differ",
                summary + " " + warnings + advice + (" " + detail if detail else ""),
                "answer" if result.intent == "compare_only" or not items else "clarify",
            )
        summary += " Using the listed amounts, not the conflicting totals."
    if not items or result.intent == "compare_only":
        detail = details(3950 - len(summary))
        return answer(
            "Expense list checked",
            summary + (" " + detail if detail else "") + " Nothing was added.",
            "answer",
        )
    return {
        "kind": "batch_draft",
        "title": "Expense list checked",
        "text": summary,
        "reconciliation": summary,
        "items": items,
        "rows": [],
    }
