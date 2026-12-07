from copy import deepcopy

import pytest
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from artha_api.money_agent_routes import router
from artha_api.production_routes import production_client

URL = "/api/v1/money-chat/monthly-review"
MONTH = "2025-11"


def row(n, kind, gross, share=None, destination=None):
    return {
        "id": f"0a000000-1111-4111-8111-{n:012d}",
        "date": MONTH + "-01",
        "kind": kind,
        "label": f"Entry {n}",
        "account": "Sample account",
        "destination_account": destination,
        "amount_paise": gross,
        "personal_share_paise": share,
    }


def sample():
    return {
        "month": MONTH,
        "purchase_count": 2,
        "spend_paise": 6300,
        "income_paise": 15000,
        "refund_paise": 500,
        "card_repaid_paise": 4100,
        "categories": [
            {
                "label": "Food",
                "amount_paise": 6300,
                "entries": [
                    row(1, "expense", 8000, 4000),
                    row(2, "expense", 2300, 2300),
                ],
            },
        ],
        "other_activity": [
            row(3, "income", 15000, 15000),
            row(4, "refund", 500, 500),
            row(5, "card_repayment", 4100, destination="Sample card"),
            row(6, "transfer", 100, destination="Cash"),
            row(7, "settlement_out", 250),
            row(8, "settlement_in", 170),
            row(9, "refund_needs_review", 8800, 8800),
        ],
    }


class FakeReads:
    def __init__(self, report):
        self.receipt = report
        self.calls = []

    async def rpc(self, name, params):
        self.calls.append((name, params))
        return self.receipt


async def read(report, *, month=MONTH, authenticated=True):
    gate = FastAPI()
    gate.state.is_production = True
    gate.include_router(router)
    fake = FakeReads(report)
    if authenticated:
        gate.dependency_overrides[production_client] = lambda: fake
    async with AsyncClient(transport=ASGITransport(app=gate), base_url="http://local") as client:
        response = await client.get(URL, params={"month": month})
    return response, fake.calls


async def test_owner_read_uses_no_supplied_owner_and_total_agrees_with_personal_shares():
    receipt = sample()
    response, calls = await read(receipt)
    assert response.status_code == 200, response.text
    assert response.json() == receipt
    assert response.headers["cache-control"] == "private, no-store"
    assert calls == [("monthly_money_review", {"p_month": MONTH + "-01"})]


async def test_requires_signed_in_jwt():
    response, calls = await read(sample(), authenticated=False)
    assert response.status_code == 401 and not calls


@pytest.mark.parametrize("month", ["", "2025-00", "2025-13", "2025-1", "2099-01"])
async def test_invalid_future_or_incomplete_month_never_reads(month):
    response, calls = await read(sample(), month=month)
    assert response.status_code == 422 and not calls


@pytest.mark.parametrize(
    "failure",
    [
        "income_total",
        "refund_total",
        "purchase_count",
        "repayment_total",
        "gross_as_spend",
        "duplicate_row",
        "null_date",
        "wrong_month",
        "wrong_source_month",
        "extra_field",
        "boolean_money",
        "purchase_without_share",
        "transfer_without_destination",
        "empty_group",
    ],
)
async def test_inconsistent_receipt_fails_closed_without_leaking_rows(failure):
    receipt = deepcopy(sample())
    first = receipt["categories"][0]["entries"][0]
    if failure in {"income_total", "refund_total", "purchase_count", "repayment_total"}:
        key = {
            "income_total": "income_paise",
            "refund_total": "refund_paise",
            "purchase_count": "purchase_count",
            "repayment_total": "card_repaid_paise",
        }[failure]
        receipt[key] += 1
    elif failure == "gross_as_spend":
        receipt["categories"][0]["amount_paise"] = receipt["spend_paise"] = 10_300
    elif failure == "duplicate_row":
        receipt["other_activity"][-1]["id"] = first["id"]
    elif failure == "null_date":
        first["date"] = None
    elif failure == "wrong_month":
        receipt["month"] = "2025-12"
    elif failure == "wrong_source_month":
        first["date"] = "2025-10-31"
    elif failure == "extra_field":
        first["source_message"] = "private source message"
    elif failure == "boolean_money":
        first["amount_paise"] = True
    elif failure == "purchase_without_share":
        first["personal_share_paise"] = None
    elif failure == "transfer_without_destination":
        receipt["other_activity"][3]["destination_account"] = None
    else:
        receipt["categories"][0]["entries"] = []
    response, _ = await read(receipt)
    assert response.status_code == 503
    assert "Sample account" not in response.text and "private source" not in response.text


async def test_empty_month_shows_zero_without_making_up_sources():
    empty = {
        k: (v if k == "month" else [] if isinstance(v, list) else 0) for k, v in sample().items()
    }
    response, _ = await read(empty)
    assert response.status_code == 200 and response.json() == empty
