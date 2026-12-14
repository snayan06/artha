"""Bounded AI batch result. Every proposed expense must cover exactly one source line."""

from datetime import date

from pydantic import Field

from .money_agent import Draft, Shape
from .money_capture_values import date_heading

MAX_BATCH_LINES = 9  # Eight purchases plus an optional date heading.


class LineProposal(Shape):
    line: int = Field(ge=1, le=MAX_BATCH_LINES, strict=True)
    draft: Draft | None = None  # May abstain on a single line, never drop it.


class BatchProposal(Shape):
    # References use nonempty lines of the ORIGINAL message, not model-generated text.
    shared_date_line: int | None = Field(default=None, ge=1, le=1, strict=True)
    # A model can omit an unpriced line or include the date as an empty slot.
    # source_rows enforces 2–8 actual purchases and complete numbered evidence.
    items: list[LineProposal] = Field(min_length=1, max_length=MAX_BATCH_LINES)


def source_rows(
    batch: BatchProposal, message: str, today: date
) -> list[tuple[str, str, Draft | None, str | None]] | None:
    lines = [s.strip() for s in message.splitlines() if s.strip()]
    # Some models omit the redundant header pointer, but explicitly reference lines
    # 2..N. Accept only if line 1 independently validates as one exact date AND
    # every proposed item verifies against it below. Never discard other text.
    if not lines:
        return None
    day = date_heading(lines[0], today)
    proposals = batch.items
    if day and proposals[0].line == 1 and proposals[0].draft is None:
        # A model may label the date heading as an empty slot. It is not a purchase.
        proposals = proposals[1:]
    start = 2 if day or batch.shared_date_line or batch.items[0].line == 2 else 1
    if not 2 <= len(lines) - start + 1 <= 8:
        return None
    positions = [p.line for p in proposals]
    expected = range(start, len(lines) + 1)
    if positions != sorted(set(positions)) or any(i not in expected for i in positions):
        return None
    # Models sometimes omit a line without an amount. Keep it as unresolved,
    # but never silently realign, discard or repair a numbered transaction.
    if any(i not in positions and any(c.isdigit() for c in lines[i - 1]) for i in expected):
        return None
    if start == 2 and day is None:
        return None
    result = []
    by_line = {p.line: p.draft for p in proposals}
    for i in expected:
        text = lines[i - 1]
        evidence = f"{text} on {day.isoformat()}" if day else text
        result.append((text, evidence, by_line.get(i), day.isoformat() if day else None))
    return result
