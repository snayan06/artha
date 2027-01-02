"""Owner-bound report snapshots shared by the page and HTML export."""

import asyncio
import hashlib
import hmac
import json
from calendar import monthrange
from datetime import date, datetime, timedelta
from html import escape
from os import getenv
from typing import Any
from zoneinfo import ZoneInfo

from fastapi import HTTPException

from .money_agent import Planner
from .monthly_review import read_monthly_review
from .monthly_story import MonthlyStory, build_story
from .review_window import ReviewWindow, read_window, render_export
from .supabase_rest import SupabaseRestClient


class Publication(MonthlyStory):
    previous_spend_paise: int | None
    previous_purchase_count: int | None
    comparison_available: bool


def canonical(value: object) -> bytes:
    return json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode()


def seal(key: bytes, owner: str, month: str, source: str, report: Publication) -> dict[str, Any]:
    payload = report.model_dump(mode="json")
    mac = hmac.digest(key, canonical([owner, month, source, payload]), "sha256").hex()
    return {"report": payload, "mac": mac}


def unseal(raw: Any, key: bytes, owner: str, month: str, source: str) -> Publication | None:
    if not isinstance(raw, dict) or not isinstance(raw.get("mac"), str):
        return None
    signed = canonical([owner, month, source, raw.get("report")])
    expected = hmac.digest(key, signed, "sha256").hex()
    if not hmac.compare_digest(raw["mac"].encode(), expected.encode()):
        return None
    return Publication.model_validate(raw["report"])


async def prepare(
    client: SupabaseRestClient,
    owner: str,
    month: str,
    provider: str | None,
    planner: Planner | None,
) -> tuple[ReviewWindow, Publication]:
    today = datetime.now(ZoneInfo("Asia/Kolkata")).date()
    first = date.fromisoformat(month + "-01")
    last = min(date(first.year, first.month, monthrange(first.year, first.month)[1]), today)
    if first > today:
        raise HTTPException(422, "Choose this month or an earlier month.")
    if first.year == 1900 and first.month == 1:
        current, previous = await read_window(client, first, last), None
    else:
        current, previous = await asyncio.gather(
            read_window(client, first, last),
            read_monthly_review(client, (first - timedelta(days=1)).strftime("%Y-%m")),
        )
    count = previous.purchase_count if previous is not None else None
    amount = previous.spend_paise if previous is not None else None
    basis = [current.model_dump(mode="json"), amount, count, provider, "monthly-story-v1"]
    source = hashlib.sha256(canonical(basis)).hexdigest()
    params = {"p_month": first.isoformat(), "p_source": source}
    key = getenv("ARTHA_MONTHLY_STORY_SIGNING_KEY", "").strip().encode()
    if len(key) >= 32:
        existing = unseal(await client.rpc("get_monthly_story", params), key, owner, month, source)
        if existing is not None:
            return current, existing
    story = await build_story(current, planner)
    result = Publication(
        **story.model_dump(),
        previous_spend_paise=amount,
        previous_purchase_count=count,
        comparison_available=bool(
            first.strftime("%Y-%m") != today.strftime("%Y-%m") and count and current.purchase_count
        ),
    )
    # Do not freeze a provider outage into the month's saved AI review.
    if len(key) >= 32 and (result.mode == "analyst" or planner is None):
        envelope = seal(key, owner, month, source, result)
        if len(canonical(envelope)) > 28000:
            return current, result
        try:
            stored = await client.rpc("put_monthly_story", {**params, "p_story": envelope})
        except HTTPException as err:
            if err.status_code in (401, 403):
                raise
            return current, result
        verified = unseal(stored, key, owner, month, source)
        if verified is not None:
            return current, verified
    return current, result


def export_story(window: ReviewWindow, report: Publication) -> str:
    subtitle = "AI analyst" if report.mode == "analyst" else "Calculated review"
    sections = "".join(f"<p>{escape(p.text)}</p>" for p in report.paragraphs)
    if report.previous_spend_paise is not None and report.comparison_available:
        rupees, paise = divmod(report.previous_spend_paise, 100)
        sections += f"<p>Previous month's recorded purchases: ₹{rupees:,}.{paise:02d}.</p>"
    else:
        sections += "<p>Not enough comparable history for a month-on-month change.</p>"
    return render_export(window).replace(
        "<h2>Evidence</h2>",
        f"<h2>Your monthly review</h2><p>{subtitle}</p>{sections}<h2>Evidence</h2>",
        1,
    )
