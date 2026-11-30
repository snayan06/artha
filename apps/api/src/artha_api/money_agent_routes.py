"""Verified signed-in ledger reads and a bounded, write-free planner event stream."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.responses import StreamingResponse
from pydantic import Field, ValidationError

from .auth import AuthContext, AuthDependency
from .money_agent import (
    DEFINITIONS,
    IST,
    MODEL,
    ROOT_PROMPT,
    AgentRequest,
    CloudflarePlanner,
    Draft,
    Drill,
    Overview,
    Plan,
    Planner,
    PlannerError,
    Scope,
    checked_draft,
    prior_month,
    resolve_scope,
)
from .production_routes import ClientDependency, capture_context
from .supabase_rest import SupabaseRestClient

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
async def agent_status(auth: AuthDependency) -> dict[str, Any]:
    return {
        "configured": CloudflarePlanner.settings() is not None,
        "provider": "Cloudflare Workers AI",
        "model": MODEL,
        "requires_opt_in": True,
    }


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
        f"{_amount(value)} across {count} confirmed entries."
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
    today = datetime.now(IST).date()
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
        context = await capture_context(client, auth)
        if len(context.accounts) > 60 or len(context.categories) > 160:
            yield "result", _clarify()
            return
        accounts = {UUID(str(a.id)): a.name for a in context.accounts}
        categories: dict[str, str] = {c.name: c.kind for c in context.categories}
        yield "progress", {"text": "Preparing an unsaved draft"}
        candidate = await planner.choose(
            Draft,
            ROOT_PROMPT + " Propose one review-only draft. "
            "Amounts are integer paise. If not named, leave account IDs null. Use only listed "
            "accounts/categories. Today and relative days mean India time. Distinguish a "
            "merchant from the payment account. Transfers have two ordered accounts.",
            {
                "message": req.message,
                "today": today.isoformat(),
                "accounts": [a.model_dump(mode="json") for a in context.accounts],
                "categories": categories,
            },
        )
        draft = checked_draft(candidate, req.message, accounts, categories, today)
        yield (
            "result",
            _card(
                "draft",
                "Review your entry",
                "Nothing has been added to your ledger.",
                draft=draft.model_dump(mode="json"),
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
    current = await read_overview(client, scope, kind=kind)
    if plan.action != "compare":
        yield "result", _read_card(current, plan, scope)
        return
    previous_scope = scope.model_copy(update={"month": prior_month(scope.month)})
    yield "progress", {"text": "Comparing with " + previous_scope.month}
    previous = await read_overview(client, previous_scope, kind="expense")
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
            driver = await read_overview(
                client, scope.model_copy(update={"category": category}), kind="expense"
            )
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
    settings = CloudflarePlanner.settings()
    if settings is None:
        raise HTTPException(503, "The live assistant is not configured. Manual entry is available.")
    account, token = settings

    async def stream() -> AsyncIterator[str]:
        seq = 0

        def emit(event: str, data: dict[str, Any]) -> str:
            nonlocal seq
            seq += 1
            body = json.dumps({"turn_id": str(req.turn_id), **data}, ensure_ascii=False)
            return f"id: {seq}\nevent: {event}\ndata: {body}\n\n"

        yield emit("accepted", {})
        try:
            async with asyncio.timeout(25), httpx.AsyncClient() as transport:
                planner = CloudflarePlanner(account, token, transport)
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
