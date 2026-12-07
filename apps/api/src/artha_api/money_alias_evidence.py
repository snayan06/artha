"""Read-only, per-request evidence for a proposed expense's payment account."""

from __future__ import annotations

import re
from datetime import datetime
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import HTTPException

from .auth import AuthContext
from .money_capture_values import capture_values, date_heading
from .schemas import CaptureContextResponse
from .supabase_rest import SupabaseRestClient

# Never apply a vote from a truncated history: older contradictory evidence matters.
_LIMIT = 120
_IST = ZoneInfo("Asia/Kolkata")
_PHRASE = re.compile(
    r"(?<![\w'-])(?P<issuer>[a-z]{2,30})[ \t]+(?P<type>cc|credit[ \t]+card|bank)(?![\w'-])",
    re.I | re.ASCII,
)
_CONFLICT = re.compile(
    r"\b(?:cash|cards?|cc|bank|upi|wallet|debit|credit|cheque|check|cashback|"
    r"split|shared|transfer(?:red)?|repay\w*|bill|refund\w*|instead|except|"
    r"not|never|no|either|or|and|maybe|might|will|pending|balance|owe\w*|"
    r"what|who|where|when|why|which|how|did|does|do|can|could|should|would|"
    r"show|list|compare|total|tell|find|whether|without|nahi|nahin|voucher)\b|"
    r"\b\w+n['’]t\b|[?/|&→;\n\r]|->",
    re.I,
)
_TENDER_PREP = re.compile(
    r"\b(?:paid\s+)?(?:by|via|with|using|from|on)\s+(?:my\s+)?$|\bpaid\s+(?:my\s+)?$",
    re.I,
)
_OTHER_RAIL = re.compile(r"\b(?:paid\s+in|via|using|from|by|with|on)\b", re.I)
_GENERIC = set("my our the your a an credit debit bank card cc other cash wallet account".split())


def _phrase(message: str) -> re.Match[str] | None:
    """One exact issuer+type span in a tender position; no open-ended nickname mining."""
    matches = list(_PHRASE.finditer(message))
    if len(matches) != 1 or matches[0]["issuer"].casefold() in _GENERIC:
        return None
    # Dates may follow a terminal tender. Use the existing capture grammar to reject
    # ungrounded/extra numbers; never drop a digit from the original message.
    values = capture_values(message, datetime.now(_IST).date(), ())
    if not values:
        return None
    clean = values.without_date
    match = _PHRASE.search(clean)
    if match is None:
        return None
    before, after = clean[: match.start()], clean[match.end() :]
    if _CONFLICT.search(before + " " + after) or _CONFLICT.search(match["issuer"]):
        return None
    prep = _TENDER_PREP.search(before)
    if prep is None:
        # A terminal shorthand needs a purchase description and is not the shop
        # in "120 at Cedar Bank". Prefer a missing suggestion to guessing a merchant.
        if (
            not re.fullmatch(r"(?:\s+se)?[\s,.!]*", after)
            or not re.search(r"[a-zA-Z]", before)
            or re.search(r"\b(?:at|for|to|near|outside|inside|in)\b[^,]*$", before)
        ):
            return None
    elif after.strip(" ,.\t!") and not re.match(r"^\s+(?:for|at|se)\b", after):
        return None  # "via Cedar Bank Road" does not name a saved payment method.
    rest = before[: prep.start()] if prep else before
    if _OTHER_RAIL.search(rest + " " + after):
        return None
    return matches[0]


def _key(match: re.Match[str]) -> str:
    return " ".join(match[0].casefold().split())


def _eligible(
    match: re.Match[str], message: str, accounts: dict[UUID, str], cards: frozenset[UUID]
) -> UUID | None:
    issuer = match["issuer"].casefold()
    # A new account containing this issuer (even a different kind, or a nickname
    # that is an exact literal match) makes past associations insufficient.
    labels = {key: re.findall(r"[^\W_]+", name.casefold()) for key, name in accounts.items()}
    options = [key for key, words in labels.items() if issuer in words]
    if len(options) != 1:
        return None
    key = options[0]
    words = labels[key]
    if words[0] != issuer or not re.fullmatch(r"[a-zA-Z]+(?: +[a-zA-Z]+){0,7}", accounts[key]):
        return None  # Never synthesize digits, punctuation, or instructions from a label.
    if match["type"].casefold() != "bank" and key not in cards:
        return None
    if match["type"].casefold() == "bank" and key in cards and "bank" not in words:
        return None
    outside = message[: match.start()] + " " + message[match.end() :]
    tokens = set(re.findall(r"[^\W_]+", outside.casefold()))
    if any(
        tokens.intersection(words) - _GENERIC for other, words in labels.items() if other != key
    ):
        return None
    return key


async def load_aliases(
    client: SupabaseRestClient, auth: AuthContext, context: CaptureContextResponse, message: str
) -> dict[str, UUID]:
    """Expose only an exact, current phrase and its proven active account; never raw history."""
    # The caller has already selected capture. A bounded paste may contain several
    # expense lines under one date, but a continuation fragment is not an expense.
    lines = [line.strip() for line in message.splitlines() if line.strip()]
    if not lines or len(lines) > 9:
        return {}
    today = datetime.now(_IST).date()
    if len(lines) > 1 and date_heading(lines[0], today) is not None:
        lines = lines[1:]
    if len(lines) > 8 or (len(lines) > 1 and any(not capture_values(s, today, ()) for s in lines)):
        return {}
    try:
        owner = str(UUID(auth.user_id))
        accounts = {UUID(str(a.id)): a.name for a in context.accounts}
        cards = frozenset(UUID(str(a.id)) for a in context.accounts if a.kind == "credit_card")
        banks = {UUID(str(a.id)) for a in context.accounts if a.kind == "bank"}
        candidates = {
            _key(match): source
            for line in lines
            if (match := _phrase(line))
            and (source := _eligible(match, line, accounts, cards))
            and (source in cards or source in banks)
        }
        if not candidates:
            return {}
        # The client's bearer token enforces owner RLS. Filters additionally bind
        # the authenticated user; no private wording is ever placed in a request URL.
        rows = await client.request(
            "GET",
            "money_chat_messages",
            params={
                "select": "owner_id,household_id,status,text,receipt_id,"
                "kind:draft->>kind,source:draft->>source_account_id",
                "owner_id": f"eq.{owner}",
                "status": "eq.confirmed",
                "receipt_id": "not.is.null",
                "draft->>kind": "eq.expense",
                "limit": str(_LIMIT + 1),
            },
        )
        if not isinstance(rows, list) or len(rows) > _LIMIT:
            return {}
        receipts: dict[UUID, tuple[str, UUID, UUID]] = {}
        for row in rows:
            if row["owner_id"] != owner or row["status"] != "confirmed" or row["kind"] != "expense":
                return {}
            note = row["text"]
            historical = _phrase(note)
            if historical is None or (alias := _key(historical)) not in candidates:
                continue
            # Do not count an ambiguous historical mention as positive evidence.
            if _eligible(historical, note, accounts, cards) != candidates[alias]:
                continue
            receipt = UUID(row["receipt_id"])
            value = (alias, UUID(row["household_id"]), UUID(row["source"]))
            if receipt in receipts and receipts[receipt] != value:
                return {}
            receipts[receipt] = value
        if len(receipts) < 2:
            return {}
        posted = await client.request(
            "GET",
            "transactions",
            params={
                "select": "id,household_id,created_by,status,direction,account_id",
                "id": "in.(" + ",".join(map(str, receipts)) + ")",
                "created_by": f"eq.{owner}",
                "status": "eq.posted",
                "direction": "eq.expense",
                "limit": str(len(receipts)),
            },
        )
        if not isinstance(posted, list):
            return {}
        seen: dict[str, set[UUID]] = {}
        conflicts: set[str] = set()
        for transaction in posted:
            receipt = UUID(transaction["id"])
            account = UUID(transaction["account_id"])
            alias, household, reviewed = receipts[receipt]
            if (
                transaction["created_by"] != owner
                or transaction["status"] != "posted"
                or transaction["direction"] != "expense"
                or household != UUID(transaction["household_id"])
            ):
                return {}
            if account != reviewed or account != candidates[alias]:
                conflicts.add(alias)
            seen.setdefault(alias, set()).add(receipt)
        return {
            alias: candidates[alias]
            for alias, ids in seen.items()
            if len(ids) >= 2 and alias not in conflicts
        }
    except (HTTPException, KeyError, ValueError, TypeError, AttributeError):
        return {}  # Optional help: no logs containing private text and no writes/fallback guesses.


def evidence_message(
    message: str,
    proposed_account: UUID | None,
    aliases: dict[str, UUID],
    accounts: dict[UUID, str],
    credit_card_ids: frozenset[UUID],
) -> str:
    """For expense-source validation only. Cannot supply an absent or different proposal."""
    if not aliases or proposed_account is None or (match := _phrase(message)) is None:
        return message
    if (
        aliases.get(_key(match)) != proposed_account
        or _eligible(match, message, accounts, credit_card_ids) != proposed_account
    ):
        return message
    name = accounts[proposed_account]
    if proposed_account in credit_card_ids:
        name += " credit card"
    return message[: match.start()] + name + message[match.end() :]
