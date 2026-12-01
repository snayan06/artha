"""Private synced diary. Only the explicit confirm endpoint can write to the ledger."""

from __future__ import annotations

import json
from typing import Annotated, Any, Literal, Self
from uuid import UUID

from fastapi import APIRouter, HTTPException, Query
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, field_validator, model_validator

from .production_routes import ClientDependency, ProductionDraft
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
