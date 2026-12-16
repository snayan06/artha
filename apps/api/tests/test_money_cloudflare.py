import json

import httpx
import pytest

from artha_api import money_cloudflare as cf
from artha_api.money_agent import Draft, Plan, PlannerError, PlannerQuotaError
from artha_api.money_agent_routes import _check_recipient
from artha_api.money_image import ImageFacts
from artha_api.money_policy import assistant_default_on, personal_planner, private_mode

ACCOUNT = "a" * 32
OWNER = "00000000-0000-4000-8000-000000000181"


def test_default_is_separate_from_access_and_bound_to_the_approved_recipient(monkeypatch):
    monkeypatch.delenv("ARTHA_MONEY_CHAT_CLOUDFLARE_DEFAULT_ON_OWNERS", raising=False)
    assert not assistant_default_on(OWNER, "cloudflare")
    monkeypatch.setenv("ARTHA_MONEY_CHAT_CLOUDFLARE_DEFAULT_ON_OWNERS", OWNER)
    assert assistant_default_on(OWNER, "cloudflare")
    assert not assistant_default_on("00000000-0000-4000-8000-000000000182", "cloudflare")
    assert not assistant_default_on(OWNER, None)
    assert not assistant_default_on(OWNER, "gemini")


def reply(value, finish="stop"):
    return {
        "choices": [
            {
                "finish_reason": finish,
                "message": {
                    "role": "assistant",
                    "content": json.dumps(value),
                    "reasoning_content": "never used",
                },
            }
        ]
    }


async def test_exact_destination_text_and_inline_jpeg_are_separate_and_validated():
    def respond(req):
        assert (
            str(req.url)
            == f"https://api.cloudflare.com/client/v4/accounts/{ACCOUNT}/ai/v1/chat/completions"
        )
        assert req.headers["authorization"] == "Bearer sample-token"
        assert req.headers["accept"] == "application/json"
        assert req.headers["accept-encoding"] == "identity"
        body = json.loads(req.content)
        assert body["model"] == cf.MODEL and body["stream"] is False and "tools" not in body
        assert body["chat_template_kwargs"] == {"enable_thinking": False}
        payload = body["messages"][1]["content"]
        shape = Plan if isinstance(payload, str) else ImageFacts
        # An image can contain a whole diary (rows and footers). The ordinary
        # routing turn must keep its original small allowance.
        assert body["max_completion_tokens"] == (480 if shape is Plan else 2400)
        assert body["response_format"] == {
            "type": "json_schema",
            "json_schema": {"name": shape.__name__, "schema": shape.model_json_schema()},
        }
        if isinstance(payload, str):
            assert json.loads(payload) == {"message": "sample"}
            return httpx.Response(200, json=reply({"action": "spending"}))
        assert payload[1]["image_url"]["url"] == "data:image/jpeg;base64,ZmFrZQ=="
        return httpx.Response(
            200,
            json=reply(
                {
                    "subject": "expense",
                    "amount_paise": 21700,
                    "category": "transport",
                    "currency": "INR",
                }
            ),
        )

    planner = cf.WorkersPlanner(ACCOUNT, "sample-token", transport=httpx.MockTransport(respond))
    assert (await planner.choose(Plan, "select", {"message": "sample"})).action == "spending"
    assert (await planner.choose_jpeg(ImageFacts, "read", "ZmFrZQ==")).amount_paise == 21700
    assert planner.calls_used == 2


async def test_capture_uses_the_draft_schema_and_rejects_an_invalid_money_type():
    def respond(req):
        fmt = json.loads(req.content)["response_format"]["json_schema"]
        assert fmt == {"name": "Draft", "schema": Draft.model_json_schema()}
        return httpx.Response(200, json=reply({
            "kind": "expense", "description": "Practice ticket", "occurred_on": "2026-12-01",
            "amount_paise": "21700",
        }))

    planner = cf.WorkersPlanner(ACCOUNT, "test", transport=httpx.MockTransport(respond))
    with pytest.raises(PlannerError):
        await planner.choose(Draft, "draft", {"message": "Practice ticket"})


@pytest.mark.parametrize(
    "status,payload",
    [
        (429, {}),
        (503, {}),
        (302, {}),
        (401, {}),
        (200, {"choices": []}),
        (200, reply({"action": "invented"})),
        (200, reply({"action": "spending"}, "length")),
        (
            200,
            {
                "choices": [
                    {
                        "finish_reason": "stop",
                        "message": {
                            "role": "assistant",
                            "content": "{}",
                            "tool_calls": [{"name": "write"}],
                        },
                    }
                ]
            },
        ),
    ],
)
async def test_provider_errors_fail_closed_without_disclosing_or_falling_back(status, payload):
    hosts = []

    def respond(req):
        hosts.append(req.url.host)
        return httpx.Response(status, json=payload, headers={"location": "https://invalid.example"})

    planner = cf.WorkersPlanner(ACCOUNT, "test", transport=httpx.MockTransport(respond))
    for _ in range(3):
        with pytest.raises(PlannerQuotaError if status == 429 else PlannerError) as error:
            await planner.choose(Plan, "select", {"message": "not in errors"})
        assert str(error.value) == ""
    with pytest.raises(PlannerError):
        await planner.choose(Plan, "select", {})
    assert hosts == ["api.cloudflare.com"] * 3


def test_cloudflare_activation_is_explicit_free_only_and_owner_bound(monkeypatch):
    from fastapi import HTTPException

    for k, v in {
        "ARTHA_MONEY_CHAT_PRIVATE_PROVIDER": "cloudflare",
        "ARTHA_MONEY_CHAT_PRIVATE_OWNERS": OWNER,
        "ARTHA_CLOUDFLARE_API_TOKEN": "sample",
        "ARTHA_CLOUDFLARE_ACCOUNT_ID": ACCOUNT,
        "ARTHA_CLOUDFLARE_TIER": "free_verified",
    }.items():
        monkeypatch.setenv(k, v)
    assert isinstance(personal_planner(OWNER), cf.WorkersPlanner)
    assert private_mode("00000000-0000-4000-8000-000000000182") is None
    _check_recipient("cloudflare", cf.PROVIDER)
    for mode, expected in [
        ("cloudflare", None),
        ("cloudflare", "Google Gemini"),
        ("gemini", cf.PROVIDER),
    ]:
        with pytest.raises(HTTPException) as error:
            _check_recipient(mode, expected)
        assert error.value.status_code == 409
    monkeypatch.setenv("ARTHA_CLOUDFLARE_TIER", "unverified")
    assert personal_planner(OWNER) is None
    monkeypatch.setenv("ARTHA_CLOUDFLARE_TIER", "free_verified")
    monkeypatch.setenv("ARTHA_CLOUDFLARE_ACCOUNT_ID", "not/an/account")
    assert personal_planner(OWNER) is None
