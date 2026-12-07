"""Opt-in, hosted Money Chat replay using ONLY fabricated inputs and accounts; no database."""

from __future__ import annotations

import asyncio
from datetime import date
from typing import Any
from uuid import UUID, uuid4

from .money_agent import AgentRequest, Scope
from .money_agent_routes import run_with_tools
from .money_cloudflare import WorkersPlanner, credentials
from .schemas import CaptureContextResponse

CARD = UUID("00000000-0000-4000-8000-000000000001")
BANK = UUID("00000000-0000-4000-8000-000000000002")
DAY = date(2026, 12, 7)
CTX = CaptureContextResponse.model_validate(
    {
        "accounts": [
            {"id": str(CARD), "name": "Cedar Valley Bank", "kind": "credit_card"},
            {"id": str(BANK), "name": "Birch", "kind": "bank"},
        ],
        "categories": [
            {"id": c, "name": c, "kind": "expense"}
            for c in ("Food & Dining", "Entertainment", "Groceries", "Other")
        ],
    }
)
BATCH = (
    "6th dec\n76 samosa cedar cc\nMira bakery 43 + 28 cedar cc\n"
    "arcade 430 cedar cc\n55 rs ice cream birch\n19 rs tea cedar bank"
)


async def context() -> CaptureContextResponse:
    return CTX


async def aliases(_: CaptureContextResponse, message: str) -> dict[str, UUID]:
    return {s: CARD for s in ("cedar cc", "cedar bank") if s in message.lower()}


async def no_ledger(*args: object) -> Any:
    raise AssertionError("A recording request unexpectedly asked for a ledger report")


async def run() -> bool:
    config = credentials()
    if not config:
        raise SystemExit("Requires configured Cloudflare pilot credentials. No ledger is used.")
    ok = True
    for name, text, expected in (
        ("single", "76 samosa cedar cc 6th dec", [(7600, CARD)]),
        ("addition", "Mira bakery 43 + 28 cedar cc on 6th dec", [(7100, CARD)]),
        (
            "five-line batch",
            BATCH,
            [(7600, CARD), (7100, CARD), (43000, CARD), (5500, BANK), (1900, CARD)],
        ),
    ):
        planner = WorkersPlanner(*config)
        req = AgentRequest(turn_id=uuid4(), message=text, scope=Scope(month="2026-12"))
        try:
            events = [
                e
                async for e in run_with_tools(
                    req,
                    planner,
                    today=DAY,
                    load_context=context,
                    load_overview=no_ledger,
                    alias_lookup=aliases,
                )
            ]
            card = events[-1][1]
            drafts = (
                [card["draft"]]
                if card["kind"] == "draft"
                else [i["draft"] for i in card.get("items", [])]
            )
            values = [(d["amount_paise"], d["account_id"]) for d in drafts]
            passed = values == [(amount, str(key)) for amount, key in expected] and all(
                d["occurred_on"] == "2026-12-06" for d in drafts
            )
            if name == "five-line batch":
                expected_food_rows = (0, 3, 4)
                passed = passed and all(
                    drafts[n].get("category") == "Food & Dining" for n in expected_food_rows
                )
            print(
                f"{name}: {card['kind']}; {len(drafts)} drafts; "
                f"values/accounts/date {'PASS' if passed else 'FAIL'}; calls={planner.calls_used}",
                flush=True,
            )
            if not passed:
                print(
                    "  synthetic drafts:",
                    [
                        (d["amount_paise"], d["occurred_on"], d["account_id"], d.get("description"))
                        for d in drafts
                    ],
                    flush=True,
                )
        except Exception as exc:
            print(f"{name}: {type(exc).__name__}; calls={planner.calls_used}", flush=True)
            passed = False
        ok &= passed
    return ok


if __name__ == "__main__":
    raise SystemExit(0 if asyncio.run(run()) else 1)
