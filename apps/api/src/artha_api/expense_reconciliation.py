"""Review a dated expense list against posted expenses. This tool has no write capability."""

import re
from collections import Counter, defaultdict
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import date
from decimal import Decimal
from typing import Any, Literal

from pydantic import Field

from .money_agent import Planner, Shape
from .money_capture_values import date_heading
from .schemas import CaptureContextResponse
from .transaction_metadata import grounded_chat_tags

MAX_ITEMS = 24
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


class Checksum(Shape):
    source: str = Field(min_length=1, max_length=200)
    account: str = Field(max_length=80)  # Empty for a grand total.


class Understanding(Shape):
    intent: Literal["review_missing", "compare_only", "clarify"]
    day: str = Field(max_length=50)
    purchases: list[Fact] = Field(max_length=MAX_ITEMS)
    checks: list[Checksum] = Field(max_length=MAX_ITEMS + 1)
    question: str = Field(max_length=220)


class Remainder(Shape):
    role: Literal["same_request", "compare_only", "needs_review"]
    question: str = Field(max_length=220)


def key(s: str) -> str:
    return " ".join(re.findall(r"[^\W_]+", s.casefold()))


def clean(s: str) -> str:
    return re.sub(r"[\u2060\u200b\ufeff]", "", s).strip()


class ReportIssue(ValueError):
    """Safe, owner-visible explanation. Never log the original list."""


@dataclass(frozen=True)
class Purchase:
    raw: str
    merchant: str
    tender: str
    amount: int
    category: str | None


def rupees(paise: int) -> str:
    return "₹" + f"{Decimal(paise) / 100:,.2f}".removesuffix(".00")


def literal_amount(source: str) -> int:
    matches = list(MONEY.finditer(source))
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


def verify(message: str, today: date, result: Understanding) -> tuple[date, list[Purchase], str]:
    # The model decides what each phrase means, even for a paragraph (no list structure
    # required). Code checks the evidence; it never replaces a model decision with a guess.
    source = clean(message)
    rest = source
    lines = list(re.finditer(r"[^\r\n]+", source))
    lines = [m for m in lines if m[0].strip()]

    def consume(quote: str, *, anchors: tuple[str, ...] | None = None) -> str:
        nonlocal rest
        quote = clean(quote)
        if ref := re.fullmatch(r"#(\d{1,3})(?:\s+(.+))?", quote):
            index = int(ref[1]) - 1
            if not 0 <= index < len(lines):
                raise ReportIssue("I couldn’t verify a reference to the original message.")
            start, quote = lines[index].start(), lines[index][0]
            if ref[2] and ref[2].strip() != quote.strip():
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
        return quote

    day = date_heading(result.day, today)
    if not day:
        raise ReportIssue("Which date were these purchases made?")
    if not result.purchases:
        raise ReportIssue("Which purchases should I check?")
    consume(result.day)
    items = []
    groups: Counter[str] = Counter()
    for fact in result.purchases:
        raw = consume(fact.source, anchors=(fact.purchase, fact.account))
        price = literal_amount(raw)
        merchant, tender = key(fact.purchase), key(fact.account)
        anchored = " " + key(raw) + " "
        if (
            not price
            or not merchant
            or f" {merchant} " not in anchored
            or (tender and f" {tender} " not in anchored)
            or re.search(
                r"\b(?:refund|repayment|card bill|total|unpaid|pending|failed|reversed|"
                r"budget|salary|transfer)\b",
                raw,
                re.I,
            )
            or (tender and merchant == tender)
        ):
            raise ReportIssue(f"Is “{raw[:100]}” a separate completed purchase? Please check it.")
        # An account-only subtotal is not a purchase, even if the model presented it as one.
        amount_match = MONEY.search(raw)
        assert amount_match
        if not raw[amount_match.end() :].strip() and raw[: amount_match.start()].rstrip().endswith(
            (":", "=")
        ):
            raise ReportIssue(f"Is “{raw[:100]}” a subtotal or a purchase?")
        groups[tender] += price
        items.append(Purchase(raw, fact.purchase, fact.account, price, fact.category))
    seen = set()
    for check in result.checks:
        raw = consume(check.source, anchors=(check.account,))
        tender = key(check.account)
        # A grand-total caption names no payment account. Trust its printed label
        # rather than a model that copied the caption (or its price) as the tender.
        if key(MONEY.sub("", raw)) in {"total", "grand total", "overall total"}:
            tender = ""
        if tender in seen or (tender and f" {tender} " not in " " + key(raw) + " "):
            raise ReportIssue(f"Please check the subtotal in “{raw[:100]}”.")
        seen.add(tender)
        stated = literal_amount(raw)
        actual = groups.get(tender) if tender else sum(groups.values())
        if stated != actual:
            detail = rupees(actual) if actual is not None else "no matching purchases"
            raise ReportIssue(
                f"{check.account if tender else 'Grand total'}: the list says {rupees(stated)}, "
                f"but I found {detail}. Nothing was prepared."
            )
    # Spaces, bullet separators and connective words between exact quotes are harmless.
    connectors = set(
        "expenses expense and then on for spending purchases i paid spent using".split()
    )
    leftover = " / ".join(s.strip() for s in rest.split("\x00") if set(key(s).split()) - connectors)
    if re.search(r"[0-9₹$€£]", leftover):
        raise ReportIssue(f"Which payment does “{leftover[:100]}” refer to? Nothing was prepared.")
    return day, items, leftover


def resolve(tender: str, ctx: CaptureContextResponse) -> str | None:
    words = key(tender).split()
    card = "cc" in words or "card" in words and "debit" not in words
    tokens = set(words) - {"bank", "cc", "credit", "debit", "card", "account", "upi"}
    candidates = [
        a
        for a in ctx.accounts
        if (not card or a.kind == "credit_card")
        and (card or not ({"bank", "debit", "upi"} & set(words)) or a.kind == "bank")
    ]
    exact = [a for a in candidates if key(a.name) == key(tender)]
    matches = exact or [a for a in candidates if tokens and tokens <= set(key(a.name).split())]
    return str(matches[0].id) if len(matches) == 1 else None


async def reconcile(
    message: str,
    today: date,
    planner: Planner,
    ctx: CaptureContextResponse,
    read_day: Callable[[date], Awaitable[list[dict[str, Any]]]],
) -> dict[str, Any]:
    def answer(title: str, text: str, kind: str = "clarify") -> dict[str, Any]:
        return {"kind": kind, "title": title, "text": text, "rows": []}

    categories = [c.name for c in ctx.categories if c.kind in ("both", "expense")]
    result = await planner.choose(
        Understanding,
        "Understand the user's ENTIRE message, whether a paragraph, shorthand, question, "
        "or pasted list. Decide their intent. A request to check/show what's missing means "
        "compare_only; a list submitted for logging or request to add the rest means "
        "review_missing. A bare dated list of paid items is a diary submission: review_missing "
        "even without a verb. 'Just check' is compare_only; shorthand asking to both check "
        "and add is review_missing. The authenticated backend determines which entries "
        "already exist. 'Add whichever I missed' "
        "is complete authorization to PREPARE ONLY the unmatched drafts; never ask which are "
        "missing or whether to add both. A missing payment account stays empty per purchase. "
        "Ask ONE focused question only for a material uncertainty the tool cannot resolve. "
        "Extract direct, non-overlapping verbatim evidence. day = the exact date phrase. "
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
        "Return clarify for mixed operations or restrictions you cannot express. "
        "Never guess money, mark items as already recorded, or claim to save anything.",
        {
            "message": clean(message),
            "categories": categories,
            "numbered_lines": [
                f"#{i} {line.strip()}"
                for i, line in enumerate((s for s in clean(message).splitlines() if s.strip()), 1)
            ]
            if "\n" in message
            else [],
        },
    )
    if result.intent == "clarify":
        return answer("One detail to check", result.question or "Which purchases should I compare?")
    try:
        day, purchases, leftover = verify(message, today, result)
    except ReportIssue as e:
        return answer("Check the expense list", str(e))
    if leftover:
        remainder = await planner.choose(
            Remainder,
            "Interpret unassigned words in context. If they are just conversational wording "
            "for the SAME requested action, return same_request. If they ask for comparison "
            "only, return compare_only. 'Whichever I missed' or 'the rest' is NOT an ambiguous "
            "selection: the ledger comparison will resolve it, so return same_request. "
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
    posted = await read_day(day)
    if len(posted) > 500:
        return answer(
            "Couldn’t check the whole day",
            "Too many entries to compare safely. Nothing was prepared.",
        )
    pool: dict[tuple[str, int], Counter[str]] = defaultdict(Counter)
    for r in posted:
        pool[(str(r["account_id"]), r["amount_paise"])][key(r.get("merchant") or "")] += 1
    remaining = []
    recorded = 0
    for p in purchases:
        cat = p.category
        account = resolve(p.tender, ctx)
        bucket = pool[(account or "", p.amount)]
        label = key(p.merchant)
        if account and bucket[label] > 0:
            bucket[label] -= 1
            recorded += 1
        else:
            remaining.append((p, cat if cat in categories else None, account))
    items: list[dict[str, Any]] = []
    possible = unknown = 0
    for p, category, account in remaining:
        state = "missing"
        if not account:
            state = "account"
            unknown += 1
        elif sum(pool[(account, p.amount)].values()):
            state = "possible"
            possible += 1
        items.append(
            {
                "text": p.raw,
                "comparison": state,
                "draft": {
                    "kind": "expense",
                    "description": p.merchant,
                    "amount_paise": p.amount,
                    "category": category,
                    "occurred_on": day.isoformat(),
                    "account_id": account,
                    "tags": list(grounded_chat_tags(p.raw, p.merchant, category))[:8],
                },
            }
        )
    total = rupees(sum(p.amount for p in purchases))
    checked = f"{day:%d %b %Y}: {len(purchases)} purchases · {total}. "
    summary = (
        checked + f"{recorded} already recorded; {len(items) - possible - unknown} missing; "
        f"{possible} possible matches; {unknown} need a payment account."
    )
    if not items or result.intent == "compare_only":
        detail = "; ".join(f"{p['draft']['description']} ({p['comparison']})" for p in items)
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
