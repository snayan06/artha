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


async def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--hosted", action="store_true", help="Send only the built-in samples.")
    parser.add_argument("--provider", choices=("gemini", "cloudflare"), default="gemini")
    args = parser.parse_args(argv)
    if not args.hosted:
        print("Offline: spend-evidence + generated INR 217 bus ticket. Zero provider calls.")
        return 0
    key, config = example_key(), cf.credentials()
    for case in ("spend-evidence", "ticket-image", "image-and-caption", "image-caption-conflict"):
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
            else:
                card = await interpret(
                    planner, ticket(), _amount, "I paid ₹500 for this bus ticket"
                )
                ok = card.kind == "clarify"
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
