"""A read-only written review. Resolve model-authored claims against local evidence."""

import re
from collections.abc import AsyncIterator
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from .money_adk import orchestrate
from .money_agent import Planner, PlannerError
from .monthly_analyst import Evidence, evidence
from .review_window import ReviewWindow


class StoryParagraph(BaseModel):
    text: str
    entries: list[UUID]


class MonthlyStory(BaseModel):
    mode: Literal["analyst", "calculated"]
    paragraphs: list[StoryParagraph]


class StoryDraft(BaseModel):
    model_config = ConfigDict(extra="forbid")
    paragraphs: list[Annotated[str, Field(min_length=1, max_length=700)]] = Field(
        min_length=1, max_length=3
    )


_INSTRUCTION = """Write one short paragraph about recorded personal purchase spending.
Decide which relationships matter. Compose sentences using the grammar below.
Use the supplied anonymous fact keys. Local code replaces tokens with names and verified figures.
Each paragraph is a string. End each sentence with a full stop. Separate sentences with a space.
Subject: {f0} or {f0} ({f0.amount}). Replace f0 with any supplied key.
Compound subject: both {f0} and {f1}. Use distinct categories only.
Use any of these predicates with a subject:
  accounted for / represented / made up  +  all / more than half / exactly half / less than half
  +  of recorded personal spending.
  exceeded / matched / was less than  +  another subject. Compare distinct categories only.
For a compound subject, use only a share of recorded personal spending.
You can also state: {f0} totalled {f0.amount}.
Optional sentence opening: In this period, / By comparison, / In total,
Use one or two sentences. Stop after a clear comparison or share. Do not restate it as a total.
An amount token always belongs to its own subject. Never use a third fact to represent a sum.
Example of syntax only: {f2} ({f2.amount}) represented more than half of recorded personal spending.
Do not use the example as evidence. Do not add unverified motives, trends, advice or amounts."""

_KEY = r"\{(f[0-9]+)\}"
_AMOUNT = r"\{(f[0-9]+)\.amount\}"
_OPERAND = re.compile(_KEY + r"(?: \(" + _AMOUNT + r"\))?")
_PREDICATE = re.compile(
    r" (?:accounted for|represented|made up) (all|more than half|exactly half|less than half)"
    r" of recorded personal spending$"
)
_COMPARE = re.compile(r" (exceeded|matched|was less than) ")


def _money(paise: int) -> str:
    return f"₹{paise // 100:,}.{paise % 100:02d}"


def _name(fact: Evidence) -> str:
    if fact.kind == "category":
        return f"your spending in “{fact.label}”"
    if fact.kind == "small":
        return "your share of purchases priced below ₹200"
    return "your share of the largest purchase by personal share"


def _operand(raw: str, facts: dict[str, Evidence]) -> tuple[Evidence, str, str]:
    match = _OPERAND.match(raw)
    if not match or match[1] not in facts or match[2] not in (None, match[1]):
        raise ValueError
    fact = facts[match[1]]
    rendered = _name(fact)
    if match[2]:
        rendered += f" ({_money(fact.amount_paise)})"
    return fact, rendered, raw[match.end():]


def _different_categories(left: Evidence, right: Evidence) -> bool:
    return left.key != right.key and left.kind == right.kind == "category"


def _sentence(
    raw: str, facts: dict[str, Evidence], window: ReviewWindow, purchase_ids: list[UUID],
) -> tuple[str, list[UUID], tuple[str, ...]]:
    """Parse the entire sentence before interpolating any private label."""
    prefix = re.match(r"(In this period, |By comparison, |In total, )", raw)
    opening = prefix[0] if prefix else ""
    raw = raw[len(opening):]
    compound = raw.startswith(("Both ", "both "))
    left, subject, rest = _operand(raw[5:] if compound else raw, facts)
    amount = left.amount_paise
    keys = [left.key]
    if compound:
        if not rest.startswith(" and "):
            raise ValueError
        right, second, rest = _operand(rest[5:], facts)
        if not _different_categories(left, right):
            raise ValueError
        subject = f"both {subject} and {second}"
        amount += right.amount_paise
        keys.append(right.key)
    share = _PREDICATE.fullmatch(rest)
    comparison = _COMPARE.match(rest)
    if share:
        total = window.spend_paise
        if not total or not {
            "all": amount == total,
            "more than half": 2 * amount > total,
            "exactly half": 2 * amount == total,
            "less than half": 2 * amount < total,
        }[share[1]]:
            raise ValueError
        key = ("share", *sorted(keys))
        ids = purchase_ids
    elif compound:
        raise ValueError
    elif comparison:
        right, second, tail = _operand(rest[comparison.end():], facts)
        if tail or not _different_categories(left, right) or not {
            "exceeded": amount > right.amount_paise,
            "matched": amount == right.amount_paise,
            "was less than": amount < right.amount_paise,
        }[comparison[1]]:
            raise ValueError
        rest = comparison[0] + second
        key = ("comparison", *sorted([left.key, right.key]))
        ids = [*left.entries, *right.entries]
    elif rest == " totalled {" + left.key + ".amount}":
        rest = f" totalled {_money(amount)}"
        key = ("amount", left.key)
        ids = left.entries
    else:
        raise ValueError
    text = opening + subject + rest + "."
    return text[0].upper() + text[1:], ids, key


def _verified(draft: StoryDraft, facts: list[Evidence], window: ReviewWindow) -> MonthlyStory:
    by_key = {fact.key: fact for fact in facts}
    purchases = [r.entry.id for r in window.entries if r.entry.kind == "expense"]
    seen: set[tuple[str, ...]] = set()
    paragraphs = []
    for paragraph in draft.paragraphs:
        if not paragraph.endswith("."):
            raise ValueError
        sentences = []
        sources: list[UUID] = []
        for raw in paragraph[:-1].split(". "):
            text, ids, key = _sentence(raw, by_key, window, purchases)
            if key in seen:
                raise ValueError
            seen.add(key)
            sentences.append(text)
            sources.extend(ids)
        paragraphs.append(StoryParagraph(
            text=" ".join(sentences), entries=list(dict.fromkeys(sources))
        ))
    if not any(key[0] != "amount" for key in seen):
        raise ValueError
    return MonthlyStory(mode="analyst", paragraphs=paragraphs)


def _calculated(window: ReviewWindow, facts: list[Evidence]) -> MonthlyStory:
    purchases = [row.entry.id for row in window.entries if row.entry.kind == "expense"]
    if facts:
        top = facts[0]
        text = (f"Your recorded share of purchases was {_money(window.spend_paise)}. "
                f"Of that, {_money(top.amount_paise)} was in “{top.label}”.")
    elif purchases:
        text = "The recorded purchases had no cost assigned to your personal share."
    else:
        text = "No purchases were recorded in this period."
    paragraphs = [StoryParagraph(text=text, entries=purchases)]
    if not window.spend_paise:
        for kind, label, total in (
            ("income", "Recorded income", window.income_paise),
            ("refund", "Recorded refunds", window.refund_paise),
        ):
            sources = [row.entry.id for row in window.entries if row.entry.kind == kind]
            if sources:
                paragraphs.append(StoryParagraph(
                    text=f"{label} totalled {_money(total)}.", entries=sources
                ))
    payments = [row.entry.id for row in window.entries if row.entry.kind == "card_repayment"]
    if payments:
        paragraphs.append(StoryParagraph(
            text=f"Card repayments totalled {_money(window.card_repaid_paise)}. "
                 "They are separate from purchase spending.",
            entries=payments,
        ))
    return MonthlyStory(mode="calculated", paragraphs=paragraphs)


async def build_story(window: ReviewWindow, planner: Planner | None) -> MonthlyStory:
    """Use only the caller's permission-checked planner. Never switch providers."""
    facts = evidence(window)
    fallback = _calculated(window, facts)
    if planner is None or not facts:
        return fallback

    async def write() -> AsyncIterator[tuple[str, dict[str, Any]]]:
        assert planner is not None
        draft = await planner.choose(StoryDraft, _INSTRUCTION, {
            "facts": [f.model_dump(include={
                "key", "kind", "count", "amount_paise", "denominator_paise",
            }) for f in facts],
        })
        yield "draft", draft.model_dump()

    draft_result = None
    try:
        async for _, raw in orchestrate(write):
            draft_result = raw
        if draft_result is not None:
            return _verified(StoryDraft.model_validate(draft_result), facts, window)
    except (PlannerError, ValueError, TimeoutError):
        pass
    return fallback
