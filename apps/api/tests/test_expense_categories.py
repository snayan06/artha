from typing import Any

from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from artha_api.production_routes import production_client, router

CAT = "fd59994b-c4f2-4bc5-9d58-0e8051dfbd55"
TX = "c40ed871-b666-4e11-8422-915b487a7ac4"


async def test_only_category_fields_reach_owner_scoped_commands() -> None:
    calls: list[tuple[str, dict[str, Any]]] = []

    class Recording:
        async def rpc(self, name: str, params: dict[str, Any]) -> dict[str, str]:
            calls.append((name, params))
            return {"id": CAT, "name": "Weekend trips", "kind": "expense"}

    app = FastAPI()
    app.include_router(router)
    app.dependency_overrides[production_client] = Recording
    async with AsyncClient(transport=ASGITransport(app), base_url="https://test") as client:
        create = "/api/v1/expense-categories"
        change = f"/api/v1/transactions/{TX}/expense-category"
        for bad in ({"name": "  "}, {"name": "x" * 81}, {"name": "Trips", "household_id": CAT}):
            assert (await client.post(create, json=bad)).status_code == 422
        for bad in ({"category_id": "no"}, {"category_id": CAT, "amount_paise": 10}):
            assert (await client.patch(change, json=bad)).status_code == 422
        assert not calls
        category = await client.post(create, json={"name": " Weekend   trips  "})
        assert category.status_code == 200
        assert category.json() == {"id": CAT, "name": "Weekend trips", "kind": "expense"}
        assert (await client.patch(change, json={"category_id": CAT})).json() == category.json()
    assert calls == [
        ("ensure_expense_category", {"p_name": "Weekend trips"}),
        ("set_expense_category", {
            "p_transaction_id": TX, "p_category_id": CAT, "p_expected_category_id": None,
        }),
    ]
