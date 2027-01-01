from copy import deepcopy
from datetime import date

import pytest
from fastapi import HTTPException
from test_monthly_review import FakeReads, sample

from artha_api.review_window import read_window, render_export


async def test_cross_month_range_and_inert_export():
    a = sample()
    b = deepcopy(a)
    b["month"] = "2025-12"
    for row in [*b["categories"][0]["entries"], *b["other_activity"]]:
        row["id"] = row["id"].replace("0a000000", "0b000000")
        row["date"] = "2025-12-02"
    b["categories"][0]["entries"][0]["label"] = "<script>not code</script>"
    report = await read_window(FakeReads([a,b]), date(2025,11,30),date(2025,12,2))
    assert (report.purchase_count,report.spend_paise,report.refund_paise,
            report.card_repaid_paise)==(2,6300,500,4100)
    html = render_export(report)
    assert "<script>" not in html and "&lt;script&gt;" in html and "₹63.00" in html


async def test_missing_month_is_not_zero():
    with pytest.raises(HTTPException) as err:
        await read_window(FakeReads([sample()]), date(2025,11,1),date(2025,12,2))
    assert err.value.status_code==503


async def test_month_email_is_private_dynamic_and_cannot_send():
    from artha_api.review_email import render_month_email

    report=await read_window(FakeReads([sample()]),date(2025,11,1),date(2025,11,30))
    preview=render_month_email(report)
    assert preview.delivery=="preview_only" and "November 2025" in preview.subject
    for part in [preview.html,preview.text]:
        assert "/money/review?month=2025-11" in part
        assert "₹" not in part and all(str(r.entry.id) not in part for r in report.entries)
    with pytest.raises(ValueError):
        render_month_email(report.model_copy(update={"start":date(2025,11,2)}))


async def test_reversed_dates_do_not_query_ledger():
    db = FakeReads([])
    with pytest.raises(HTTPException) as err:
        await read_window(db,date(2025,12,5),date(2025,12,1))
    assert err.value.status_code==422 and not db.calls


async def test_analyst_ranks_verified_evidence_without_identifiers_or_notes():
    from artha_api.monthly_analyst import Selection, analyse

    report = await read_window(FakeReads([sample()]),date(2025,11,1),date(2025,11,30))

    class Model:
        async def choose(self, schema, instruction, data):
            assert all(set(f)=={"key","kind","count","amount_paise","denominator_paise"}
                       for f in data["facts"])
            return Selection(ranked_keys=["f0"])

    result = await analyse(report, Model())
    assert result.mode=="analyst" and result.findings[0].amount_paise==6300
    assert len(result.findings[0].entries)==2

    class Wrong:
        async def choose(self,*args):
            return Selection(ranked_keys=["made-up"])

    assert (await analyse(report, Wrong())).mode=="calculated"


async def test_exact_small_purchase_threshold_and_personal_share():
    from artha_api.monthly_analyst import evidence

    a=sample()
    e1,e2=a["categories"][0]["entries"]
    e1.update(amount_paise=20000,personal_share_paise=10000)
    e2.update(amount_paise=19999,personal_share_paise=19999)
    a["spend_paise"]=a["categories"][0]["amount_paise"]=29999
    report=await read_window(FakeReads([a]),date(2025,11,1),date(2025,11,30))
    small=next(f for f in evidence(report) if f.kind=="small")
    assert small.count==1 and small.amount_paise==19999 and small.denominator_paise==29999
