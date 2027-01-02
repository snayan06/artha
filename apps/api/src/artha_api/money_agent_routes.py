"""Verified signed-in ledger reads and a bounded, write-free planner event stream."""

from __future__ import annotations

import asyncio
import json
import re
from collections.abc import AsyncIterator, Awaitable, Callable
from datetime import date, datetime, time, timedelta
from os import getenv
from time import monotonic
from typing import Annotated, Any, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, HTTPException, Request, Response
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field, ValidationError

from . import money_cloudflare as cf
from . import report_scope as reporting
from .auth import AuthContext, AuthDependency
from .expense_reconciliation import NotDiary, reconcile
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
    PlannerTimeout,
    ReportOperation,
    Scope,
    Shape,
    checked_draft,
    draft_values,
    prior_month,
    resolve_scope,
)
from .money_alias_evidence import evidence_message, load_aliases
from .money_batch import MAX_BATCH_LINES, BatchProposal, source_rows
from .money_capture_values import date_heading
from .money_examples import ExampleId, example_result
from .money_gemini import PERSONAL_MODEL, GeminiQuotaError, gemini_api_key
from .money_gemini import GeminiPlanner as ExamplePlanner
from .money_gemini import PersonalGeminiPlanner as GeminiPlanner
from .money_image import NO_CACHE, REQUEST_BODY, ImageSuggestion, failure, interpret, read_image
from .money_policy import (
    LOCAL_MODEL,
    assistant_default_on,
    example_key,
    personal_planner,
    private_mode,
)
from .money_trace import Stage, TracedPlanner, TurnTrace
from .monthly_analyst import Findings, analyse
from .monthly_publication import Publication, export_story, prepare
from .monthly_review import Month, MonthlyReview, read_monthly_review
from .production_routes import ClientDependency, capture_context, current_household
from .review_window import ReviewWindow, read_window, render_export
from .schemas import CaptureContextResponse
from .supabase_rest import SupabaseRestClient

router = APIRouter(prefix="/api/v1/money-chat", tags=["money-chat"])


def report_provider(owner: str) -> tuple[str | None, Planner | None]:
    # Opening the report is not consent to share data. Commission monthly analysis
    # separately from chat and never switch to a different provider implicitly.
    if owner.lower() not in {
        uid.strip().lower() for uid in getenv("ARTHA_MONTHLY_ANALYST_OWNERS", "").split(",")
    }:
        return None, None
    if (getenv("ARTHA_MONEY_CHAT_GEMINI_TIER") == "paid_reviewed" and
            getenv("ARTHA_AI_DATA_POLICY") == "private_approved" and (key := gemini_api_key())):
        return "gemini", GeminiPlanner(key)
    return None, None


@router.post("/monthly-story", response_model=Publication)
async def monthly_story(month: Month, auth: AuthDependency, client: ClientDependency,
                        response: Response) -> Publication:
    response.headers["Cache-Control"] = "private, no-store"
    mode, planner = report_provider(auth.user_id)
    _, story = await prepare(client, auth.user_id, month, mode, planner)
    return story


@router.get("/monthly-story-export")
async def monthly_story_export(month: Month, auth: AuthDependency, client: ClientDependency,
                               response: Response) -> dict[str, str]:
    response.headers["Cache-Control"] = "private, no-store"
    mode, planner = report_provider(auth.user_id)
    window, story = await prepare(client, auth.user_id, month, mode, planner)
    return {"filename":f"Artha-{month}-review.html","html":export_story(window,story)}


@router.post("/review-insights", response_model=Findings)
async def review_insights(start: date, end: date, auth: AuthDependency, client: ClientDependency,
                          response: Response, allow_gemini: bool = False) -> Findings:
    response.headers["Cache-Control"] = "private, no-store"
    window = await read_window(client, start, end)
    planner = (personal_planner(auth.user_id) if allow_gemini
               and private_mode(auth.user_id) == "gemini" else None)
    return await analyse(window, planner)


@router.get("/review-export")
async def review_export(start: date, end: date, client: ClientDependency,
                        response: Response) -> dict[str, str]:
    response.headers["Cache-Control"] = "private, no-store"
    report = await read_window(client, start, end)
    return {"filename": f"Artha-{start}-{end}.html", "html": render_export(report)}


@router.get("/monthly-review", response_model=MonthlyReview)
async def monthly_review(
    month: Month, client: ClientDependency, response: Response
) -> MonthlyReview:
    response.headers["Cache-Control"] = "private, no-store"
    return await read_monthly_review(client, month)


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
        "model": {"cloudflare": cf.MODEL, "ollama_local": LOCAL_MODEL,
                  "gemini": PERSONAL_MODEL}.get(mode or "", ""),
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
    trace = TurnTrace()
    headers = {**NO_CACHE, "X-Artha-Trace-ID": trace.id}
    try:
        result = await _traced_image_preview(request, auth, trace)
    except HTTPException as exc:
        trace.end(
            "capacity"
            if exc.status_code == 429
            else "timeout"
            if exc.status_code in {408, 504}
            else "failed"
        )
        exc.headers = {**(exc.headers or {}), **headers}
        if exc.status_code >= 500 or exc.status_code == 429:
            exc.detail = f"{exc.detail} Reference: {trace.id}."
        raise
    except asyncio.CancelledError:
        trace.end("cancelled")
        raise
    except Exception:
        trace.end("failed")
        raise
    trace.end("done")
    response.headers.update(headers)
    return result


async def _traced_image_preview(
    request: Request, auth: AuthContext, trace: TurnTrace
) -> ImageSuggestion:
    mode = private_mode(auth.user_id)
    _check_recipient(mode, request.headers.get("x-artha-provider"))
    if mode not in {"cloudflare", "gemini"}:
        raise failure(403, "Private screenshot previews are not enabled for this account.")
    if _image_slots.locked():
        raise failure(429, "Screenshot preview is busy. Please try again in a moment.")
    async with _image_slots:
        image, caption = await trace.measure("image_prepare", read_image(request))
        try:
            planner: ImagePlanner
            if mode == "cloudflare" and (config := cf.credentials()):
                planner = cf.WorkersPlanner(*config)
            elif mode == "gemini" and (key := gemini_api_key()):
                planner = GeminiPlanner(key)
            else:
                raise PlannerError
            if mode == "gemini":
                from .money_adk import orchestrate

                async def preview() -> AsyncIterator[tuple[str, dict[str, Any]]]:
                    result = await trace.measure("image_model",
                                                 interpret(planner, image, _amount, caption))
                    yield "result", result.model_dump()

                result_card = None
                async for _, value in orchestrate(preview):
                    result_card = ImageSuggestion.model_validate(value)
                if result_card is None:
                    raise PlannerError
                return result_card
            return await trace.measure("image_model", interpret(planner, image, _amount, caption))
        except (PlannerTimeout, TimeoutError):
            raise failure(
                504, "The screenshot reader took too long. Your image is still here."
            ) from None
        except PlannerQuotaError:
            raise failure(
                429, "Screenshot preview is at capacity. Type the details instead."
            ) from None
        except PlannerError:
            raise failure(
                503, "Could not verify this screenshot. You can type the details."
            ) from None


class ReportRequest(Shape):
    question: ReportOperation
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
                card = await example_result(name, ExamplePlanner(key))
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
        "What would you like to check?",
        "I can check recorded spending, income and refunds by calendar month, or compare spending "
        "with the previous month. Try “How much did I spend on food this month?”",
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


def _refund_card(view: Overview, search: str | None) -> dict[str, Any]:
    # The ledger has no bank-refund status or link to an original purchase. Use only the
    # owner's *posted incoming entries* explicitly labelled as refunds, not generic credits.
    if view.has_more or len(view.entries) != view.income_count:
        return _card(
            "clarify",
            "Narrow the refund search",
            "There are too many matching credits to verify every refund in this view. "
            "Choose one account or a narrower search. I haven’t calculated a partial total.",
        )
    rows = [
        row
        for row in view.entries
        if row.kind == "income"
        and reporting.REFUND.search(row.label + " " + row.category)
        # DB text search can also match an account name or an unrelated metadata field.
        # A merchant refund question must have evidence visible in the credited row itself.
        and (not search or reporting.mentions(row.label + " " + row.category, search))
        and not re.search(
            r"\b(?:pending|awaiting|expected|unrefunded|not refunded|no refund)\b",
            row.label + " " + row.category,
            re.I,
        )
    ]
    value = sum(row.amount_paise for row in rows)
    if value > 9_007_199_254_740_991:
        raise PlannerError
    count = len(rows)
    text = (
        f"{_amount(value)} across {count} recorded refund{'s' if count != 1 else ''}."
        if count
        else "No incoming entries labelled as refunds were recorded in this view."
    )
    text += " This checks posted credits labelled ‘refund’, not outstanding returns or bank status."
    if count > 12:
        text += f" Showing the latest 12 of {count} recorded refunds."
    return _card(
        "answer",
        "Recorded refunds",
        text,
        amount_paise=value if count else None,
        source_count=count,
        rows=[
            row.model_dump(mode="json", include={"id", "label", "amount_paise"})
            for row in rows[:12]
        ],
    )


def itemized_input(message: str) -> bool:
    """Choose the first model schema, not the user's intent. No money is inferred here."""
    amounts = re.compile(r"(?:₹|\b(?:inr|rs)\.?\s*)\s*\d", re.I)
    lines = [line for line in message.splitlines() if amounts.search(line)]
    return len(lines) >= 5 or (
        len(lines) >= 2 and all(re.search(r"[—–]|\s[-|]\s", line) for line in lines)
    )


async def run_turn(
    req: AgentRequest,
    planner: Planner,
    client: SupabaseRestClient,
    auth: AuthContext,
) -> AsyncIterator[tuple[str, dict[str, Any]]]:
    async def measured[T](stage: Stage, task: Awaitable[T]) -> T:
        if isinstance(planner, TracedPlanner):
            return await planner.trace.measure(stage, task)
        return await task

    async def load_overview(scope: Scope, kind: str) -> Overview:
        return await measured("ledger_report", read_overview(client, scope, kind=kind))

    household: str | None = None
    household_lock = asyncio.Lock()
    context: CaptureContextResponse | None = None

    async def get_context() -> CaptureContextResponse:
        nonlocal context
        if context is None:
            context = await measured("ledger_context", capture_context(client, auth))
        return context

    async def read_day(day: date) -> list[dict[str, Any]]:
        # One owner lookup for this request, even for several concurrent date reads.
        nonlocal household
        async with household_lock:
            if household is None:
                household = await current_household(client)
        start = datetime.combine(day, time.min, tzinfo=IST)
        end = start + timedelta(days=1)
        rows = await client.request(
            "GET",
            "transactions",
            params={
                "household_id": f"eq.{household}",
                "status": "eq.posted",
                "direction": "in.(expense,income)",
                "currency": "eq.INR",
                "select": "merchant,amount_paise,account_id,direction,occurred_at,"
                "category:categories!transactions_household_category_fk(name)",
                "and": f"(occurred_at.gte.{start.isoformat()},occurred_at.lt.{end.isoformat()})",
                "order": "id.asc",
                "limit": "501",
            },
        )
        if not isinstance(rows, list):
            raise PlannerError
        return rows

    reference_day = datetime.now(IST).date()
    if re.search(r"\b(?:today|yesterday)\b", req.message, re.I):
        # Retries of a diary message must not move the money to the retry date.
        # money_chat_messages is owner-scoped; never read by timestamp across owners.
        original = await measured(
            "ledger_context",
            client.request(
                "GET",
                "money_chat_messages",
                params={"id": f"eq.{req.turn_id}", "select": "text,created_at", "limit": "1"},
            ),
        )
        if original and original[0]["text"] == req.message:
            reference_day = datetime.fromisoformat(original[0]["created_at"]).astimezone(IST).date()
    declined = False
    if itemized_input(req.message):
        # One model call can both interpret the user's intent and extract the facts.
        # Text layout never grants permission to prepare or save anything.
        yield "progress", {"text": "Checking the entries against your ledger"}
        try:
            result = await reconcile(
                req.message,
                reference_day,
                planner,
                await get_context(),
                lambda d: measured("ledger_day", read_day(d)),
                probe=True,
            )
        except NotDiary:
            declined = True
        else:
            yield "result", result
            return
    async for event in run_with_tools(
        req,
        planner,
        today=reference_day,
        load_context=get_context,
        load_overview=load_overview,
        alias_lookup=lambda ctx, message: measured(
            "account_alias", load_aliases(client, auth, ctx, message)
        ),
        read_day=lambda day: measured("ledger_day", read_day(day)),
        read_month=lambda month: measured("ledger_report", read_monthly_review(client, month)),
        read_period=lambda start, end: measured("ledger_report", read_window(client, start, end)),
        diary_declined=declined,
    ):
        yield event


async def run_with_tools(
    req: AgentRequest,
    planner: Planner,
    *,
    today: date,
    load_context: Callable[[], Awaitable[CaptureContextResponse]],
    load_overview: Callable[[Scope, str], Awaitable[Overview]],
    alias_lookup: Callable[[CaptureContextResponse, str], Awaitable[dict[str, UUID]]] | None = None,
    read_day: Callable[[date], Awaitable[list[dict[str, Any]]]] | None = None,
    diary_declined: bool = False,
    read_month: Callable[[str], Awaitable[MonthlyReview]] | None = None,
    read_period: Callable[[date, date], Awaitable[ReviewWindow]] | None = None,
) -> AsyncIterator[tuple[str, dict[str, Any]]]:
    """The model selects a tool. No tool in this stream can write to the ledger."""
    yield "progress", {"text": "Understanding your question"}
    plan = await planner.choose(
        Plan,
        ROOT_PROMPT + " Read the ENTIRE original message before choosing. Short diary notes "
        "do not need a verb. A food or merchant, rupee amount, optional payment nickname "
        "('cc' means credit card) and written date describe a completed purchase: choose prepare, "
        "not a spending report. An amount + amount for one shop is one expense. For simple "
        "logging of two to eight purchases WITHOUT totals or a comparison request, choose "
        "prepare_batch. Do not turn a list of payments into one draft. Questions, alternatives, "
        "future payments and corrections are NOT batches of expenses. A diary list with "
        "several purchase lines and just one incomplete purchase line MUST still choose "
        "prepare_batch; that individual line may abstain. Do not reject the whole list. "
        "A statement that salary was credited or received for a named amount is prepare "
        "(an income draft); income is a REPORT only when asked to retrieve or total income. "
        "'Received salary 9000 in Bank' => prepare; 'What income did I receive?' => income. "
        "'What is available credit?' asks for a definition (explain, topic credit), "
        "not a lookup of my balances. For requests to find which purchases are already in the "
        "ledger, check what was missed or prepare only what's missing, choose reconcile_expenses, "
        "whether phrased as conversation, a paragraph, or a list. A pasted diary with several "
        "dated sections or stated totals also calls for reconcile_expenses, even without a "
        "command. Use reconcile_expenses for a diary mixing purchases and a received refund. "
        "Do not choose a refund report for that list. Payment account, spending and refund "
        "totals are checks, not additional transactions. A partial diary is valid. "
        "Choose by intent, not punctuation or keywords.",
        {
            "message": req.message,
            "selected_month": req.scope.month,
            "today": today.isoformat(),
            "has_category_filter": bool(req.scope.category),
            "has_account_filter": bool(req.scope.account_id),
            "has_search_filter": bool(req.scope.search),
            "has_previous_report": req.previous_report is not None,
            "previous_report": (
                {
                    "operation": req.previous_report.operation,
                    "month": req.previous_report.scope.month,
                    "category": req.previous_report.scope.category,
                    "has_account_filter": bool(req.previous_report.scope.account_id),
                    "has_search_filter": bool(req.previous_report.scope.search),
                }
                if req.previous_report and reporting.initial_scope(req)[1]
                else None
            ),
        },
    )
    if plan.action == "review_period":
        base, _ = reporting.initial_scope(req)
        start, end = plan.start_date, plan.end_date
        # Require source evidence before querying dates suggested by a model.
        dates = re.findall(r"\b\d{4}-\d{2}-\d{2}\b", req.message)
        if (not start or not end or dates != [start.isoformat(), end.isoformat()]
                or not start <= end <= today or (end-start).days > 365
                or base.category or base.account_id or base.search or plan.category or plan.search
                or reporting.subject(req.message) or read_period is None):
            yield "result", _card("clarify", "Check the report period",
                                  "For an all-account review, enter the start and end dates "
                                  "as YYYY-MM-DD, or use the date pickers on Monthly review.")
            return
        window = await read_period(start, end)
        yield "result", _card("answer", f"Recorded activity · {start} to {end}",
                              f"{window.purchase_count} purchases: {_amount(window.spend_paise)}. "
                              f"Income: {_amount(window.income_paise)}. "
                              f"Refunds: {_amount(window.refund_paise)}. "
                              f"Card bills paid separately: {_amount(window.card_repaid_paise)}.")
        return
    if plan.action == "monthly_review":
        base, _ = reporting.initial_scope(req)
        scoped = resolve_scope(base, plan, req.message, today)
        if (scoped is None or scoped.category or scoped.account_id or scoped.search
                or reporting.subject(req.message) or read_month is None):
            yield "result", _card("clarify", "Which view do you want?",
                                   "The monthly review includes all accounts and categories. "
                                   "Would you like the whole month or a narrower report?")
            return
        report = await read_month(scoped.month)
        yield "result", _card("answer", f"Recorded activity · {report.month}",
                              f"Purchases: {_amount(report.spend_paise)} "
                              f"({report.purchase_count}). Income: {_amount(report.income_paise)}. "
                              f"Refunds: {_amount(report.refund_paise)}. Card bills paid: "
                              f"{_amount(report.card_repaid_paise)} (not extra spending).")
        return
    if plan.action in {"payment_failed", "payment_pending", "save_uncertain"}:
        messages = {
            "payment_failed": ("Payment failed", "This is not a completed expense. "
                               "If money left your account, check whether it was reversed."),
            "payment_pending": ("Payment not confirmed", "Check the final payment status "
                                "before recording an expense."),
            "save_uncertain": ("Check whether the entry was saved", "Open Activity and check "
                               "for the original receipt before adding this payment again."),
        }
        title, body = messages[plan.action]
        yield "result", _card("answer", title, body)
        return
    # A batch proposal literally cannot refer to source line ten. If the planner
    # chose that tool, let the report model interpret the *whole* request first;
    # it may compare only, suggest missing items or decline. Layout alone never
    # changes an explanation/report into capture.
    batch_over_capacity = plan.action == "prepare_batch" and (
        sum(bool(line.strip()) for line in req.message.splitlines()) > MAX_BATCH_LINES
    )
    if plan.action == "reconcile_expenses" or batch_over_capacity:
        if diary_declined:
            yield (
                "result",
                _card(
                    "clarify",
                    "What would you like to check?",
                    "Compare these entries with your ledger, or answer a question about them?",
                ),
            )
        elif read_day is None:
            yield (
                "result",
                _card(
                    "clarify",
                    "Ledger unavailable",
                    "I can’t compare this list here. Nothing was added.",
                ),
            )
        else:
            yield "progress", {"text": "Checking the list and your posted expenses"}
            yield (
                "result",
                await reconcile(req.message, today, planner, await load_context(), read_day),
            )
        return
    base, followup = reporting.initial_scope(req)
    text = req.message
    if req.previous_report and re.fullmatch(
        r"\s*(?:and|what about|how about)\s+(?:this|last) month\s*[?.!]*\s*", text, re.I
    ):
        # Only the time period changed. A proposed search, category or new intent
        # is not evidence and would silently change a previously confirmed view.
        plan = Plan(
            action=req.previous_report.operation, month=reporting.relative_month(text, today, base)
        )
    if re.fullmatch(
        r"\s*(?:what is|what's|what does)\s+(?:available credit|a credit limit)"
        r"(?:\s+mean)?\s*[?.!]*\s*",
        text,
        re.I,
    ):
        plan = Plan(action="explain", topic="credit")
    is_question = bool(
        reporting.QUESTION.search(text)
        or re.fullmatch(
            r"\s*(?:[\w'’-]+\s+)?refunds(?:\s+(?:this|last) month)?[.!]?\s*", text, re.I
        )
    )
    asks_refunds = bool(reporting.REFUND.search(text))
    if (
        reporting.BALANCE.search(text)
        and (is_question or plan.action == "balances")
        and not (plan.action == "explain" and not re.search(r"\b(?:my|our)\b", text, re.I))
    ):
        yield (
            "result",
            _card(
                "answer",
                "Tracked account balances",
                "Open Accounts & cards for the latest balance you recorded. "
                "These balances are not a live feed from your bank.",
                destination="balances",
            ),
        )
        return
    if asks_refunds:
        if not is_question or re.search(
            r"\b(?:pending|expected|awaiting|when|owed|outstanding|"
            r"net|excluding|minus|subtract|after|whether|why|status|largest|biggest|"
            r"smallest|average|above|over|under|below|issue|initiate|request|processed?|cancel)\b",
            text,
            re.I,
        ):
            yield (
                "result",
                _card(
                    "clarify",
                    "Recorded or pending refund?",
                    "I can total refunds already recorded as incoming credits. I can’t check a "
                    "pending refund with a bank, issue one, or link it to a purchase. "
                    "Try “Show my recorded refunds this month”.",
                ),
            )
            return
        # Never allow a question containing “refund” to become salary, a purchase draft,
        # or an unfiltered sum of all income. Ambiguous compound questions need a choice.
        if re.search(
            r"\b(?:spending|expenses?|salary|income|transfers?)\s+(?:and|versus|vs)\b|"
            r"\b(?:and|versus|vs)\s+(?:spending|expenses?|salary|income|transfers?)\b",
            text,
            re.I,
        ):
            yield (
                "result",
                _card(
                    "clarify",
                    "Choose one report",
                    "Would you like recorded refunds, recorded income or spending?",
                ),
            )
            return
        # Refund filters are resolved from the ledger scope and literal question below.
        # A proposed "Other Income" category or "refunds received" search could otherwise
        # exclude legitimate credits without the owner ever requesting that restriction.
        plan = Plan(action="refunds")
    elif plan.action == "refunds" and not (
        isinstance(planner, SelectedReport)
        or followup
        and req.previous_report
        and req.previous_report.operation == "refunds"
    ):
        yield "result", _clarify()
        return
    if (
        followup
        and not req.previous_report
        and not (req.scope.category or req.scope.account_id or req.scope.search)
    ):
        yield (
            "result",
            _card(
                "clarify",
                "Which report do you mean?",
                "There isn’t a preceding report to refer to. Name the month and "
                "what to check, for example “Food spending this month”.",
            ),
        )
        return
    if followup and req.previous_report and not asks_refunds:
        if not re.search(
            r"\b(?:income|salary|earned|spend|spent|spending|expenses?|merchant|compare)\b",
            text,
            re.I,
        ):
            plan = plan.model_copy(update={"action": req.previous_report.operation})
        elif plan.action == "income" and req.previous_report.operation not in ("income", "refunds"):
            base = req.scope.model_copy()
    if (
        plan.action == "clarify"
        and not asks_refunds
        and reporting.subject(text)
        and re.match(r"^\s*how much (?:did i spend|have i spent)\b", text, re.I)
    ):
        plan = plan.model_copy(update={"action": "spending"})
    if plan.action == "balances":
        yield "result", _clarify()
        return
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
    if plan.action in ("prepare", "prepare_batch"):
        yield "progress", {"text": "Checking available accounts and categories"}
        context = await load_context()
        if len(context.accounts) > 60 or len(context.categories) > 160:
            yield "result", _clarify()
            return
        accounts = {UUID(str(a.id)): a.name for a in context.accounts}
        credit_card_ids = frozenset(
            UUID(str(a.id)) for a in context.accounts if a.kind == "credit_card"
        )
        bank_ids = frozenset(UUID(str(a.id)) for a in context.accounts if a.kind == "bank")
        categories: dict[str, str] = {c.name: c.kind for c in context.categories}
        yield "progress", {"text": "Preparing an unsaved draft"}
        aliases = await alias_lookup(context, req.message) if alias_lookup else {}
        instruction = (
            ROOT_PROMPT + " Propose review-only drafts. "
            "Amounts are integer paise. If not named, leave account IDs null. Use only listed "
            "accounts/categories. Use today's India date only if no date was given. Read "
            "written dates like '6th Dec' in the current year (or last December in January); "
            "never substitute today for an invalid/future date. A single purchase can have "
            "an explicit addition: '₹20.10 + 15.05' means 3515 paise. Adjacent numbers "
            "without a plus are not an addition. Distinguish a merchant from a final payment "
            "nickname. Unless an owner-confirmed alias specifies otherwise, 'Cedar cc' means a "
            "specific named card and 'Cedar bank' a named bank. A bare nickname must be "
            "unambiguous across all saved accounts; never match only part of a product name. "
            "For a credit-card purchase, use kind expense "
            "and only identify a specifically named credit_card, never a bank with the same "
            "issuer. If the card isn't named or saved, leave account_id null; still prepare "
            "the purchase. Paying a card bill is a transfer with two ordered accounts. "
            "Payment nicknames are NOT merchants; don't invent a merchant if only the item "
            "is named. Known payment aliases are evidence from this owner's confirmed receipts. "
            "Set category for each recognizable expense using an EXACT category name from the "
            "catalog. For example, snacks, chaat, restaurant meals, ice cream and tea usually "
            "fit Food & Dining if listed; an arcade visit is entertainment if listed. "
            "Leave category null only if the item is genuinely unclear. Do not infer what a "
            "person bought purely from an unfamiliar store name."
        )
        data: dict[str, Any] = {
            "message": req.message,
            "today": today.isoformat(),
            "accounts": [a.model_dump(mode="json") for a in context.accounts],
            "categories": categories,
        }
        if aliases:
            data["known_payment_aliases"] = {label: str(key) for label, key in aliases.items()}

        def verify(candidate: Draft, source: str) -> Draft | None:
            return checked_draft(
                candidate,
                source,
                accounts,
                categories,
                today,
                credit_card_ids=credit_card_ids,
                bank_ids=bank_ids,
                purchase_evidence=evidence_message(
                    source, candidate.account_id, aliases, accounts, credit_card_ids
                ),
            )

        # A batch needs two source lines. A model may select it for two adjacent
        # prices on one line. Only a verified single addition can use the single
        # draft tool here; it must still satisfy every normal draft check.
        addition = (
            draft_values(req.message, accounts, today)
            if "+" in req.message and len(req.message.strip().splitlines()) == 1
            else None
        )
        if plan.action == "prepare_batch" and not (addition and addition.addition):
            original_lines = [s.strip() for s in req.message.splitlines() if s.strip()]
            shared = date_heading(original_lines[0], today) if original_lines else None
            data["purchase_line_numbers"] = list(range(2 if shared else 1, len(original_lines) + 1))
            if shared:
                data["date_for_each_purchase"] = shared.isoformat()
            data["source_lines"] = [
                {"line": i, "text": s}
                for i, s in enumerate((s.strip() for s in req.message.splitlines() if s.strip()), 1)
            ]
            proposal = await planner.choose(
                BatchProposal,
                instruction + " Return each purchase in source order. Number nonblank lines "
                "from 1. Copy source_lines.line. For a date heading set shared_date_line=1; "
                "apply date_for_each_purchase to EVERY item, never today's date instead. "
                "Use exactly the given purchase_line_numbers in order, not zero-based positions. "
                "Use every line exactly once; exclude the heading from items. "
                "For an uncertain line return its line number with draft null, never omit it. "
                "One merchant with e.g. 12 + 21 rupees is ONE item of 3300 paise.",
                data,
            )
            sources = source_rows(proposal, req.message, today)
            items: list[dict[str, Any]] = []
            for raw, source, proposed, shared_day in sources or []:
                checked = (
                    verify(proposed, source) if proposed and proposed.kind == "expense" else None
                )
                items.append(
                    {"text": raw, "draft": checked.model_dump(mode="json")}
                    if checked
                    else {"text": raw, "needs_review": True, "shared_day": shared_day}
                )
            if any("draft" in item for item in items):
                yield (
                    "result",
                    _card(
                        "batch_draft",
                        "Review your purchases",
                        f"{len(items)} separate drafts. Nothing has been saved.",
                        items=items,
                    ),
                )
            else:
                yield (
                    "result",
                    _card(
                        "clarify",
                        "Check the purchase list",
                        "I couldn't verify every amount and date. Use one purchase per line "
                        "and an optional date at the top. Nothing was saved.",
                    ),
                )
            return
        if addition and addition.addition:
            data["verified_addition_paise"] = addition.amount_paise
            instruction += (
                " For one completed purchase with an explicit sum, use the supplied "
                "verified_addition_paise as its amount. Do not reinterpret questions, "
                "alternatives or estimates as purchases."
            )
        candidate = await planner.choose(Draft, instruction, data)
        draft = verify(candidate, req.message)
        yield (
            "result",
            _card(
                "draft",
                "Review your entry",
                "Nothing has been added to your ledger.",
                draft=draft.model_dump(mode="json"),
                **(
                    {"account_grounded": True}
                    if draft.kind == "expense" and draft.account_id
                    else {}
                ),
            )
            if draft
            else _card(
                "clarify",
                "Check the transaction details",
                "I couldn’t verify this entry against your message. Check the amount and date; "
                "for an expense, try “snacks 30 + 45 on 6th Dec”. Nothing was added.",
            ),
        )
        return
    # Owner vocabulary is resolved locally and is NOT forwarded to a provider for a report.
    selected = isinstance(planner, SelectedReport)
    ctx = await load_context() if not selected and reporting.needs_catalog(req, plan) else None
    scope, explanation, account_label = reporting.verified_scope(req, plan, base, today, ctx)
    if scope is None:
        yield (
            "result",
            _card(
                "clarify",
                "Which view should I use?",
                explanation,
            ),
        )
        return
    if not selected and not reporting.supported_metric(text, plan, followup, scope.category):
        yield (
            "result",
            _card(
                "clarify",
                "That report isn't available",
                "I can check recorded spending, income or refunds for a calendar "
                "month. Try “Show my recorded spending this month”.",
            ),
        )
        return
    meta = {
        "operation": plan.action,
        "scope": scope.model_dump(mode="json", exclude_none=True),
        "scope_label": reporting.scope_text(scope, account_label),
        "calculated_at": datetime.now(IST).isoformat(),
    }
    kind = "income" if plan.action in ("income", "refunds") else "expense"
    yield "progress", {"text": "Checking confirmed entries for " + scope.month}
    # Use the database search to find candidate credits, then verify each actual source.
    query_scope = (
        scope.model_copy(update={"search": "refund"})
        if plan.action == "refunds" and not scope.search
        else scope
    )
    current = await load_overview(query_scope, kind)
    if plan.action == "refunds":
        card = _refund_card(current, scope.search)
        yield "result", {**card, **meta} if card["kind"] == "answer" else card
        return
    if plan.action != "compare":
        yield "result", {**_read_card(current, plan, scope), **meta}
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
                **meta,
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
            **meta,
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
        trace = TurnTrace()

        def emit(event: str, data: dict[str, Any]) -> str:
            nonlocal seq
            seq += 1
            body = json.dumps(
                {"turn_id": str(req.turn_id), **data, "request_trace": trace.view()},
                ensure_ascii=False,
            )
            return f"id: {seq}\nevent: {event}\ndata: {body}\n\n"

        try:
            yield emit("accepted", {})
            # Only the waiting budget depends on length. The model still decides intent.
            long_request = req.message.count("\n") >= 4 or len(req.message) >= 400
            async with asyncio.timeout(65 if long_request else 35):
                def execute() -> AsyncIterator[tuple[str, dict[str, Any]]]:
                    return run_turn(req, TracedPlanner(planner, trace), client, auth)

                if isinstance(planner, GeminiPlanner):
                    from .money_adk import orchestrate

                    events = orchestrate(execute)
                else:
                    events = execute()
                async for event, data in events:
                    if await request.is_disconnected():
                        return
                    if event == "result":
                        trace.end("done")
                    yield emit(event, data)
        except PlannerQuotaError:
            trace.end("capacity")
            yield emit(
                "error", {"code": "capacity", "text": "Assistant at capacity. Nothing was saved."}
            )
        except (TimeoutError, PlannerTimeout):
            trace.end("timeout")
            yield emit(
                "error", {"code": "timeout", "text": "Assistant timed out. Nothing was saved."}
            )
        except (PlannerError, HTTPException, ValidationError):
            trace.end("failed")
            yield emit(
                "error",
                {
                    "text": "I could not verify a result. Nothing was added to the "
                    "ledger. Try again or use manual entry."
                },
            )

        except Exception:
            trace.end("failed")
            yield emit("error", {"text": "Artha could not finish. Nothing was saved."})
        finally:
            trace.end("cancelled")

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"X-Accel-Buffering": "no", "Cache-Control": "no-store"},
    )
