"""Ground read-only tool arguments in the question and the owner's real report vocabulary."""

from __future__ import annotations

import re
from calendar import month_abbr, month_name
from datetime import date
from uuid import UUID

from .money_agent import AgentRequest, Plan, Scope, _mentioned_accounts, prior_month, resolve_scope
from .schemas import CaptureContextResponse


def key(text: str) -> str:
    return " ".join(re.findall(r"\w+", text.casefold().replace("&", " and ")))


def mentions(text: str, term: str) -> bool:
    return bool(term and f" {key(term)} " in f" {key(text)} ")


# Only map into a real category of the correct direction. Two matches require clarification.
ALIASES = {
    "food and dining": {"food", "dining", "dinning", "restaurant", "restaurants", "meals"},
    "groceries": {"grocery", "groceries", "grocerie", "grocerries"},
    "transport": {"transportation", "commute", "commuting", "transit"},
    "housing": {"housing", "rent"},
    "health": {"healthcare", "health care", "medical"},
    "entertainment": {"entertainment", "entertainmnt"},
}
FAMILIES = {"dining": "food and dining", "food": "food and dining"}
REFUND = re.compile(r"\brefund(?:ed|s)?\b", re.I)
QUESTION = re.compile(
    r"[?]|\b(?:show|list|find|track|any|did i|did my|what|which|how|have i|total|received any)\b",
    re.I,
)
BALANCE = re.compile(
    r"\b(?:balances?|amount owed|available credit|money (?:is )?(?:in|left in)|"
    r"how much (?:is |do i have |money do i have )in)\b",
    re.I,
)
FOLLOWUP = re.compile(
    r"^(?:and\b|what about\b|how about\b|how much of (?:that|it|those)\b|"
    r"of (?:that|those)\b|break (?:it|that) down\b|what (?:about|was) (?:that|it)\b)",
    re.I,
)
_UNSUPPORTED_METRIC = re.compile(
    r"\b(?:afford|forecast|project(?:ed|ion)?|predict|pending|owe|budget|pension|"
    r"invest(?:ment|ing)?|tax(?:es)?|net worth|interest rate|average|median|minimum|"
    r"maximum|smallest|per day|should i|can i|will i)\b",
    re.I,
)
_LEDGER_WORD = re.compile(
    r"\b(?:spend|spent|spending|cost|expenses?|income|earned|earnings|salary|"
    r"purchases?|merchants?|paid|payments?|compare|comparison|refunds?|refunded)\b",
    re.I,
)


def supported_metric(message: str, plan: Plan, followup: bool, category: str | None) -> bool:
    """A model's selection alone is not proof that the requested metric is implemented."""
    if _UNSUPPORTED_METRIC.search(message):
        return False
    if not (category or followup or _LEDGER_WORD.search(message)):
        return False
    if plan.action == "income" and re.search(r"\b(?:spent|spending|expenses?)\b", message, re.I):
        return False
    if plan.action in {"spending", "merchants", "compare"} and re.search(
        r"\b(?:income|salary|earned|earnings)\b", message, re.I
    ):
        return False
    return True


def initial_scope(req: AgentRequest) -> tuple[Scope, bool]:
    """Only explicit elliptical questions inherit a prior snapshot, never override UI filters."""
    follow = bool(FOLLOWUP.search(req.message.strip()))
    if not follow or req.previous_report is None:
        return req.scope.model_copy(), follow
    prev = req.previous_report.scope
    base = Scope(
        month=prev.month,
        category=req.scope.category or prev.category,
        account_id=req.scope.account_id or prev.account_id,
        search=req.scope.search or prev.search,
    )
    return base, True


def relative_month(text: str, today: date, selected: Scope) -> str | None:
    words = text.casefold()
    if "this month" in words and "last month" not in words:
        return today.strftime("%Y-%m")
    if "last month" in words and "this month" not in words:
        return prior_month(today.strftime("%Y-%m"))
    numeric: set[str] = set(re.findall(r"\b(?:19|20)\d{2}-(?:0[1-9]|1[0-2])\b", words))
    if len(numeric) == 1:
        return numeric.pop()
    years = set(re.findall(r"\b(?:19|20)\d{2}\b", words))
    months = {
        i
        for i in range(1, 13)
        if re.search(
            rf"\b(?:{month_name[i]}|{month_abbr[i]})\b",
            re.sub(r"\bmay\s+(?:i|we|you)\b", "", words),
            re.I,
        )
    }
    if len(months) == 1 and len(years) < 2:
        return f"{next(iter(years), selected.month[:4])}-{months.pop():02d}"
    return None


_SUBJECT = re.compile(
    r"\b(?:spen(?:d|t|ding)\s+on|how much of (?:that|it|those) was|"
    r"(?:for|in) (?:the )?category)\s+(.+?)(?=\s+(?:this|last|during|in|on|"
    r"from|using|for|with|via|at|and|or)\b|[?.!]|$)",
    re.I,
)


def subject(text: str) -> str | None:
    match = _SUBJECT.search(text)
    if match:
        return match[1].strip(" ?.!")
    if re.search(r"\b(?:spend|spending|spent)\b", text, re.I):
        delayed = re.search(
            r"\bon\s+([^?.!]+?)(?=\s+(?:from|using|via|during|in)\b|[?.!]|$)", text, re.I
        )
        if delayed:
            return delayed[1].strip()
    return None


def needs_catalog(req: AgentRequest, plan: Plan) -> bool:
    text = req.message
    return bool(
        plan.category
        or plan.search
        or subject(text)
        or plan.action == "refunds"
        or FOLLOWUP.search(text.strip())
        or any(mentions(text, x) for synonyms in ALIASES.values() for x in synonyms)
        or re.search(r"\b(?:accounts?|banks?|cards?|from|using|via|at|merchant)\b", text, re.I)
    )


def named_categories(text: str, names: list[str]) -> set[str]:
    # Consume whole canonical names first. Distinct remaining aliases still count:
    # "Food & Dining" is one category; "food and Groceries" names two.
    remaining = " " + key(text) + " "
    exact = set()
    for n in sorted(names, key=lambda value: -len(key(value))):
        literal = " " + key(n) + " "
        if literal in remaining:
            exact.add(n)
            remaining = remaining.replace(literal, " ")
    return exact | {
        n
        for n in names
        if any(mentions(remaining, a) for a in ALIASES.get(FAMILIES.get(key(n), key(n)), set()))
    }


def verified_scope(
    req: AgentRequest, plan: Plan, base: Scope, today: date, ctx: CaptureContextResponse | None
) -> tuple[Scope | None, str, str | None]:
    """Reject ungrounded narrowing and unsupported filters before issuing any money query."""
    plan = plan.model_copy()
    if not plan.month and plan.action != "compare":
        plan.month = relative_month(req.message, today, base)
    field_error = "Choose one calendar month, category or account. I haven’t changed your filters."
    if not ctx:
        return resolve_scope(base, plan, req.message, today), field_error, None
    direction = "income" if plan.action in ("income", "refunds") else "expense"
    names = [c.name for c in ctx.categories if c.kind in (direction, "both")]
    opts = ", ".join(names[:6])
    cat_error = "Which saved category do you mean?" + (f" For example: {opts}." if opts else "")
    cats = named_categories(req.message, names)
    probe = subject(req.message)
    account_names = {UUID(str(a.id)): a.name for a in ctx.accounts}
    accounts = _mentioned_accounts(req.message, account_names)
    account = base.account_id
    if len(accounts) > 1 or (
        accounts and req.scope.account_id and req.scope.account_id not in accounts
    ):
        return None, "Choose one payment account in the dashboard and ask again.", None
    if accounts:
        account = next(iter(accounts))
    account_label = account_names.get(account) if account else None
    if plan.action == "refunds":
        # Ground a payee mentioned in the question as a literal search. Never answer
        # "refunds from Acme" with the owner's unfiltered refund total.
        merchant = re.search(
            r"\b(?:from|by|at|for)\s+(.+?)(?=\s+(?:this|last|in|during|on|using|via|"
            r"from|with)\b|[?.!]|$)",
            req.message,
            re.I,
        )
        if merchant and (
            relative_month(merchant[1], today, base)
            or key(merchant[1]) in {"this month", "last month"}
        ):
            merchant = None
        if merchant and not (account_label and mentions(merchant[1], account_label)):
            term = merchant[1].strip()
            if not term or len(term) > 100 or re.search(r"\b(?:and|or)\b", term, re.I):
                return (
                    None,
                    "Name one refund source or choose one account in the dashboard.",
                    account_label,
                )
            if base.search and key(base.search) != key(term):
                return None, field_error, account_label
            plan.search = term
        elif not merchant:
            named = (
                re.search(r"\bdid\s+(.+?)\s+refund\s+me\b", req.message, re.I)
                or re.search(
                    r"\b(?:my|any|the|show|list|total)\s+([\w'’.-]+)\s+refunds?\b",
                    req.message,
                    re.I,
                )
                or re.match(r"^\s*([\w'’.-]+)\s+refunds?\b", req.message, re.I)
            )
            if named and key(named[1]) not in {
                "my",
                "any",
                "the",
                "received",
                "recorded",
                "total",
                "all",
                "merchant",
                "card",
                "bank",
                "cash",
                "posted",
                "of",
                "show",
                "list",
                "what",
                "how",
                "which",
                "status",
                "a",
                "were",
                "see",
                "me",
                "many",
                "much",
            }:
                if base.search and key(base.search) != key(named[1]):
                    return None, field_error, account_label
                plan.search = named[1]
        known = set(
            (
                "show list find total my our all of the a an any me i we what which how many "
                "much did do have has was were is are in on at for by from during with using "
                "this last month months account bank card refunds refund refunded receive "
                "received get got back money credit credits credited recorded posted to "
                "please can you and entries about that those them it"
            ).split()
        )
        for value in (account_label, plan.search, base.search, plan.category, base.category):
            if value:
                known.update(key(value).split())
        known.update(m.casefold() for m in (*month_name, *month_abbr))
        numeric = req.message
        for value in (account_label, plan.search):
            if value:
                numeric = re.sub(re.escape(value), "", numeric, flags=re.I)
        numeric = re.sub(r"\b(?:19|20)\d{2}(?:-(?:0[1-9]|1[0-2]))?\b", "", numeric)
        if re.search(r"\d|₹", numeric):
            return (
                None,
                "I can total refunds for a month, not match a particular amount or day.",
                account_label,
            )
        if any(word not in known and not word.isdecimal() for word in key(req.message).split()):
            return (
                None,
                (
                    "Which refund source should I check? Try “Show refunds from the shop name "
                    "this month”, or “Show all refunds this month”."
                ),
                account_label,
            )
    proposed = plan.category
    # A typed category alias is not a free-text/merchant query.
    if plan.search and cats and named_categories(plan.search, names) == cats:
        plan.search = None
    if plan.search and account_label and key(plan.search) == key(account_label):
        plan.search = None
    if len(cats) > 1:
        return None, cat_error, account_label
    category = next(iter(cats), None)
    if category:
        conjunctions = key(req.message).removeprefix("and ").replace(key(category), " ")
        if re.search(r"\b(?:and|or)\b", conjunctions):
            return None, cat_error, account_label
    if FOLLOWUP.search(req.message.strip()) and not (
        category
        or accounts
        or relative_month(req.message, today, base)
        or plan.search
        or _LEDGER_WORD.search(req.message)
    ):
        return None, "Which category, account or month would you like to use?", account_label
    if proposed and not (
        category
        and (
            category.casefold() == proposed.casefold()
            or named_categories(proposed, names) == {category}
        )
    ):
        if not (base.category and base.category.casefold() == proposed.casefold()):
            return None, cat_error, account_label
    # Unknown category wording must not fall through to an indiscriminate text search/zero.
    if (
        probe
        and not category
        and not (plan.search and re.search(r"\b(?:merchant|at)\b", req.message, re.I))
    ):
        return None, cat_error, account_label
    if category and req.scope.category and category.casefold() != req.scope.category.casefold():
        return None, field_error, account_label
    if plan.search and not (
        base.search
        and plan.search.casefold() == base.search.casefold()
        or plan.action == "refunds"
        or re.search(r"\b(?:merchant|at|from|label(?:led)?|search)\b", req.message, re.I)
    ):
        return None, cat_error, account_label
    if account is None and re.search(r"\b(?:bank|account|card)\b", req.message, re.I):
        return None, "Which saved account do you mean? Select it in the dashboard.", None
    # Grounded category names need not appear verbatim in the question ("food" -> Food & Dining).
    base = base.model_copy(update={"category": category or base.category, "account_id": account})
    plan.category = None
    return resolve_scope(base, plan, req.message, today), field_error, account_label


def scope_text(scope: Scope, account_label: str | None) -> str:
    day = date.fromisoformat(scope.month + "-01")
    parts = [
        scope.category or "All categories",
        day.strftime("%B %Y"),
        account_label or ("Selected account" if scope.account_id else "All accounts"),
    ]
    if scope.search:
        parts.append(f"Search: {scope.search}")
    return " · ".join(parts)
