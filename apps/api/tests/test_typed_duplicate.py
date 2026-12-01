from datetime import date, datetime
from unittest.mock import AsyncMock
from uuid import UUID

import pytest
from fastapi import HTTPException

from artha_api import money_agent_routes as routes
from artha_api.auth import AuthContext
from artha_api.money_agent import IST, AgentRequest, Draft, Plan
from artha_api.schemas import CaptureContextResponse

H = "a8000000-0000-4000-8000-000000000001"
A = "a8000000-0000-4000-8000-000000000002"
ID = "a8000000-0000-4000-8000-000000000003"
OTHER = "a8000000-0000-4000-8000-000000000004"
AUTH = AuthContext(user_id=H)


@pytest.mark.parametrize(("day", "account", "description", "basis"), [
    (1, A, "SAMPLE Shop", "description_account"),
    (1, None, "SAMPLE  Shop", "description"),
    (1, A, "Morning snack", "account"), (1, None, "Morning snack", "amount_day"),
    (2, A, "Sample shop", None), (1, OTHER, "Sample shop", None),
])
async def test_typed_duplicate_is_exact_scope_without_auto_confirmation(
    day, account, description, basis,
):
    db = AsyncMock()
    db.rpc.return_value = H

    async def fetch(method, path, *, params):
        assert method == "GET" and params["household_id"] == "eq." + H
        if path == "household_members":
            return [{"profile_id": H, "role": "owner"}]
        assert path == "transactions" and params["direction"] == "eq.expense"
        assert params["status"] == "eq.posted" and params["currency"] == "eq.INR"
        assert params["amount_paise"] == "eq.35000" and params["limit"] == "12"
        assert params["and"] == (
            f"(occurred_at.gte.2026-11-{day:02}T00:00:00+05:30,"
            f"occurred_at.lt.2026-11-{day+1:02}T00:00:00+05:30)"
        )
        assert params.get("account_id") == ("eq." + account if account else None)
        if day != 1 or account == OTHER:
            return []
        return [{"id": ID, "merchant": "Sample shop"}]

    db.request.side_effect = fetch
    draft = Draft(kind="expense", amount_paise=35000, description=description,
                  account_id=UUID(account) if account else None, occurred_on=date(2026,11,day))
    match = await routes.typed_expense_match(db, AUTH, draft)
    assert match == ({"id": ID, "basis": basis} if basis else None)
    db.rpc.assert_awaited_once_with("get_current_household")


@pytest.mark.parametrize("error", [None, TimeoutError(), HTTPException(503), ValueError("private")])
async def test_duplicate_lookup_after_model_never_blocks_or_feeds_back_rows(monkeypatch, error):
    today = datetime.now(IST).date()
    req = AgentRequest(turn_id=UUID(ID), message="350 Sample shop")
    db = AsyncMock()
    planner = AsyncMock()
    planner.choose.side_effect = [
        Plan(action="prepare"),
        Draft(kind="expense", description="Sample shop", amount_paise=35000, occurred_on=today),
    ]
    monkeypatch.setattr(routes, "capture_context", AsyncMock(return_value=CaptureContextResponse(
        accounts=[], categories=[]
    )))
    match = AsyncMock(side_effect=error, return_value={"basis":"description", "id":OTHER})
    monkeypatch.setattr(routes, "typed_expense_match", match)
    events = [x async for x in routes.run_turn(req, planner, db, AUTH)]
    card = events[-1][1]
    assert card["kind"] == "draft" and card["draft"]["amount_paise"] == 35000
    assert card["duplicate_check"] == (
        {"basis":"unavailable"} if error else {"basis":"description","id":OTHER}
    )
    assert match.await_count == 1 and planner.choose.await_count == 2
    assert OTHER not in str(planner.choose.await_args_list)
    db.rpc.assert_not_awaited()
    db.request.assert_not_awaited()


async def test_non_owner_cannot_read_duplicate_candidates():
    db = AsyncMock()
    db.rpc.return_value = H
    db.request.return_value = [{"profile_id": OTHER, "role": "owner"}]
    with pytest.raises(HTTPException) as ex:
        await routes.typed_expense_match(db, AUTH, Draft(
            kind="expense", description="Sample shop", amount_paise=35000, occurred_on=date.today(),
        ))
    assert ex.value.status_code == 403 and db.request.await_count == 1
