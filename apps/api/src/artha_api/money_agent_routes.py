"""Verified signed-in ledger reads and a bounded, write-free planner event stream."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator, Awaitable, Callable
from datetime import date, datetime, time, timedelta
from time import monotonic
from typing import Annotated, Any, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, ValidationError

from . import money_cloudflare as cf
from .auth import AuthContext, AuthDependency
from .money_agent import (
    DEFINITIONS,
    IST,
    ROOT_PROMPT,
    AgentRequest,
    Draft,
    Drill,
    ImagePlanner,
    Overview,
    Plan,
    Planner,
    PlannerError,
    PlannerQuotaError,
    Scope,
    Shape,
    checked_draft,
    prior_month,
    resolve_scope,
)
from .money_examples import ExampleId, example_result
from .money_gemini import GEMINI_MODEL, GeminiPlanner, GeminiQuotaError, gemini_api_key
from .money_image import (
    NO_CACHE,
    REQUEST_BODY,
    ImageSuggestion,
    ReceiptReview,
    SimilarExpense,
    failure,
    interpret,
    read_image,
)
from .money_policy import (
    LOCAL_MODEL,
    assistant_default_on,
    example_key,
    personal_planner,
    private_mode,
)
from .production_routes import ClientDependency, capture_context, current_household, owner_member
from .schemas import CaptureContextResponse
from .supabase_rest import SupabaseRestClient, rest_client_for_request

router = APIRouter(prefix="/api/v1/money-chat", tags=["money-chat"])


async def read_overview(
    client: SupabaseRestClient,
    scope: Scope,
    *,
    kind: str | None = None,
    merchant: str | None = None,
    offset: int = 0,
) -> Overview:
    # The RPC checks auth.uid() and derives the owner; no caller/model-supplied identity.
    raw = await client.rpc(
        "money_chat_overview",
        {
            "p_month": scope.month + "-01",
            "p_category": scope.category,
            "p_account_id": str(scope.account_id) if scope.account_id else None,
            "p_search": scope.search or None,
            "p_kind": kind,
            "p_merchant": merchant,
            "p_offset": offset,
        },
    )
    try:
        return Overview.model_validate(raw)
    except ValidationError:
        raise HTTPException(503, "Could not verify this ledger view. Please retry.") from None


class OverviewQuery(Scope):
    kind: Literal["income", "expense"] | None = None
    merchant: Annotated[str | None, Field(min_length=1, max_length=160)] = None
    offset: Annotated[int, Field(ge=0, le=1_000_000)] = 0


@router.post("/overview", response_model=Overview)
async def overview(query: OverviewQuery, client: ClientDependency) -> Overview:
    return await read_overview(
        client,
        query,
        kind=query.kind,
        merchant=query.merchant,
        offset=query.offset,
    )


@router.get("/agent/status")
async def agent_status(auth: AuthDependency, response: Response) -> dict[str, Any]:
    mode = private_mode(auth.user_id)
    default_on = assistant_default_on(auth.user_id, mode)
    response.headers.update(NO_CACHE)
    return {
        "configured": mode is not None,
        "examples_available": bool(example_key()),
        "private_reports": True,
        "provider": _provider_label(mode),
        "model": {"cloudflare": cf.MODEL, "ollama_local": LOCAL_MODEL, "gemini": GEMINI_MODEL}.get(
            mode or "", ""
        ),
        "requires_opt_in": not default_on,
        "default_on": default_on,
        "image_preview": mode in {"gemini", "cloudflare"},
    }


# Bound memory per worker; do not queue or retain waiting uploads or any owner identifiers.
_image_slots = asyncio.Semaphore(2)


def _provider_label(mode: str | None) -> str:
    return {
        "cloudflare": cf.PROVIDER,
        "gemini": "Google Gemini",
        "ollama_local": "Ollama on this server",
    }.get(mode or "", "Not enabled")


def _check_recipient(mode: str | None, expected: str | None) -> None:
    # Older clients didn't send a provider. Never transfer their opt-in to Cloudflare.
    if (
        mode
        and (mode == "cloudflare" or expected is not None)
        and expected != _provider_label(mode)
    ):
        raise failure(409, "The assistant provider changed. Refresh and check Assistant settings.")


async def expense_match_scope(
    client: SupabaseRestClient, auth: AuthContext, day: date, paise: int,
) -> dict[str, str]:
    """Exact gross INR amount and purchase day in IST; signed-in owner's household only."""
    household = await current_household(client)
    assert household is not None
    await owner_member(client, household, auth.user_id)
    start = datetime.combine(day, time.min, tzinfo=IST)
    end = start + timedelta(days=1)
    return {
        "household_id": f"eq.{household}", "direction": "eq.expense", "status": "eq.posted",
        "currency": "eq.INR", "amount_paise": f"eq.{paise}",
        "and": f"(occurred_at.gte.{start.isoformat()},occurred_at.lt.{end.isoformat()})",
        "order": "occurred_at.desc,id.desc",
    }


async def similar_receipts(
    client: SupabaseRestClient, auth: AuthContext, receipt: ReceiptReview
) -> list[SimilarExpense]:
    params = await expense_match_scope(client, auth, receipt.paid_on, receipt.amount_paise)
    rows = await client.request("GET", "transactions", params={
        **params, "select": "id,merchant", "limit": "3",
    })
    return [SimilarExpense(id=row["id"], label=row.get("merchant") or "Expense") for row in rows]


async def typed_expense_match(
    client: SupabaseRestClient, auth: AuthContext, draft: Draft,
) -> dict[str, str] | None:
    """No fuzzy amount/date matching, no writes, and no receipt data returned to the planner."""
    params = await expense_match_scope(client, auth, draft.occurred_on, draft.amount_paise)
    if draft.account_id is not None:
        # The checked draft only admits a grounded account. A different card is not a match.
        params["account_id"] = f"eq.{draft.account_id}"
    rows = await client.request("GET", "transactions", params={
        **params, "select": "id,merchant", "limit": "12",
    })
    if not isinstance(rows, list):
        raise ValueError("unverified duplicate check")
    if not rows:
        return None
    name = " ".join(draft.description.casefold().split())
    found = [SimilarExpense(id=r["id"], label=r.get("merchant") or "Expense") for r in rows]
    same_name = next((r for r in found if " ".join(r.label.casefold().split()) == name
                      and name not in {"expense", "other", "payment", "purchase"}), None)
    basis = "description_account" if same_name and draft.account_id else (
        "description" if same_name else "account" if draft.account_id else "amount_day"
    )
    return {"basis": basis, "id": str((same_name or found[0]).id)}


@router.post(
    "/agent/image-preview",
    response_model=ImageSuggestion,
    response_model_exclude_none=True,
    openapi_extra=REQUEST_BODY,
)
async def image_preview(
    request: Request, response: Response, auth: AuthDependency
) -> ImageSuggestion:
    """Read a single consented image without creating a transaction or changing balances."""
    mode = private_mode(auth.user_id)
    _check_recipient(mode, request.headers.get("x-artha-provider"))
    if mode not in {"cloudflare", "gemini"}:
        raise failure(403, "Private screenshot previews are not enabled for this account.")
    if _image_slots.locked():
        raise failure(429, "Screenshot preview is busy. Please try again in a moment.")
    async with _image_slots:
        image = await read_image(request)
        response.headers.update(NO_CACHE)
        try:
            planner: ImagePlanner
            if mode == "cloudflare" and (config := cf.credentials()):
                planner = cf.WorkersPlanner(*config)
            elif mode == "gemini" and (key := gemini_api_key()):
                planner = GeminiPlanner(key)
            else:
                raise PlannerError
            result = await interpret(planner, image, _amount)
        except PlannerQuotaError:
            raise failure(
                429, "Screenshot preview is at capacity. Type the details instead."
            ) from None
        except PlannerError:
            raise failure(
                503, "Could not verify this screenshot. You can type the details."
            ) from None
    if result.receipt is not None:
        try:
            async with asyncio.timeout(4):
                result.receipt.matches = await similar_receipts(
                    rest_client_for_request(request, auth), auth, result.receipt
                )
        except (HTTPException, TimeoutError, ValidationError):
            # An unavailable check is not a clean bill of health. Never block manual review.
            pass
    return result


class ReportRequest(Shape):
    question: Literal["spending", "income", "merchants", "compare"]
    scope: Scope = Field(default_factory=Scope)


class ExampleRequest(Shape):
    example: ExampleId


class SelectedReport:
    """A tapped report is an explicit tool selection, not a natural-language fallback."""

    def __init__(self, report: ReportRequest):
        self.report = report

    async def choose[T: BaseModel](
        self, model: type[T], instruction: str, data: dict[str, Any]
    ) -> T:
        if model is Plan:
            return model.model_validate({"action": self.report.question})
        if model is Drill and self.report.question == "compare":
            return model.model_validate({"action": "drill_largest_increase"})
        raise PlannerError


@router.post("/assistant/report")
async def private_report(
    report: ReportRequest, auth: AuthDependency, client: ClientDependency
) -> dict[str, Any]:
    req = AgentRequest(turn_id=uuid4(), message="Show selected report", scope=report.scope)
    async for event, result in run_turn(req, SelectedReport(report), client, auth):
        if event == "result":
            return result
    raise HTTPException(503, "Could not verify this report.")


# Only immutable public fixtures are cached, never a session, private question or ledger.
# Cache/locks have at most four keys per worker. Provider quota is still project-wide.
_samples: dict[ExampleId, tuple[float, dict[str, Any]]] = {}
_sample_locks: dict[ExampleId, asyncio.Lock] = {}
_sample_backoff: dict[ExampleId, float] = {}


@router.post("/assistant/example")
async def sample_assistant(example: ExampleRequest, auth: AuthDependency) -> dict[str, Any]:
    key = example_key()
    if key is None:
        raise HTTPException(503, "Gemini examples are not enabled. Private reports still work.")
    name = example.example
    async with _sample_locks.setdefault(name, asyncio.Lock()):
        cached = _samples.get(name)
        if cached and cached[0] > monotonic():
            return {"sample": True, "result": cached[1]}
        if _sample_backoff.get(name, 0) > monotonic():
            raise HTTPException(429, "The example is temporarily unavailable. Try again later.")
        try:
            async with asyncio.timeout(35):
                card = await example_result(name, GeminiPlanner(key))
        except GeminiQuotaError:
            _sample_backoff[name] = monotonic() + 60
            raise HTTPException(
                429, "Gemini quota is unavailable. Private reports still work."
            ) from None
        except (PlannerError, TimeoutError, ValidationError):
            _sample_backoff[name] = monotonic() + 30
            raise HTTPException(503, "Could not verify the example. No ledger was used.") from None
        _samples[name] = (monotonic() + 3600, card)
        return {"sample": True, "result": card}


def _amount(paise: int) -> str:
    rupees, fraction = divmod(abs(paise), 100)
    head, tail = str(rupees)[:-3], str(rupees)[-3:]
    groups: list[str] = []
    while head:
        groups.insert(0, head[-2:])
        head = head[:-2]
    return (
        ("−" if paise < 0 else "")
        + "₹"
        + ",".join([*groups, tail])
        + (f".{fraction:02}" if fraction else "")
    )


def _card(kind: str, title: str, text: str, **extra: Any) -> dict[str, Any]:
    return {"kind": kind, "title": title, "text": text, "rows": [], **extra}


def _clarify() -> dict[str, Any]:
    return _card(
        "clarify",
        "One detail first",
        "Do you want to record one payment, see recorded income or spending, "
        "or compare two adjacent months? For a split or correction, use manual review.",
    )


def _refs(view: Overview) -> list[dict[str, Any]]:
    return [
        entry.model_dump(mode="json", include={"id", "label", "amount_paise"})
        for entry in view.entries[:12]
    ]


def _read_card(view: Overview, plan: Plan, scope: Scope) -> dict[str, Any]:
    income = plan.action == "income"
    count = view.income_count if income else view.expense_count
    value = view.income_paise if income else view.spend_paise
    label = "income" if income else "spending"
    text = (
        f"{_amount(value)} across {count} confirmed {'entry' if count == 1 else 'entries'}."
        if count
        else (
            "No matching income was recorded here."
            if income
            else "No matching spending was recorded here."
        )
    )
    if plan.action == "merchants" and count:
        text += (
            " Highest recorded spending: "
            + "; ".join(f"{m.label} {_amount(m.amount_paise)}" for m in view.merchants[:3])
            + "."
        )
    if count > 12:
        text += f" Showing 12 of {count} source entries; the total includes them all."
    return _card(
        "answer",
        f"Recorded {label} · {view.month}",
        text,
        amount_paise=value if count else None,
        source_count=count,
        rows=_refs(view),
        scope=scope.model_dump(mode="json"),
    )


async def run_turn(
    req: AgentRequest,
    planner: Planner,
    client: SupabaseRestClient,
    auth: AuthContext,
) -> AsyncIterator[tuple[str, dict[str, Any]]]:
    async def load_overview(scope: Scope, kind: str) -> Overview:
        return await read_overview(client, scope, kind=kind)

    # Leave time to emit a draft even if the optional duplicate check is slow.
    deadline = monotonic() + 34.5

    async def check_duplicate(draft: Draft) -> dict[str, str] | None:
        budget = min(1.8, deadline - monotonic())
        if budget <= 0:
            return {"basis": "unavailable"}
        try:
            async with asyncio.timeout(budget):
                return await typed_expense_match(client, auth, draft)
        except (HTTPException, TimeoutError, ValueError, KeyError, TypeError):
            return {"basis": "unavailable"}

    async for event in run_with_tools(
        req,
        planner,
        today=datetime.now(IST).date(),
        load_context=lambda: capture_context(client, auth),
        load_overview=load_overview,
        check_duplicate=check_duplicate,
    ):
        yield event


async def run_with_tools(
    req: AgentRequest,
    planner: Planner,
    *,
    today: date,
    load_context: Callable[[], Awaitable[CaptureContextResponse]],
    load_overview: Callable[[Scope, str], Awaitable[Overview]],
    check_duplicate: Callable[[Draft], Awaitable[dict[str, str] | None]] | None = None,
) -> AsyncIterator[tuple[str, dict[str, Any]]]:
    """Samples bind in-memory reads. The optional post-draft check never calls a model."""
    yield "progress", {"text": "Understanding your question"}
    plan = await planner.choose(
        Plan,
        ROOT_PROMPT,
        {
            "message": req.message,
            "selected_month": req.scope.month,
            "today": today.isoformat(),
            "has_category_filter": bool(req.scope.category),
            "has_account_filter": bool(req.scope.account_id),
            "has_search_filter": bool(req.scope.search),
        },
    )
    if plan.action == "clarify":
        yield "result", _clarify()
        return
    if plan.action == "explain":
        yield (
            "result",
            _card("answer", "Money explained", DEFINITIONS[plan.topic])
            if plan.topic
            else _clarify(),
        )
        return
    if plan.action == "prepare":
        yield "progress", {"text": "Checking available accounts and categories"}
        context = await load_context()
        if len(context.accounts) > 60 or len(context.categories) > 160:
            yield "result", _clarify()
            return
        accounts = {UUID(str(a.id)): a.name for a in context.accounts}
        credit_card_ids = frozenset(
            UUID(str(a.id)) for a in context.accounts if a.kind == "credit_card"
        )
        categories: dict[str, str] = {c.name: c.kind for c in context.categories}
        yield "progress", {"text": "Preparing an unsaved draft"}
        candidate = await planner.choose(
            Draft,
            ROOT_PROMPT + " Propose one review-only draft. "
            "Amounts are integer paise. If not named, leave account IDs null. Use only listed "
            "accounts/categories. Choose the category for what was bought, not the place "
            "or payment method: an overnight hotel room is travel, dinner at a hotel is "
            "dining, and monthly room rent is housing. Prefer a specific matching household "
            "category; leave category null when none fits or the purpose is unclear. "
            "Today and relative days mean India time. Distinguish a "
            "merchant from the payment account. For a credit-card purchase, use kind expense "
            "and only identify a specifically named credit_card, never a bank with the same "
            "issuer. If the card isn't named or saved, leave account_id null; still prepare "
            "the purchase. Paying a card bill is a transfer with two ordered accounts.",
            {
                "message": req.message,
                "today": today.isoformat(),
                "accounts": [a.model_dump(mode="json") for a in context.accounts],
                "categories": categories,
            },
        )
        draft = checked_draft(
            candidate, req.message, accounts, categories, today, credit_card_ids=credit_card_ids
        )
        match = (
            await check_duplicate(draft) if draft and draft.kind == "expense" and check_duplicate
            else None
        )
        yield (
            "result",
            _card(
                "draft",
                "Review your entry",
                "Nothing has been added to your ledger.",
                draft=draft.model_dump(mode="json"),
                **({"duplicate_check": match} if match else {}),
            )
            if draft
            else _clarify(),
        )
        return
    scope = resolve_scope(req.scope, plan, req.message, today)
    if scope is None:
        yield (
            "result",
            _card(
                "clarify",
                "Which view should I use?",
                "Choose the month, category or account in the dashboard and ask again. "
                "I have not widened your current filters.",
            ),
        )
        return
    kind = "income" if plan.action == "income" else "expense"
    yield "progress", {"text": "Checking confirmed entries for " + scope.month}
    current = await load_overview(scope, kind)
    if plan.action != "compare":
        yield "result", _read_card(current, plan, scope)
        return
    previous_scope = scope.model_copy(update={"month": prior_month(scope.month)})
    yield "progress", {"text": "Comparing with " + previous_scope.month}
    previous = await load_overview(previous_scope, "expense")
    if not current.expense_count or not previous.expense_count:
        yield (
            "result",
            _card(
                "answer",
                "Not enough recorded spending to compare",
                f"One or both months ({previous.month}, {current.month}) have no "
                "matching expenses. Missing entries are not proof of zero spending.",
            ),
        )
        return
    delta = current.spend_paise - previous.spend_paise
    text = (
        f"{previous.month}: {_amount(previous.spend_paise)}. "
        f"{current.month}: {_amount(current.spend_paise)}. Recorded change: {_amount(delta)}."
    )
    older = {g.label.casefold(): g.amount_paise for g in previous.categories}
    differences = [
        (g.amount_paise - older.get(g.label.casefold(), 0), g.label) for g in current.categories
    ]
    increase, category = max(differences, default=(0, ""))
    if increase > 0:
        decision = await planner.choose(
            Drill,
            ROOT_PROMPT + " A comparison is available. "
            "Choose drill_largest_increase if the user asks why or what drove the increase; "
            "otherwise finish.",
            {"message": req.message, "has_observed_category_increase": True},
        )
        if decision.action == "drill_largest_increase":
            yield "progress", {"text": "Checking merchants in " + category}
            # Restrict to the observed winner, not a category supplied by the model.
            driver = await load_overview(scope.model_copy(update={"category": category}), "expense")
            text += f" Largest category increase: {category}, up {_amount(increase)}."
            if driver.merchants:
                m = driver.merchants[0]
                text += (
                    f" Its largest merchant this month was {m.label} ({_amount(m.amount_paise)})."
                )
    count = current.expense_count + previous.expense_count
    rows = _refs(current) + _refs(previous)
    text += f" Showing {len(rows)} of {count} supporting entries."
    yield (
        "result",
        _card(
            "answer",
            "Month-to-month spending",
            text,
            rows=rows,
            source_count=count,
            scope=scope.model_dump(mode="json"),
        ),
    )


@router.post("/agent/stream")
async def agent_stream(
    req: AgentRequest, auth: AuthDependency, client: ClientDependency, request: Request
) -> StreamingResponse:
    if req.allow_private_model is not True:
        raise HTTPException(403, "Choose whether to share this question with the configured model.")
    _check_recipient(private_mode(auth.user_id), req.expected_provider)
    planner = personal_planner(auth.user_id)
    if planner is None:
        raise HTTPException(
            503, "Private questions are not enabled. Reports and manual entry work."
        )

    async def stream() -> AsyncIterator[str]:
        seq = 0

        def emit(event: str, data: dict[str, Any]) -> str:
            nonlocal seq
            seq += 1
            body = json.dumps({"turn_id": str(req.turn_id), **data}, ensure_ascii=False)
            return f"id: {seq}\nevent: {event}\ndata: {body}\n\n"

        yield emit("accepted", {})
        try:
            async with asyncio.timeout(35):
                async for event, data in run_turn(req, planner, client, auth):
                    if await request.is_disconnected():
                        return
                    yield emit(event, data)
        except (TimeoutError, PlannerError, HTTPException, ValidationError):
            yield emit(
                "error",
                {
                    "text": "I could not verify a result. Nothing was added to the "
                    "ledger. Try again or use manual entry."
                },
            )

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"X-Accel-Buffering": "no", "Cache-Control": "no-store"},
    )
