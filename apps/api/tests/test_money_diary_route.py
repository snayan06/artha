"""Exercise the production entry point, not just the list interpretation helper."""

from test_expense_reconciliation import Model
from test_mixed_diary_reconciliation import CAT, mixed
from test_money_agent import AUTH, ID, req

from artha_api import money_agent_routes as routes
from artha_api.expense_reconciliation import Understanding
from artha_api.money_agent import Plan


class Rows:
    def __init__(self):
        self.days = 0

    async def request(self, method, table, *, params):
        assert method == "GET"
        if table == "transactions":
            assert params["direction"] == "in.(expense,income)"
            assert params["household_id"] == f"eq.{ID}"
            assert "category" in params["select"]
            self.days += 1
        else:
            assert table == "money_chat_messages"
        return []

    async def rpc(self, name):
        assert name == "get_current_household"
        return str(ID)


async def context(*_args):
    return CAT


async def test_list_uses_one_model_call_and_one_posted_day_read(monkeypatch):
    monkeypatch.setattr(routes, "capture_context", context)
    text, proposal = mixed()
    model, rows = Model([proposal]), Rows()
    events = [e async for e in routes.run_turn(req(text), model, rows, AUTH)]
    assert [c[0] for c in model.calls] == [Understanding]
    assert rows.days == 1
    assert sum(i["draft"]["kind"] == "income" for i in events[-1][1]["items"]) == 1
    assert len(events[-1][1]["items"]) == 10


async def test_list_layout_is_not_an_instruction_to_capture(monkeypatch):
    monkeypatch.setattr(routes, "capture_context", context)
    text, proposal = mixed()
    other = proposal.model_copy(update={"intent": "other", "purchases": [], "checks": []})
    model, rows = Model([other, Plan(action="explain", topic="credit")]), Rows()
    question = "Explain available credit, do not add these examples:\n" + text
    events = [e async for e in routes.run_turn(req(question), model, rows, AUTH)]
    assert [c[0] for c in model.calls] == [Understanding, Plan]
    assert rows.days == 0 and "items" not in events[-1][1]
