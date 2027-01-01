"""Render a monthly notification. This module has no credentials or mail transport."""
from calendar import monthrange
from datetime import date
from html import escape
from typing import Literal

from pydantic import BaseModel

from .review_window import ReviewWindow


class EmailPreview(BaseModel):
    subject: str
    html: str
    text: str
    delivery: Literal["preview_only"] = "preview_only"


def render_month_email(report: ReviewWindow) -> EmailPreview:
    first = report.start
    if first.day != 1 or report.end != date(first.year, first.month,
                                            monthrange(first.year, first.month)[1]):
        raise ValueError("A monthly email requires a whole calendar month")
    period = first.strftime("%B %Y")
    url = f"https://artha-web-one.vercel.app/money/review?month={first:%Y-%m}"
    subject = f"Your Artha money review for {period}"
    intro = ("Your review separates purchases from refunds and credit-card repayments. "
             "Sign in to see the figures and the entries behind them.")
    footer = "Amounts, account names and transactions are not included in this email."
    return EmailPreview(subject=subject, text=f"{subject}\n\n{intro}\n\n{url}\n\n{footer}",
                        html=('<!doctype html><html lang="en"><meta charset="utf-8">'
                              '<meta name="viewport" content="width=device-width,initial-scale=1">'
                              '<body style="font:16px/1.6 Arial,sans-serif;color:#19382e">'
                              '<main style="max-width:36em;margin:auto;padding:24px">'
                              f'<p>Artha · Monthly review</p><h1>{period}</h1><p>{intro}</p>'
                              f'<p><a href="{escape(url, quote=True)}">Open my private review</a>'
                              f'</p><p>{footer}</p></main></body></html>'))
