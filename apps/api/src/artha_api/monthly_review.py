"""A private, source-verified monthly ledger review for the signed-in app."""

from datetime import date as CalendarDate
from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator

from .supabase_rest import SupabaseRestClient

Month = Annotated[str, Field(pattern=r"^(?:19|20)\d{2}-(?:0[1-9]|1[0-2])$")]
Paise = Annotated[int, Field(strict=True, ge=0, le=9_007_199_254_740_991)]
Text = Annotated[str, Field(min_length=1, max_length=160)]
ActivityKind = Literal[
    "expense",
    "income",
    "refund",
    "refund_needs_review",
    "card_repayment",
    "transfer",
    "settlement_in",
    "settlement_out",
]


class ReportShape(BaseModel):
    model_config = ConfigDict(extra="forbid")


class MonthlyEntry(ReportShape):
    id: UUID
    kind: ActivityKind
    date: CalendarDate
    label: Text
    account: Text
    destination_account: Text | None
    amount_paise: Paise
    personal_share_paise: Paise | None

    @model_validator(mode="after")
    def check_share(self) -> "MonthlyEntry":
        ordinary = self.kind in {"expense", "income", "refund", "refund_needs_review"}
        if ordinary != (self.personal_share_paise is not None):
            raise ValueError("Incorrect ownership basis")
        if self.personal_share_paise is not None and self.personal_share_paise > self.amount_paise:
            raise ValueError("Invalid personal share")
        if (self.kind in {"transfer", "card_repayment"}) != (self.destination_account is not None):
            raise ValueError("Incorrect destination")
        return self


class MonthlyCategory(ReportShape):
    label: Text
    amount_paise: Paise
    entries: list[MonthlyEntry] = Field(min_length=1)


class MonthlyReview(ReportShape):
    month: Month
    purchase_count: int = Field(strict=True, ge=0)
    spend_paise: Paise
    income_paise: Paise
    refund_paise: Paise
    card_repaid_paise: Paise
    categories: list[MonthlyCategory]
    other_activity: list[MonthlyEntry]

    @model_validator(mode="after")
    def reconcile(self) -> "MonthlyReview":
        seen: set[UUID] = set()
        for group in self.categories:
            if (
                any(e.kind != "expense" for e in group.entries)
                or sum(e.personal_share_paise or 0 for e in group.entries) != group.amount_paise
            ):
                raise ValueError("Category does not reconcile")
        purchases = [e for g in self.categories for e in g.entries]
        if self.purchase_count != len(purchases) or self.spend_paise != sum(
            g.amount_paise for g in self.categories
        ):
            raise ValueError("Purchases do not reconcile")
        values = {"income": 0, "refund": 0, "card_repayment": 0}
        for row in self.other_activity:
            if row.kind == "expense":
                raise ValueError("Misplaced purchase")
            if row.kind in values:
                values[row.kind] += (
                    row.amount_paise
                    if row.kind == "card_repayment"
                    else row.personal_share_paise or 0
                )
        if (self.income_paise, self.refund_paise, self.card_repaid_paise) != (
            values["income"],
            values["refund"],
            values["card_repayment"],
        ):
            raise ValueError("Activity totals do not reconcile")
        for row in (*purchases, *self.other_activity):
            if row.date.isoformat()[:7] != self.month or row.id in seen:
                raise ValueError("Source identity or month mismatch")
            seen.add(row.id)
        return self


async def read_monthly_review(client: SupabaseRestClient, month: str) -> MonthlyReview:
    if month > datetime.now(ZoneInfo("Asia/Kolkata")).strftime("%Y-%m"):
        raise HTTPException(422, "Choose this month or an earlier month")
    raw = await client.rpc("monthly_money_review", {"p_month": month + "-01"})
    try:
        report = MonthlyReview.model_validate(raw)
        if report.month != month:
            raise ValueError("Unexpected report month")
        return report
    except ValueError:
        raise HTTPException(
            503, "Could not verify this monthly review. Please try again."
        ) from None
