from collections.abc import AsyncIterator
from typing import Any

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from artha_api.money_chat_routes import router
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
