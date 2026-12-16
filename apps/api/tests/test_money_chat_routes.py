from collections.abc import AsyncIterator
from copy import deepcopy
from datetime import date
from typing import Any
from uuid import UUID

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from artha_api.money_agent import Draft, checked_draft
from artha_api.money_chat_routes import router, rpc_row
from artha_api.production_routes import production_client

ID = "00000000-0000-4000-8000-000000000001"
AT = "2026-11-30T12:00:00+05:30"
PATH = "/api/v1/money-chat/messages"
ROW = {
    "id": ID,
    "text": "275 sample shop",
    "draft": None,
    "receipt_id": None,
    "status": "pending",
    "version": 1,
    "reply": None,
    "created_at": AT,
    "updated_at": AT,
    "owner_id": ID,
    "household_id": ID,
}


class RecordingDB:
    def __init__(self) -> None:
        self.calls: list[tuple[str, dict[str, Any]]] = []

    async def rpc(self, name: str, params: dict[str, Any]) -> Any:
        self.calls.append((name, params))
        if name == "money_chat_list":
            return [ROW, ROW]
        return ROW

    async def request(self, method: str, path: str, *, params: dict[str, Any]) -> Any:
        assert method == "GET"
        self.calls.append((path, params))
        return []


async def test_duplicate_advice_scopes_to_diary_account_full_amount_and_india_day(api, monkeypatch):
    client, db = api
    seen = []

    async def read(method, path, *, params):
        seen.append((method, path, params))
        if path == "money_chat_messages":
            return [{"status": "pending", "household_id": ID}]
        return [{"id": ID, "merchant": "Example cafe"}]

    monkeypatch.setattr(db, "request", read)
    data = {"account_id": ID, "amount_paise": 8740, "day": "2025-03-01"}
    res = await client.post(f"{PATH}/{ID}/expense-match", json=data)
    assert res.json() == {"match": {"label": "Example cafe", "id": ID}}
    assert [s[:2] for s in seen] == [("GET", "money_chat_messages"), ("GET", "transactions")]
    filters = seen[-1][2]
    assert filters["household_id"] == filters["account_id"] == f"eq.{ID}"
    assert (filters["status"], filters["direction"], filters["amount_paise"]) == (
        "eq.posted",
        "eq.expense",
        "eq.8740",
    )
    assert "2025-03-01T00:00:00+05:30" in filters["and"]
    assert "2025-03-02T00:00:00+05:30" in filters["and"]
    assert not db.calls


async def test_duplicate_advice_does_not_disclose_a_missing_diary_or_post_with_invalid_data(api):
    client, db = api
    url = f"{PATH}/{ID}/expense-match"
    data = {"account_id": ID, "amount_paise": 100, "day": "2025-03-01"}
    assert (await client.post(url, json=data)).status_code == 404
    assert (await client.post(url, json=data | {"day": "9999-12-31"})).status_code == 422
    assert (await client.post(url, json=data | {"amount_paise": -1})).status_code == 422
    assert [x[0] for x in db.calls] == ["money_chat_messages"]


async def test_refund_duplicate_check_only_selects_posted_incoming_refunds(api, monkeypatch):
    client, db = api

    async def read(method, path, *, params):
        assert method == "GET"
        if path == "money_chat_messages":
            return [{"status": "pending", "household_id": ID}]
        assert path == "transactions"
        assert params["household_id"] == params["account_id"] == f"eq.{ID}"
        assert params["status"] == "eq.posted"
        assert params["direction"] == "eq.income"
        assert "category:categories!transactions_household_category_fk(name)" in params["select"]
        assert params["amount_paise"] == "eq.8740"
        return [
            {"id": ID, "merchant": "Salary", "category": {"name": "Other Income"}},
            {"id": ID, "merchant": "Rail refund pending", "category": {"name": "Refund"}},
            {"id": ID, "merchant": "Railway refund", "category": {"name": "Other Income"}},
        ]

    monkeypatch.setattr(db, "request", read)
    url = f"{PATH}/{ID}/expense-match"
    data = {"account_id": ID, "amount_paise": 8740, "day": "2025-03-01", "kind": "refund"}
    assert (await client.post(url, json=data)).json() == {
        "match": {"id": ID, "label": "Railway refund"}
    }
    assert (await client.post(url, json=data | {"kind": "income"})).status_code == 422


@pytest.mark.parametrize(
    ("candidates", "status", "result"),
    [
        ([("Payroll", "Salary"), ("Rail refund requested", "Refund")], 200, None),
        ([("Fixture rail", "Refunds")], 200, {"id": ID, "label": "Fixture rail"}),
        ([("Payroll", "Salary")] * 51, 409, None),
    ],
)
async def test_refund_advice_never_calls_a_partial_or_unverified_read_a_match(
    api, monkeypatch, candidates, status, result
):
    client, db = api

    async def read(method, path, *, params):
        if path == "money_chat_messages":
            return [{"status": "pending", "household_id": ID}]
        return [{"id": ID, "merchant": m, "category": {"name": c}} for m, c in candidates]

    monkeypatch.setattr(db, "request", read)
    data = {"account_id": ID, "amount_paise": 8740, "day": "2025-03-01", "kind": "refund"}
    response = await client.post(f"{PATH}/{ID}/expense-match", json=data)
    assert response.status_code == status
    if status == 200:
        assert response.json() == {"match": result}


@pytest.fixture
async def api() -> AsyncIterator[tuple[AsyncClient, RecordingDB]]:
    app = FastAPI()
    app.include_router(router)
    db = RecordingDB()
    app.dependency_overrides[production_client] = lambda: db
    async with AsyncClient(transport=ASGITransport(app), base_url="https://test") as client:
        yield client, db


async def test_create_note_preserves_text_and_confines_response(
    api: tuple[AsyncClient, RecordingDB],
) -> None:
    client, db = api
    for body in ({"text": " "}, {"text": "x", "owner_id": ID}, {"text": "x" * 2001}):
        assert (await client.post(PATH, json={"id": ID, **body})).status_code == 422
    assert not db.calls
    note = "  275 sample shop  "
    res = await client.post(PATH, json={"id": ID, "text": note})
    assert res.status_code == 200 and "owner_id" not in res.json()
    assert "household_id" not in res.json() and res.json()["receipt_id"] is None
    assert db.calls == [("money_chat_send", {"p_id": ID, "p_text": note})]


async def test_private_search_cursor_and_no_owner_override(
    api: tuple[AsyncClient, RecordingDB],
) -> None:
    client, db = api
    assert (await client.get(PATH, params={"before": AT})).status_code == 422
    assert (
        await client.post(PATH + "/search", json={"view": "all", "owner_id": ID})
    ).status_code == 422
    assert not db.calls
    result = await client.post(
        PATH + "/search", json={"view": "archive", "q": " sample ", "limit": 1}
    )
    assert result.status_code == 200
    data = result.json()
    assert len(data["items"]) == 1 and data["has_more"] is True
    assert db.calls == [
        (
            "money_chat_list",
            {
                "p_view": "archive",
                "p_query": "sample",
                "p_limit": 2,
                "p_before": None,
                "p_before_id": None,
            },
        )
    ]
    assert (await client.get(PATH + "/" + ID)).status_code == 404


async def test_only_explicit_validated_confirm_can_call_posting_rpc(
    api: tuple[AsyncClient, RecordingDB],
) -> None:
    client, db = api
    assert (
        await client.patch(PATH + "/" + ID, json={"version": 1, "status": "confirmed"})
    ).status_code == 422
    assert (
        await client.patch(
            PATH + "/" + ID,
            json={"version": 1, "status": "pending", "draft": {"data": "x" * 33000}},
        )
    ).status_code == 422
    assert not db.calls
    r = await client.patch(
        PATH + "/" + ID, json={"version": 2, "status": "answered", "reply": "Sample answer"}
    )
    assert r.status_code == 200 and db.calls[-1][0] == "money_chat_update"
    data: dict[str, Any] = {
        "source_account_id": ID,
        "description": "Test grocery",
        "kind": "expense",
        "amount_paise": 27500,
        "category": "Food",
        "personal_share_paise": 27500,
    }
    assert (
        await client.post(PATH + "/" + ID + "/confirm", json={"version": 2, "draft": data})
    ).status_code == 422
    data["occurred_at"] = AT
    data["personal_share_paise"] = 22
    assert (
        await client.post(PATH + "/" + ID + "/confirm", json={"version": 2, "draft": data})
    ).status_code == 422
    data["personal_share_paise"] = 27500
    assert (
        await client.post(PATH + "/" + ID + "/confirm", json={"version": 2, "draft": data})
    ).status_code == 200
    assert [x[0] for x in db.calls] == ["money_chat_update", "money_chat_confirm"]
    assert db.calls[-1][1]["p_id"] == ID and db.calls[-1][1]["p_version"] == 2


async def test_production_diary_cannot_be_used_without_bearer() -> None:
    app = FastAPI()
    app.state.is_production = True
    app.include_router(router)
    async with AsyncClient(transport=ASGITransport(app), base_url="https://test") as client:
        assert (await client.get(PATH)).status_code == 401
        assert (await client.post(PATH, json={"id": ID, "text": "synthetic"})).status_code == 401


@pytest.mark.parametrize(
    ("note", "description", "expected"),
    [
        ("165 poha", "Poha", []),
        ("165 poha for office lunch", "Poha", ["work meal"]),
        ("165 poha on a retreat", "Poha", []),  # Not the standalone word "treat".
        ("165 work meal", "Work Meal", []),  # Never duplicate a main field.
    ],
)
async def test_suggested_tags_do_not_prevent_reviewed_expense_confirmation(
    api: tuple[AsyncClient, RecordingDB],
    note: str,
    description: str,
    expected: list[str],
) -> None:
    today = date(2026, 11, 30)
    checked = checked_draft(
        Draft(
            kind="expense",
            description=description,
            amount_paise=16500,
            occurred_on=today,
            category="Food & Dining",
            tags=["food", "work meal", "spicy"],
        ),
        note,
        {UUID(ID): "Practice bank"},
        {"Food & Dining": "expense"},
        today,
    )
    assert checked and checked.tags == expected and checked.account_id is None
    client, db = api
    assert not db.calls
    reviewed_tags = [
        {
            "name": tag,
            "normalized_name": tag,
            "source": "user_corrected",
            "confidence": 0.5,
            "review_status": "reviewed",
        }
        for tag in checked.tags
    ]
    reviewed = {
        "source_account_id": ID,
        "description": checked.description,
        "kind": checked.kind,
        "amount_paise": checked.amount_paise,
        "category": checked.category,
        "personal_share_paise": checked.amount_paise,
        "occurred_at": AT,
        "tags": reviewed_tags,
        "metadata": {"version": 1, "evidence": {}, "attributes": []} if reviewed_tags else None,
    }
    res = await client.post(PATH + "/" + ID + "/confirm", json={"version": 1, "draft": reviewed})
    assert res.status_code == 200
    assert [name for name, _ in db.calls] == ["money_chat_confirm"]
    assert db.calls[0][1]["p_draft"]["tags"] == reviewed_tags


def test_old_draft_tag_repair_changes_only_its_pending_review_projection() -> None:
    raw_tags = [
        {
            "name": name,
            "normalizedName": name.lower(),
            "selected": selected,
            "confidence": confidence,
        }
        for name, selected, confidence in (
            ("Spicy", True, 0.5),
            ("Work Meal", True, 99),
            ("Work Meal", False, 0.5),
            ("WORK MEAL", True, 0.5),
            ("Treat", True, 0.5),
        )
    ]
    raw = {
        **ROW,
        "text": "165 poha for office lunch",
        "draft": {
            "format": "review-v1",
            "value": {
                "kind": "debit",
                "merchant": "Poha",
                "category": "Food & Dining",
                "amountPaise": 16500,
                "tags": raw_tags,
            },
        },
    }
    original = deepcopy(raw)
    reviewed = rpc_row(raw)
    assert reviewed.draft and reviewed.draft["value"]["tags"] == [
        {"name": "Work Meal", "normalizedName": "work meal", "selected": False, "confidence": 0.5}
    ]
    assert raw == original
    for status in ("answered", "cancelled", "confirmed"):
        assert rpc_row({**raw, "status": status}).draft == raw["draft"]
