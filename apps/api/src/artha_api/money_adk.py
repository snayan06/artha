"""Request-local ADK runtime; Artha keeps durable history and validates ledger tools."""
from collections.abc import AsyncGenerator, AsyncIterator, Callable
from contextlib import aclosing
from typing import Any
from uuid import uuid4

from google.adk.agents import BaseAgent
from google.adk.agents.invocation_context import InvocationContext
from google.adk.events import Event
from google.adk.runners import InMemoryRunner
from google.genai import types
from pydantic import PrivateAttr

type Turn = AsyncIterator[tuple[str, dict[str, Any]]]


async def orchestrate(read_and_prepare: Callable[[], Turn]) -> Turn:
    """Run the scoped Gemini planner and its read/draft tools; no payloads in ADK events."""
    class MoneyAgent(BaseAgent):
        _current: tuple[str, dict[str, Any]] | None = PrivateAttr(default=None)

        async def _run_async_impl(self, ctx: InvocationContext) -> AsyncGenerator[Event]:
            stream = read_and_prepare()
            try:
                async for kind, value in stream:
                    self._current = (kind, value)
                    yield Event(author=self.name, invocation_id=ctx.invocation_id)
            finally:
                if hasattr(stream, "aclose"):
                    await stream.aclose()

    agent = MoneyAgent(name="artha_money")
    runner = InMemoryRunner(agent=agent, app_name="artha")
    try:
        user = uuid4().hex
        session = await runner.session_service.create_session(app_name="artha", user_id=user)
        events = runner.run_async(user_id=user, session_id=session.id,
                                  new_message=types.Content(
                                      role="user", parts=[types.Part(text="Process accepted turn")]
                                  ))
        async with aclosing(events):
            async for event in events:
                if event.author == agent.name and agent._current is not None:
                    result, agent._current = agent._current, None
                    yield result
    finally:
        await runner.close()
