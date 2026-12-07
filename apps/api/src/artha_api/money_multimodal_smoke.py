"""Fixed synthetic text and image checks. No user input, database or private-mode switch."""

import argparse
import asyncio
import base64
import json
from collections.abc import Sequence
from io import BytesIO
from os import getenv

from PIL import Image, ImageDraw, ImageFont

from . import money_cloudflare as cf
from .money_agent import PlannerError, PlannerQuotaError
from .money_agent_routes import _amount
from .money_examples_eval import CASES, evaluate
from .money_gemini import GeminiPlanner
from .money_image import interpret
from .money_policy import example_key


class SmokePlanner(GeminiPlanner):
    # Explicit alternative for this offline-fixture evaluation; never a production fallback.
    model_id = "gemini-3.5-flash-lite"


def ticket() -> str:
    with Image.new("RGB", (700, 300), "white") as image, BytesIO() as buf:
        ImageDraw.Draw(image).multiline_text(
            (32, 32),
            "Bus ticket\nPayment successful\nYou paid: INR 217.00",
            font=ImageFont.load_default(size=34),
            fill="black",
            spacing=17,
        )
        image.save(buf, "JPEG")
        return base64.b64encode(buf.getvalue()).decode("ascii")


def card_timeline(
    pending: bool = False, *, yearless: bool = False, allocation: bool = False
) -> str:
    """Invented card-payment screen; no user image, account identifiers or real amounts."""
    stamp = "14 Nov 10:09 AM" if yearless else "14 Nov 2025 10:09 AM"
    rows = (
        [
            "Card bill",
            "Total outstanding: INR 742.50",
            "Due in 8 days",
            "Payment not started",
        ]
        if pending
        else [
            "Card bill payment",
            "Amount: INR 742.50",
            "PAYMENT SUCCESSFUL",
            f"Payment received    {stamp}",
            "Paid using UPI and CRED balance",
            *(["UPI: INR 700.00", "Wallet balance used: INR 42.50"] if allocation else []),
            f"Deposited to card   {stamp}",
            "SBI may take two working days to show",
            "this payment in your statement.",
            "Due date: in 8 days",
        ]
    )
    with Image.new("RGB", (720, 850), "#182023") as image, BytesIO() as buf:
        draw = ImageDraw.Draw(image)
        draw.rectangle((24, 52, 696, 780), fill="white")
        draw.multiline_text(
            (46, 90),
            "\n".join(rows),
            font=ImageFont.load_default(size=25),
            fill="#172521",
            spacing=24,
        )
        image.save(buf, "JPEG")
        return base64.b64encode(buf.getvalue()).decode("ascii")


SMOKE_CASES = (
    "spend-evidence",
    "ticket-image",
    "image-and-caption",
    "image-caption-conflict",
    "card-repayment-image",
    "card-repayment-bank-caption",
    "card-repayment-yearless",
    "printed-wallet-share",
    "outstanding-is-not-paid",
)


async def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--hosted", action="store_true", help="Send only the built-in samples.")
    parser.add_argument("--provider", choices=("gemini", "cloudflare"), default="gemini")
    parser.add_argument("--case", action="append", choices=SMOKE_CASES)
    args = parser.parse_args(argv)
    if not args.hosted:
        print("Offline: fictional spending, ticket and card-bill timeline. Zero provider calls.")
        return 0
    key, config = example_key(), cf.credentials()
    for case in args.case or SMOKE_CASES:
        planner: cf.WorkersPlanner | SmokePlanner
        if args.provider == "cloudflare":
            if not config or getenv("ARTHA_CLOUDFLARE_TIER") != "free_verified":
                parser.error("Configure a Workers Free account and scoped Workers AI token first.")
            planner = cf.WorkersPlanner(*config)
        elif key:
            planner = SmokePlanner(key)
        else:
            parser.error("Configure a verified free evaluation key first.")
        try:
            if case == "spend-evidence":
                ok, _ = await evaluate(next(c for c in CASES if c.id == case), planner)
            elif case == "ticket-image":
                card = await interpret(planner, ticket(), _amount)
                ok = card.kind == "transaction" and card.suggestion == "Paid ₹217 for transport"
            elif case == "image-and-caption":
                card = await interpret(planner, ticket(), _amount, "₹217 from Practice card")
                ok = (
                    card.kind == "transaction"
                    and card.suggestion == "Paid ₹217 for transport"
                    and card.caption_context == "from Practice card"
                )
            elif case == "image-caption-conflict":
                card = await interpret(
                    planner, ticket(), _amount, "I paid ₹500 for this bus ticket"
                )
                ok = card.kind == "clarify"
            elif case == "outstanding-is-not-paid":
                card = await interpret(planner, card_timeline(pending=True), _amount)
                ok = card.kind in {"balances", "clarify"}
            else:
                caption = "Paid from my bank" if case == "card-repayment-bank-caption" else ""
                yearless = case == "card-repayment-yearless"
                if yearless:
                    caption = "paid from Axis"
                allocation = case == "printed-wallet-share"
                card = await interpret(
                    planner,
                    card_timeline(yearless=yearless, allocation=allocation),
                    _amount,
                    caption,
                )
                ok = (
                    card.kind == "card_repayment"
                    and card.repayment is not None
                    and card.repayment.amount_paise == 74250
                    and card.repayment.funding == "multiple"
                    and card.repayment.card_issuer == "SBI"
                    and card.repayment.wallet_paise == (4250 if allocation else None)
                    and set(card.repayment.funding_sources) == {"UPI", "wallet"}
                    and (
                        card.occurred_on is None
                        and (card.repayment.printed_month, card.repayment.printed_day) == (11, 14)
                        if yearless
                        else str(card.occurred_on) == "2025-11-14"
                    )
                )
        except PlannerQuotaError:
            print(json.dumps({"case": case, "outcome": "quota", "retry": False}))
            return 2
        except PlannerError:
            print(json.dumps({"case": case, "outcome": "unverified", "retry": False}))
            return 2
        print(json.dumps({"case": case, "model": planner.model_id, "exact": ok}))
        if not ok:
            return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(asyncio.run(main()))
