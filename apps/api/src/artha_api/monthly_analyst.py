"""Read-only analyst. Gemini selects evidence; Python calculates and renders all figures."""
from collections import defaultdict
from collections.abc import AsyncIterator
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field

from .money_adk import orchestrate
from .money_agent import Planner, PlannerError
from .review_window import ReportLine, ReviewWindow


class Evidence(BaseModel):
    key: str
    kind: Literal["category", "small", "largest"]
    label: str
    count: int
    amount_paise: int
    denominator_paise: int
    entries: list[UUID]


class Selection(BaseModel):
    model_config = ConfigDict(extra="forbid")
    ranked_keys: list[Annotated[str, Field(max_length=24)]] = Field(max_length=4)


class Findings(BaseModel):
    mode: Literal["analyst", "calculated"]
    findings: list[Evidence]


def evidence(window: ReviewWindow) -> list[Evidence]:
    groups: dict[str, list[ReportLine]] = defaultdict(list)
    purchases = [r for r in window.entries
                 if r.entry.kind == "expense" and (r.entry.personal_share_paise or 0) > 0]
    for row in purchases:
        groups[row.category or "Uncategorised"].append(row)
    facts: list[Evidence] = []

    def add(kind: Literal["category", "small", "largest"], label: str,
            rows: list[ReportLine]) -> None:
        if not rows:
            return
        facts.append(Evidence(key=f"f{len(facts)}", kind=kind, label=label, count=len(rows),
                              amount_paise=sum(r.entry.personal_share_paise or 0 for r in rows),
                              denominator_paise=window.spend_paise,
                              entries=[r.entry.id for r in rows]))

    for name, rows in sorted(groups.items(), key=lambda pair:
                             -sum(r.entry.personal_share_paise or 0 for r in pair[1]))[:8]:
        add("category", name, rows)
    add("small", "Purchases below ₹200", [r for r in purchases if r.entry.amount_paise < 20_000])
    add("largest", "Largest personal purchase",
        sorted(purchases, key=lambda r: -(r.entry.personal_share_paise or 0))[:1])
    return facts


async def analyse(window: ReviewWindow, planner: Planner | None) -> Findings:
    facts = evidence(window)
    fallback = Findings(mode="calculated", findings=facts[:3])
    if not planner or not facts:
        return fallback

    async def select() -> AsyncIterator[tuple[str, dict[str, Any]]]:
        choice = await planner.choose(Selection, "Rank up to three distinct useful observations "
            "for a personal finance review. Return only supplied fact keys. The period can be "
            "incomplete. Do not infer trends, repayment status or saving opportunities.",
            {"facts": [f.model_dump(exclude={"label", "entries"}) for f in facts]})
        yield "selection", choice.model_dump()

    try:
        async for _, result in orchestrate(select):
            keys = Selection.model_validate(result).ranked_keys
            by_key = {f.key: f for f in facts}
            if len(keys) > 3 or len(set(keys)) != len(keys) or any(k not in by_key for k in keys):
                return fallback
            picked = [by_key[k] for k in keys]
            if len({frozenset(f.entries) for f in picked}) != len(picked):
                return fallback
            return Findings(mode="analyst", findings=picked)
    except PlannerError:
        pass
    return fallback
