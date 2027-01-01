"""Build one date-scoped set of evidence from the validated monthly ledger reads."""
from datetime import date, datetime
from html import escape
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from pydantic import BaseModel

from .monthly_review import MonthlyEntry, MonthlyReview
from .supabase_rest import SupabaseRestClient


class ReportLine(BaseModel):
    entry: MonthlyEntry
    category: str | None


class ReviewWindow(BaseModel):
    start: date
    end: date
    purchase_count: int
    spend_paise: int
    income_paise: int
    refund_paise: int
    card_repaid_paise: int
    entries: list[ReportLine]


async def read_window(client: SupabaseRestClient, start: date, end: date) -> ReviewWindow:
    today = datetime.now(ZoneInfo("Asia/Kolkata")).date()
    if not date(1900, 1, 1) <= start <= end <= today or (end-start).days > 365:
        raise HTTPException(422, "Choose up to 366 days, ending no later than today.")
    raw = await client.rpc("money_review_window", {"p_start": start.isoformat(),
                                                   "p_end": end.isoformat()})
    try:
        if not isinstance(raw, list):
            raise ValueError
        expected = start.replace(day=1)
        rows: list[ReportLine] = []
        seen = set()
        for item in raw:
            report = MonthlyReview.model_validate(item)
            if report.month != expected.strftime("%Y-%m") or expected > end:
                raise ValueError
            expected = date(expected.year + (expected.month == 12), expected.month % 12 + 1, 1)
            lines = [ReportLine(entry=e, category=g.label)
                     for g in report.categories for e in g.entries]
            lines.extend(ReportLine(entry=e, category=None) for e in report.other_activity)
            for line in lines:
                e = line.entry
                if e.id in seen:
                    raise ValueError
                seen.add(e.id)
                if start <= e.date <= end:
                    rows.append(line)
        if expected <= end:
            raise ValueError
    except ValueError:
        raise HTTPException(503, "Could not verify every month in this report.") from None
    def total(kind: str) -> int:
        return sum((r.entry.personal_share_paise if r.entry.personal_share_paise is not None
                    else r.entry.amount_paise) for r in rows if r.entry.kind == kind)
    return ReviewWindow(start=start, end=end, purchase_count=sum(
        r.entry.kind == "expense" for r in rows), spend_paise=total("expense"),
        income_paise=total("income"), refund_paise=total("refund"),
        card_repaid_paise=total("card_repayment"),
        entries=sorted(rows, key=lambda r: (r.entry.date, r.entry.id), reverse=True))


def render_export(report: ReviewWindow) -> str:
    def money(value: int) -> str:
        return f"₹{value//100:,}.{value%100:02d}"
    title = f"Artha financial review · {report.start} to {report.end}"
    totals = "".join(f"<dt>{name}</dt><dd>{money(value)}</dd>" for name, value in [
        ("Recorded purchases · your share", report.spend_paise), ("Income", report.income_paise),
        ("Refunds received", report.refund_paise), ("Card bills paid", report.card_repaid_paise)])
    rows = "".join(f"<li>{r.entry.date} · {escape(r.entry.label)} · {escape(r.entry.account)}"
                   f" · {escape(r.entry.kind.replace('_', ' '))} · {money(r.entry.amount_paise)}"
                   + (f" (your share: {money(r.entry.personal_share_paise)})"
                      if r.entry.personal_share_paise is not None and
                      r.entry.personal_share_paise != r.entry.amount_paise else "")
                   + "</li>" for r in report.entries)
    return ('<!doctype html><html lang="en"><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1">'
            f'<title>{title}</title><main><h1>{title}</h1><p>India time · recorded entries only. '
            f'Card repayments are not new purchases.</p><dl>{totals}</dl><h2>Evidence</h2>'
            f'<ul>{rows}</ul></main></html>')
