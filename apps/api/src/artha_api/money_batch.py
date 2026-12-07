"""Bounded AI batch result. Every proposed expense must cover exactly one source line."""

from datetime import date

from pydantic import Field

from .money_agent import Draft, Shape
from .money_capture_values import date_heading


class LineProposal(Shape):
    line: int = Field(ge=1, le=9, strict=True)
    draft: Draft


class BatchProposal(Shape):
    # References use nonempty lines of the ORIGINAL message, not model-generated text.
    shared_date_line: int | None = Field(default=None, ge=1, le=1, strict=True)
    items: list[LineProposal] = Field(min_length=2, max_length=8)


def source_rows(
    batch: BatchProposal, message: str, today: date
) -> list[tuple[str, str, Draft]] | None:
    lines = [s.strip() for s in message.splitlines() if s.strip()]
    # Some models omit the redundant header pointer, but explicitly reference lines
    # 2..N. Accept only if line 1 independently validates as one exact date AND
    # every proposed item verifies against it below. Never discard other text.
    start = 2 if batch.shared_date_line or batch.items[0].line == 2 else 1
    if [p.line for p in batch.items] != list(range(start, len(lines) + 1)):
        return None  # Never invent, omit, duplicate or reorder lines.
    day = date_heading(lines[0], today) if start == 2 else None
    if start == 2 and day is None:
        return None
    result = []
    for p in batch.items:
        if p.draft.kind != "expense":
            return None  # No silently dropped incomes, transfers or mixed operations.
        text = lines[p.line - 1]
        evidence = f"{text} on {day.isoformat()}" if day else text
        result.append((text, evidence, p.draft))
    return result
