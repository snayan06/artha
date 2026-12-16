"""Private synced diary. Only the explicit confirm endpoint can write to the ledger."""

from __future__ import annotations

import json
from datetime import date, datetime, time, timedelta
from typing import Annotated, Any, Literal, Self
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException, Query
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator

from .production_routes import ClientDependency, ProductionDraft
from .refund_evidence import posted_refund_label
from .transaction_metadata import grounded_chat_tags, normalize_key

router = APIRouter(prefix="/api/v1/money-chat/messages", tags=["money-chat"])
View = Literal["recent", "archive"]
MessageStatus = Literal["pending", "answered", "cancelled", "confirmed"]
MAX_PAGE = 100


class Input(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Send(Input):
    id: UUID
    text: str = Field(min_length=1, max_length=2000)

    @field_validator("text")
    @classmethod
    def not_blank(cls, text: str) -> str:
        if not text.strip():
            raise ValueError("empty note")
        return text


class Revision(Input):
    version: int = Field(strict=True, gt=0, le=2147483646)


class Edit(Revision):
    status: Literal["pending", "answered", "cancelled"]
    draft: dict[str, Any] | None = None
    reply: str | None = Field(default=None, max_length=4000)

    @field_validator("draft")
    @classmethod
    def bounded(cls, draft: dict[str, Any] | None) -> dict[str, Any] | None:
        if draft is not None and len(json.dumps(draft, ensure_ascii=False).encode()) > 32768:
            raise ValueError("draft too large")
        return draft


class Confirm(Revision):
    draft: ProductionDraft

    @model_validator(mode="after")
    def stable_transaction_time(self) -> Self:
        if self.draft.occurred_at is None or self.draft.occurred_at.utcoffset() is None:
            raise ValueError("reviewed drafts require an explicit date and timezone")
        return self


class ExpenseMatch(Input):
    kind: Literal["expense", "refund"] = "expense"
    account_id: UUID
    day: date
    amount_paise: int = Field(strict=True, gt=0, le=9_999_999_999)

    @field_validator("day")
    @classmethod
    def not_future(cls, value: date) -> date:
        if value > datetime.now(ZoneInfo("Asia/Kolkata")).date():
            raise ValueError("A posted purchase cannot be in the future.")
        return value


@router.post("/{message_id}/expense-match")
async def expense_match(
    message_id: UUID, payload: ExpenseMatch, client: ClientDependency
) -> dict[str, Any]:
    """An advisory match, not proof of a duplicate. Compare full payments, not split shares."""
    rows = await client.request(
        "GET",
        "money_chat_messages",
        params={
            "id": f"eq.{message_id}",
            "select": "household_id,status",
            "limit": "1",
        },
    )
    if not rows:
        raise HTTPException(404, "Message not found.")
    if rows[0]["status"] != "pending":
        return {"match": None}  # A retry must reach the idempotent confirmation.
    start = datetime.combine(payload.day, time.min, tzinfo=ZoneInfo("Asia/Kolkata"))
    end = start + timedelta(days=1)
    matches = await client.request(
        "GET",
        "transactions",
        params={
            "household_id": f"eq.{UUID(rows[0]['household_id'])}",
            "status": "eq.posted",
            "direction": "eq.income" if payload.kind == "refund" else "eq.expense",
            "account_id": f"eq.{payload.account_id}",
            "amount_paise": f"eq.{payload.amount_paise}",
            "currency": "eq.INR",
            "and": f"(occurred_at.gte.{start.isoformat()},occurred_at.lt.{end.isoformat()})",
            "select": (
                "id,merchant,category:categories!transactions_household_category_fk(name)"
                if payload.kind == "refund"
                else "id,merchant"
            ),
            "order": "occurred_at.desc,id.desc",
            "limit": "51" if payload.kind == "refund" else "1",
        },
    )
    if payload.kind == "refund":
        # Includes legacy labels such as 'Railway refund', or a refund category.
        # Never mistake an equal salary or an expected refund for incoming money.
        candidates = [
            r for r in matches if posted_refund_label(r.get("merchant"), r.get("category"))
        ]
        if not candidates and len(matches) > 50:
            raise HTTPException(
                409, "Too many credits to verify this refund. Check the ledger before retrying."
            )
        matches = candidates
    return {
        "match": {
            "label": matches[0].get("merchant")
            or ("Existing refund" if payload.kind == "refund" else "Existing expense"),
            "id": str(UUID(matches[0]["id"])),
        }
        if matches
        else None
    }


class Search(Input):
    view: View = "recent"
    q: str = Field(default="", max_length=160)
    before: AwareDatetime | None = None
    before_id: UUID | None = None
    limit: int = Field(default=40, gt=0, le=MAX_PAGE)


class DiaryRow(BaseModel):
    # Allow-list the public fields; never leak storage/ownership columns.
    id: UUID
    text: str
    status: MessageStatus
    version: int
    created_at: AwareDatetime
    updated_at: AwareDatetime
    draft: dict[str, Any] | None
    reply: str | None
    receipt_id: UUID | None


class Page(BaseModel):
    items: list[DiaryRow]
    has_more: bool


def rpc_row(result: Any) -> DiaryRow:
    # PostgREST serializes a single composite as an object (or single-row list).
    if isinstance(result, list) and len(result) == 1:
        result = result[0]
    if not isinstance(result, dict):
        raise HTTPException(503, "diary result unavailable")
    row = DiaryRow.model_validate(result)
    # Older chat clients saved arbitrary model labels on drafts. Adapt the review
    # view, not the stored row or any confirmed transaction. Never reselect a tag.
    if row.status == "pending" and row.draft and row.draft.get("format") == "review-v1":
        value = row.draft.get("value")
        if isinstance(value, dict) and isinstance(value.get("tags"), list):
            labels = (value.get(k) for k in ("merchant", "category", "platform", "subcategory"))
            allowed = (
                grounded_chat_tags(row.text, *(s for s in labels if isinstance(s, str)))
                if value.get("kind") == "debit"
                else {}
            )
            tags = []
            for tag in value["tags"]:
                if not isinstance(tag, dict) or not isinstance(tag.get("name"), str):
                    continue
                confidence = tag.get("confidence")
                if (
                    not isinstance(confidence, (int, float))
                    or isinstance(confidence, bool)
                    or not 0 <= confidence <= 1
                    or not isinstance(tag.get("selected"), bool)
                ):
                    continue
                key = normalize_key(tag["name"])
                name = allowed.pop(key, None)
                if name:
                    tags.append({**tag, "name": name, "normalizedName": key})
            row.draft = {**row.draft, "value": {**value, "tags": tags}}
    return row


async def read_page(client: ClientDependency, params: Search) -> Page:
    if (params.before is None) != (params.before_id is None):
        raise HTTPException(422, "both parts of the pagination cursor are required")
    rows = await client.rpc(
        "money_chat_list",
        {
            "p_view": params.view,
            "p_query": params.q.strip(),
            "p_before": params.before.isoformat() if params.before else None,
            "p_before_id": str(params.before_id) if params.before_id else None,
            "p_limit": params.limit + 1,
        },
    )
    if not isinstance(rows, list):
        raise HTTPException(503, "diary list unavailable")
    return Page(items=[rpc_row(x) for x in rows[: params.limit]], has_more=len(rows) > params.limit)


@router.get("")
async def list_messages(
    client: ClientDependency,
    view: View = "recent",
    before: AwareDatetime | None = None,
    before_id: UUID | None = None,
    limit: Annotated[int, Query(gt=0, le=MAX_PAGE)] = 40,
) -> Page:
    return await read_page(
        client, Search(view=view, before=before, before_id=before_id, limit=limit)
    )


@router.post("/search")
async def search_messages(payload: Search, client: ClientDependency) -> Page:
    # Avoid merchant and question text in access logs, analytics and browser history.
    return await read_page(client, payload)


@router.post("")
async def send_message(payload: Send, client: ClientDependency) -> DiaryRow:
    return rpc_row(
        await client.rpc("money_chat_send", {"p_id": str(payload.id), "p_text": payload.text})
    )


@router.get("/{message_id}")
async def get_message(message_id: UUID, client: ClientDependency) -> DiaryRow:
    # Direct reads are filtered by the table's authenticated owner-only RLS policy.
    rows = await client.request(
        "GET",
        "money_chat_messages",
        params={
            "id": f"eq.{message_id}",
            "select": ",".join(DiaryRow.model_fields),
            "limit": "1",
        },
    )
    if not rows:
        raise HTTPException(404, "message not found")
    return rpc_row(rows[0])


@router.patch("/{message_id}")
async def update_message(message_id: UUID, payload: Edit, client: ClientDependency) -> DiaryRow:
    return rpc_row(
        await client.rpc(
            "money_chat_update",
            {
                "p_id": str(message_id),
                "p_version": payload.version,
                "p_status": payload.status,
                "p_draft": payload.draft,
                "p_reply": payload.reply,
            },
        )
    )


@router.post("/{message_id}/confirm")
async def confirm_message(message_id: UUID, payload: Confirm, client: ClientDependency) -> DiaryRow:
    return rpc_row(
        await client.rpc(
            "money_chat_confirm",
            {
                "p_id": str(message_id),
                "p_version": payload.version,
                "p_draft": payload.draft.model_dump(mode="json"),
            },
        )
    )
