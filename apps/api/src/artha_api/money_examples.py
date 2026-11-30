"""Fixed, public examples; deliberately no AuthContext, HTTP client, or database."""

from __future__ import annotations

from datetime import date
from types import MappingProxyType
from typing import Any, Literal, NamedTuple
from uuid import NAMESPACE_URL, UUID, uuid5

from pydantic import BaseModel

from .money_agent import (
    AgentRequest,
    Draft,
    Drill,
    Entry,
    Group,
    Overview,
    Plan,
    Planner,
    PlannerError,
    Scope,
)
from .schemas import CaptureContextAccount, CaptureContextCategory, CaptureContextResponse

type ExampleId = Literal["transfer", "spending", "compare", "clarify"]
SAMPLE_DAY = date(2026, 11, 30)
SAMPLE_MONTH = "2026-11"
ICICI = UUID("00000000-0000-4000-8000-000000000001")
HDFC = UUID("00000000-0000-4000-8000-000000000002")

EXAMPLES: MappingProxyType[ExampleId, tuple[str, str]] = MappingProxyType(
    {
        "transfer": ("self transfer 25k ICICI -> HDFC", "prepare"),
        "spending": ("How much did I spend in November 2026?", "spending"),
        "compare": ("Why did my spending go up in November 2026 compared with October?", "compare"),
        "clarify": ("How am I doing?", "clarify"),
    }
)


class Receipt(NamedTuple):
    when: str
    shop: str
    category: str
    paise: int
    kind: Literal["income", "expense"] = "expense"


# Hand-authored fiction, not derived from a bank statement or an owner's history.
_RECEIPTS = (
    Receipt("2026-11-26", "Paper Kite Studio", "Salary", 4_800_000, "income"),
    Receipt("2026-11-23", "Lantern Lunchroom", "Dining", 24_050),
    Receipt("2026-11-19", "Marigold Market", "Groceries", 34_950),
    Receipt("2026-11-05", "Bluebell Transit", "Travel", 6_000),
    Receipt("2026-10-23", "Lantern Lunchroom", "Dining", 10_000),
    Receipt("2026-10-19", "Marigold Market", "Groceries", 30_000),
    Receipt("2026-10-05", "Bluebell Transit", "Travel", 6_000),
)


async def _context() -> CaptureContextResponse:
    return CaptureContextResponse(
        accounts=[
            CaptureContextAccount(id=str(ICICI), name="ICICI", kind="bank"),
            CaptureContextAccount(id=str(HDFC), name="HDFC", kind="bank"),
        ],
        categories=[
            CaptureContextCategory(id=c, name=c, kind="expense")
            for c in ("Dining", "Groceries", "Travel")
        ],
    )


async def _overview(scope: Scope, kind: str) -> Overview:
    if (
        kind not in {"expense", "income"}
        or scope.account_id is not None
        or scope.search is not None
        or scope.month not in (SAMPLE_MONTH, "2026-10")
    ):
        raise PlannerError
    receipts = [
        r
        for r in _RECEIPTS
        if r.when[:7] == scope.month
        and r.kind == kind
        and (scope.category is None or scope.category == r.category)
    ]

    def groups(key: Literal["shop", "category"]) -> list[Group]:
        grouped: dict[str, list[int]] = {}
        for r in receipts:
            label = r.shop if key == "shop" else r.category
            grouped.setdefault(label, []).append(r.paise)
        return sorted(
            [Group(label=k, amount_paise=sum(v), source_count=len(v)) for k, v in grouped.items()],
            key=lambda g: (-g.amount_paise, g.label),
        )

    return Overview(
        month=scope.month,
        income_paise=sum(r.paise for r in receipts if r.kind == "income"),
        spend_paise=sum(r.paise for r in receipts if r.kind == "expense"),
        source_count=len(receipts),
        expense_count=sum(1 for r in receipts if r.kind == "expense"),
        income_count=sum(1 for r in receipts if r.kind == "income"),
        has_more=False,
        entries=[
            Entry(
                id=uuid5(NAMESPACE_URL, f"urn:artha:fictional-receipt:{r.when}:{r.shop}"),
                kind=r.kind,
                label=r.shop,
                amount_paise=r.paise,
                category=r.category,
                occurred_on=date.fromisoformat(r.when),
            )
            for r in receipts
        ],
        categories=groups("category"),
        merchants=groups("shop"),
    )


class VerifiedExamplePlanner:
    """Validate each real model decision against the fixed example; never invent a success."""

    def __init__(self, example: ExampleId, inner: Planner):
        self.example = example
        self.inner = inner

    async def choose[T: BaseModel](
        self, model: type[T], instruction: str, data: dict[str, Any]
    ) -> T:
        answer = await self.inner.choose(model, instruction, data)
        if isinstance(answer, Plan):
            if (
                answer.action != EXAMPLES[self.example][1]
                or answer.month not in (None, SAMPLE_MONTH)
                or any((answer.category, answer.search, answer.topic))
            ):
                raise PlannerError
        elif isinstance(answer, Draft) and self.example == "transfer":
            if (
                answer.kind != "transfer"
                or answer.amount_paise != 2_500_000
                or answer.account_id != ICICI
                or answer.to_account_id != HDFC
                or answer.occurred_on != SAMPLE_DAY
            ):
                raise PlannerError
            # Presentation fields are not proof: don't render invented merchants or tags.
            answer.description, answer.category, answer.tags = (
                "Self transfer: ICICI → HDFC",
                None,
                [],
            )
        elif isinstance(answer, Drill) and self.example == "compare":
            if answer.action != "drill_largest_increase":
                raise PlannerError
        else:
            raise PlannerError
        return answer


async def example_result(example: ExampleId, planner: Planner) -> dict[str, Any]:
    # Import at call time: the HTTP router imports our public ExampleId/entry point.
    from .money_agent_routes import run_with_tools

    if example not in EXAMPLES:
        raise PlannerError
    req = AgentRequest(
        turn_id=uuid5(NAMESPACE_URL, "urn:artha:fictional-turn:" + example),
        message=EXAMPLES[example][0],
        scope=Scope(month=SAMPLE_MONTH),
    )
    async for event, card in run_with_tools(
        req,
        VerifiedExamplePlanner(example, planner),
        today=SAMPLE_DAY,
        load_overview=_overview,
        load_context=_context,
    ):
        if event == "result":
            return card
    raise PlannerError
