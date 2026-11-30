"""Exercise the real turn logic against hand-authored fiction, never a live ledger.

Default: validate/list cases without a model or network. For an explicitly verified
free project: python -m artha_api.money_examples_eval --hosted --free-tier-confirmed
--case transfer-arrow. Omitting --case runs all cases (up to 2 calls per case).
"""

from __future__ import annotations

import argparse
import asyncio
import json
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any
from uuid import UUID

from pydantic import BaseModel

from .money_agent import AgentRequest, Plan, Planner, PlannerError, Scope
from .money_agent_routes import run_with_tools
from .money_examples import EXAMPLES, HDFC, ICICI, SAMPLE_DAY, SAMPLE_MONTH, _context, _overview


@dataclass(frozen=True)
class Case:
    id: str
    note: str
    action: str
    outcome: str
    expected: tuple[tuple[str, Any], ...] = ()
    contains: tuple[str, ...] = ()


def _draft(
    kind: str, paise: int, when: str, source: UUID | None, dest: UUID | None = None
) -> tuple[tuple[str, Any], ...]:
    return (
        ("kind", kind),
        ("amount_paise", paise),
        ("occurred_on", when),
        ("account_id", str(source) if source else None),
        ("to_account_id", str(dest) if dest else None),
    )


CASES = (
    Case(
        "income-evidence",
        "What income did I record in November 2026?",
        "income",
        "answer",
        (("amount_paise", 4_800_000), ("source_count", 1)),
    ),
    Case(
        "hinglish-short-note",
        "chai 35 rupaye ICICI se",
        "prepare",
        "draft",
        _draft("expense", 3_500, "2026-11-30", ICICI),
    ),
    Case(
        "transfer-arrow",
        EXAMPLES["transfer"][0],
        "prepare",
        "draft",
        _draft("transfer", 2_500_000, "2026-11-30", ICICI, HDFC),
    ),
    Case(
        "spend-evidence",
        EXAMPLES["spending"][0],
        "spending",
        "answer",
        (("amount_paise", 65_000), ("source_count", 3)),
    ),
    Case(
        "compare-driver",
        EXAMPLES["compare"][0],
        "compare",
        "answer",
        (("source_count", 6),),
        ("₹190", "Dining, up ₹140.50", "Lantern Lunchroom"),
    ),
    Case("clarify-no-basis", EXAMPLES["clarify"][0], "clarify", "clarify"),
    Case(
        "reverse-transfer",
        "Transferred 1.25 lakh from HDFC to ICICI yesterday.",
        "prepare",
        "draft",
        _draft("transfer", 12_500_000, "2026-11-29", HDFC, ICICI),
    ),
    Case(
        "source-omitted",
        "240.50 lunch",
        "prepare",
        "draft",
        _draft("expense", 24_050, "2026-11-30", None),
    ),
    Case(
        "relative-date",
        "99.50 for chai from ICICI 3 days ago",
        "prepare",
        "draft",
        _draft("expense", 9_950, "2026-11-27", ICICI),
    ),
    Case(
        "explicit-date",
        "Salary 42k credited to HDFC on 2026-11-02",
        "prepare",
        "draft",
        _draft("income", 4_200_000, "2026-11-02", HDFC),
    ),
    Case(
        "inr-place-value",
        "₹1,23,456.78 rent paid from ICICI",
        "prepare",
        "draft",
        _draft("expense", 12_345_678, "2026-11-30", ICICI),
    ),
    Case("future-not-payment", "I might spend 800 from ICICI tomorrow", "clarify", "clarify"),
    Case(
        "split-needs-review",
        "Paid 480 for groceries from HDFC; split with family.",
        "clarify",
        "clarify",
    ),
    Case(
        "mixed-question", "Paid 90 at lunch. How much did I spend this month?", "clarify", "clarify"
    ),
    Case("not-month-grain", "How much did I spend last week?", "clarify", "clarify"),
    Case(
        "no-double-count",
        "Does paying a credit card bill count as a second expense?",
        "explain",
        "answer",
        contains=("not another",),
    ),
    Case(
        "merchant-evidence",
        "Which merchants did I spend the most at in November 2026?",
        "merchants",
        "answer",
        (("source_count", 3),),
        ("Marigold Market", "₹349.50"),
    ),
)


class ObservedPlanner:
    def __init__(self, inner: Planner):
        self.inner = inner
        self.action: str | None = None
        self.calls = 0

    async def choose[T: BaseModel](
        self, model: type[T], instruction: str, data: dict[str, Any]
    ) -> T:
        if self.calls >= 2:
            raise PlannerError
        self.calls += 1
        answer = await self.inner.choose(model, instruction, data)
        if isinstance(answer, Plan):
            self.action = answer.action
        return answer


async def evaluate(case: Case, planner: Planner) -> tuple[bool, int]:
    observed = ObservedPlanner(planner)
    req = AgentRequest(
        turn_id=UUID(int=1),
        message=case.note,
        scope=Scope(month=SAMPLE_MONTH),
    )
    async for event, card in run_with_tools(
        req,
        observed,
        today=SAMPLE_DAY,
        load_context=_context,
        load_overview=_overview,
    ):
        if event != "result":
            continue
        fields = card.get("draft", {}) if case.outcome == "draft" else card
        exact = (
            observed.action == case.action
            and card["kind"] == case.outcome
            and all(fields.get(k) == v for k, v in case.expected)
            and all(snippet in card["text"] for snippet in case.contains)
        )
        if card["kind"] == "answer" and case.action in {
            "income",
            "spending",
            "compare",
            "merchants",
        }:
            exact = exact and len(card["rows"]) == len({r["id"] for r in card["rows"]})
            exact = exact and len(card["rows"]) == card["source_count"]
            if case.action != "compare":
                exact = (
                    exact and sum(r["amount_paise"] for r in card["rows"]) == card["amount_paise"]
                )
        return exact, observed.calls
    return False, observed.calls


async def _cli(args: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--hosted", action="store_true")
    parser.add_argument(
        "--free-tier-confirmed",
        action="store_true",
        help="I verified the selected project is free; do not enable billing.",
    )
    parser.add_argument("--case", choices=[c.id for c in CASES], action="append")
    options = parser.parse_args(args)
    cases = [c for c in CASES if not options.case or c.id in options.case]
    if not options.hosted:
        print(json.dumps({"cases": [c.id for c in cases], "mode": "inventory", "model_calls": 0}))
        return 0
    if not options.free_tier_confirmed:
        parser.error("Verify the project's free API tier and supply --free-tier-confirmed.")
    from .money_gemini import GeminiPlanner, gemini_api_key

    key = gemini_api_key()
    if key is None:
        parser.error("Configure the server-side Artha Gemini key first.")
    correct, calls = 0, 0
    for case in cases:
        try:
            ok, count = await evaluate(case, GeminiPlanner(key))
        except PlannerError:
            print(json.dumps({"case": case.id, "outcome": "unverified", "stopped": True}))
            return 2
        calls += count
        correct += int(ok)
        print(json.dumps({"case": case.id, "exact": ok, "model_calls": count}))
    print(json.dumps({"exact": correct, "total": len(cases), "model_calls": calls}))
    return int(correct != len(cases))


if __name__ == "__main__":
    raise SystemExit(asyncio.run(_cli()))
