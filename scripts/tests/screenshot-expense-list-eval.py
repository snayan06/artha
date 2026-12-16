"""Opt-in image model check: uses only the synthetic picture generated here, never user files.

Run using apps/api's Python with PYTHONPATH=apps/api/src and provider credentials exported.
Usage: python scripts/tests/screenshot-expense-list-eval.py --provider cloudflare --font /path/to/font.ttf
"""

import argparse
import asyncio
import base64
import io
import time

from artha_api.money_agent import PlannerError
from artha_api.money_cloudflare import WorkersPlanner, credentials
from artha_api.money_gemini import GeminiPlanner, gemini_api_key
from artha_api.money_image import interpret
from PIL import Image, ImageDraw, ImageFont

ROWS = [
    ("Orchard Shop", 84, "Grocery", "Practice CC / RuPay"),
    ("Blue Market", 42, "Grocery", "Example Bank / UPI"),
    ("Grove Foods", 107, "Grocery", "Practice CC / RuPay"),
    ("Little Shop", 33, "Grocery", "Practice CC / RuPay"),
    ("Green Shop", 57, "Grocery", "Practice CC / RuPay"),
    ("Square Store", 71, "Grocery", "Practice CC / RuPay"),
    ("Oak Shop", 96, "Grocery", "Example Bank / UPI"),
    ("Long Fictional Corner Cafe 27", 45, "Food", "Example Bank / UPI"),
    ("Elm Cafe", 82, "Food", "Practice CC / RuPay"),
    ("Practice Rail", 321, "Refund", "Example Bank / UPI"),
]
FOOTER = [
    "Practice CC: Rs 434",
    "Example Bank: Rs 183",
    "Total Spending: Rs 617",
    "Refund: Rs 321",
]


def image(font_path):
    canvas = Image.new("RGB", (1100, 980), "#f5f5f5")
    font = (
        ImageFont.truetype(font_path, 29)
        if font_path
        else ImageFont.load_default(size=29)
    )
    draw = ImageDraw.Draw(canvas)
    lines = ["Today", ""]
    for name, n, category, source in ROWS:
        line = f"• {name} – Rs {n} ({category} | {source})"
        if "Cafe 27" in name:
            line = line.replace("Bank / UPI", "Bank /\n  UPI")
        lines.extend(line.splitlines())
    for i, line in enumerate(lines + ["", *FOOTER]):
        draw.text((25, 20 + 47 * i), line, font=font, fill="#111111")
    buf = io.BytesIO()
    canvas.save(buf, "JPEG", quality=86)
    return base64.b64encode(buf.getvalue()).decode()


async def main():
    arg = argparse.ArgumentParser(description=__doc__)
    arg.add_argument("--provider", choices=("cloudflare", "gemini"), required=True)
    arg.add_argument("--font")
    args = arg.parse_args()
    planner = None
    if args.provider == "cloudflare" and (config := credentials()):
        planner = WorkersPlanner(*config)
    if args.provider == "gemini" and (key := gemini_api_key()):
        planner = GeminiPlanner(key)
    if planner is None:
        raise SystemExit("No credentials configured for the selected provider")
    started = time.monotonic()
    try:
        result = await interpret(planner, image(args.font), str)
    except PlannerError as exc:
        raise SystemExit(
            f"{args.provider} failed in {time.monotonic() - started:.1f}s: {type(exc).__name__}"
        ) from None
    text = (result.list_text or "").casefold()
    rows = [s for s in text.splitlines() if s.startswith("•")]
    match = len(rows) == len(ROWS) and all(
        name.casefold() in line
        and f"₹{n}" in line
        and source.casefold() in line
        and category.casefold() in line
        for (name, n, category, source), line in zip(ROWS, rows, strict=False)
    )
    footer = all(s.replace("Rs ", "₹").casefold() in text for s in FOOTER)
    print(
        f"{args.provider} elapsed={time.monotonic() - started:.1f}s calls={planner.calls_used} "
        f"kind={result.kind} rows={len(rows)} exact_fields={match} footer={footer}"
    )
    if not (match and footer):
        raise SystemExit(1)


if __name__ == "__main__":
    asyncio.run(main())
