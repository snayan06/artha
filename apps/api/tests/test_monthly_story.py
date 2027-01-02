from datetime import date
from os import getenv

import pytest
from test_monthly_review import FakeReads, sample

from artha_api.money_agent import PlannerTimeout
from artha_api.monthly_story import build_story
from artha_api.review_window import read_window


async def fixture_window():
    data = sample()
    a, b = data["categories"][0]["entries"]
    data["categories"] = [
        {"label": "Private FOOD label", "entries": [a], "amount_paise": 4000},
        {"label": "Private TRAVEL label", "entries": [b], "amount_paise": 2300},
    ]
    return await read_window(FakeReads([data]), date(2025, 11, 1), date(2025, 11, 30))


class Writer:
    def __init__(self, paragraphs):
        self.paragraphs = paragraphs
        self.calls = 0

    async def choose(self, schema, instruction, payload):
        self.calls += 1
        assert set(payload) == {"facts"}
        for fact in payload["facts"]:
            assert set(fact) == {"key", "kind", "amount_paise", "denominator_paise", "count"}
            assert fact["kind"] in {"category", "small", "largest"}
            assert fact["key"].startswith("f") and fact["key"][1:].isdigit()
            assert all(type(fact[k]) is int for k in ["count", "amount_paise", "denominator_paise"])
        if isinstance(self.paragraphs, Exception):
            raise self.paragraphs
        return schema.model_validate({"paragraphs": self.paragraphs})


async def test_model_writes_verified_relationships_with_only_synthetic_keys():
    report = await fixture_window()
    planner = Writer([
        "{f0} ({f0.amount}) exceeded {f1} ({f1.amount}).",
        "In this period, both {f0} and {f1} represented all of recorded personal spending.",
    ])
    result = await build_story(report, planner)
    assert planner.calls == 1 and result.mode == "analyst"
    assert result.paragraphs[0].text == (
        "Your spending in “Private FOOD label” (₹40.00) exceeded "
        "your spending in “Private TRAVEL label” (₹23.00)."
    )
    assert "represented all" in result.paragraphs[1].text
    expected = {line.entry.id for line in report.entries if line.entry.kind == "expense"}
    assert all(set(paragraph.entries) == expected for paragraph in result.paragraphs)


async def test_model_can_choose_a_different_supported_interpretation():
    report = await fixture_window()
    planner = Writer(["{f1} made up less than half of recorded personal spending. "
                      "{f1} totalled {f1.amount}."])
    result = await build_story(report, planner)
    assert result.mode == "analyst" and len(result.paragraphs) == 1
    assert result.paragraphs[0].text.endswith(
        "Your spending in “Private TRAVEL label” totalled ₹23.00."
    )
    assert len(result.paragraphs[0].entries) == 2  # denominator needs both purchases


@pytest.mark.parametrize("bad", [
    ["{f1} represented more than half of recorded personal spending."],
    ["{f1} exceeded {f0}."],
    ["{f0} exceeded {f4}."],
    ["Both {f0} and {f2} represented all of recorded personal spending."],  # overlap
    ["{f0} ({f1.amount}) exceeded {f1}."],
    ["{f0} (₹900) exceeded {f1}."],
    ["{f0} represented more than half of recorded personal spending. Your bills are overdue."],
    ["{f0} represented more than half of recorded personal spending.", "{f0} exceeded {f999}."],
    ["{f0} totalled {f0.amount}."],  # only a number, no interpretation
    ["{f0} exceeded {f1}. By comparison, {f1} was less than {f0}."],  # duplicate
    [], ["x" * 701], PlannerTimeout(), TimeoutError(),
])
async def test_false_claim_malformed_draft_or_failure_falls_back_as_a_whole(bad):
    report = await fixture_window()
    expected = await build_story(report, None)
    result = await build_story(report, Writer(bad))
    assert result == expected and result.mode == "calculated"
    assert "₹63.00" in result.paragraphs[0].text and "₹41.00" in result.paragraphs[1].text
    assert all(len(p.entries) > 0 for p in result.paragraphs)


async def test_empty_window_does_not_call_provider_or_invent_spending():
    report = await read_window(FakeReads([sample()]), date(2025, 11, 2), date(2025, 11, 3))
    writer = Writer([])
    result = await build_story(report, writer)
    assert not writer.calls and result.mode == "calculated"
    assert result.paragraphs[0].text == "No purchases were recorded in this period."
    assert result.paragraphs[0].entries == []


async def test_activity_without_purchases_separates_income_refunds_and_card_repayments():
    data = sample()
    data.update(categories=[], spend_paise=0, purchase_count=0)
    report = await read_window(FakeReads([data]), date(2025, 11, 1), date(2025, 11, 30))
    writer = Writer([])
    result = await build_story(report, writer)
    assert not writer.calls
    assert [p.text for p in result.paragraphs] == [
        "No purchases were recorded in this period.",
        "Recorded income totalled ₹150.00.",
        "Recorded refunds totalled ₹5.00.",
        "Card repayments totalled ₹41.00. They are separate from purchase spending.",
    ]
    assert all(len(p.entries) == 1 for p in result.paragraphs[1:])


@pytest.mark.skipif(getenv("ARTHA_STORY_LIVE_SMOKE") != "1", reason="opt-in hosted evaluation")
async def test_live_model_writes_a_verified_story_for_fictional_totals():
    from artha_api.money_gemini import PersonalGeminiPlanner, gemini_api_key

    key = gemini_api_key()
    assert key, "Set the dedicated evaluation key before running the live smoke."
    report = await fixture_window()
    planner = PersonalGeminiPlanner(key)
    result = await build_story(report, planner)
    assert result.mode == "analyst" and planner.calls_used == 1
    ids = {line.entry.id for line in report.entries if line.entry.kind == "expense"}
    assert all(p.entries and set(p.entries) <= ids for p in result.paragraphs)
