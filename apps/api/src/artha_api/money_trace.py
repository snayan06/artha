"""Per-attempt operational timings. No user content, identifiers or provider outputs."""

import asyncio
import json
import logging
from collections.abc import Awaitable
from time import monotonic
from typing import Any, Literal
from uuid import uuid4

from pydantic import BaseModel

from .money_agent import Planner, PlannerQuotaError, PlannerTimeout

type Stage = Literal[
    "model_route",
    "model_extract",
    "image_prepare",
    "image_model",
    "model_check",
    "ledger_context",
    "ledger_day",
    "ledger_report",
    "account_alias",
]
type Outcome = Literal["done", "running", "timeout", "capacity", "failed", "cancelled"]
log = logging.getLogger("uvicorn.error.artha.trace")
log.setLevel(logging.INFO)


class TurnTrace:
    def __init__(self) -> None:
        self.id = str(uuid4())
        self.start = monotonic()
        self.spans: list[dict[str, Any]] = []
        self.outcome: Outcome = "running"
        self.record("request", "running")

    def elapsed(self) -> int:
        return max(0, round((monotonic() - self.start) * 1000))

    def record(self, stage: str, outcome: Outcome, duration: int = 0) -> None:
        log.info(
            "%s",
            json.dumps(
                {
                    "event": "money_request",
                    "trace_id": self.id,
                    "stage": stage,
                    "outcome": outcome,
                    "at_ms": self.elapsed(),
                    "duration_ms": duration,
                }
            ),
        )

    def end(self, outcome: Outcome) -> None:
        if self.outcome == "running":
            self.outcome = outcome
            self.record("request", outcome, self.elapsed())

    def view(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "status": self.outcome,
            "elapsed_ms": self.elapsed(),
            "steps": self.spans,
        }

    async def measure[T](self, stage: Stage, task: Awaitable[T]) -> T:
        start = self.elapsed()
        span = {"stage": stage, "start_ms": start, "duration_ms": 0, "status": "running"}
        if len(self.spans) < 40:
            self.spans.append(span)
        self.record(stage, "running")
        outcome: Outcome = "failed"
        try:
            result = await task
            outcome = "done"
            return result
        except (PlannerTimeout, TimeoutError):
            outcome = "timeout"
            raise
        except PlannerQuotaError:
            outcome = "capacity"
            raise
        except asyncio.CancelledError:
            outcome = "cancelled"
            raise
        finally:
            duration = self.elapsed() - start
            span.update(status=outcome, duration_ms=duration)
            self.record(stage, outcome, duration)


class TracedPlanner:
    def __init__(self, inner: Planner, trace: TurnTrace):
        self.inner, self.trace = inner, trace

    async def choose[T: BaseModel](
        self, model: type[T], instruction: str, data: dict[str, Any]
    ) -> T:
        stage: Stage = (
            "model_route"
            if model.__name__ == "Plan"
            else "model_extract"
            if model.__name__ in {"Understanding", "BatchProposal", "Draft"}
            else "model_check"
        )
        return await self.trace.measure(stage, self.inner.choose(model, instruction, data))
