"""Screenshot route acceptance, using generated blank pixels and mock transport only."""

import base64
import json
from io import BytesIO

import httpx
import pytest
from fastapi import FastAPI
from PIL import Image

from artha_api import money_agent_routes as routes
from artha_api.auth import AuthContext, get_auth_context
from artha_api.money_gemini import GEMINI_MODEL, INTERACTIONS_URL, GeminiPlanner
from artha_api.money_image import MAX_BODY, PREVIEW_EDGE
from artha_api.production_routes import production_client

OWNER = "00000000-0000-4000-8000-000000000181"
OTHER = "00000000-0000-4000-8000-000000000182"
URL = "/api/v1/money-chat/agent/image-preview"
STATUS = "/api/v1/money-chat/agent/status"
MARKER = "FICTIONAL_SECRET_EXIF_OTP_123456"


def asset(size=(400, 1602), fmt="JPEG"):
    with Image.new("RGB", size, (220, 180, 90)) as im, BytesIO() as buf:
        exif = im.getexif()
        exif[270] = MARKER
        im.save(buf, format=fmt, exif=exif)
        return buf.getvalue()


def payload(raw=None):
    return {
        "consent": True,
        "mime_type": "image/jpeg",
        "image_base64": base64.b64encode(asset() if raw is None else raw).decode(),
    }


@pytest.fixture
def ready(monkeypatch):
    for name, value in {
        "ARTHA_GEMINI_API_KEY": "synthetic-only",
        "ARTHA_MONEY_CHAT_GEMINI_TIER": "paid_reviewed",
        "ARTHA_MONEY_CHAT_PRIVATE_PROVIDER": "gemini",
        "ARTHA_MONEY_CHAT_PRIVATE_OWNERS": OWNER,
        "ARTHA_AI_DATA_POLICY": "private_approved",
    }.items():
        monkeypatch.setenv(name, value)
    app = FastAPI()
    app.state.is_production = True
    app.include_router(routes.router)
    app.dependency_overrides[get_auth_context] = lambda: AuthContext(user_id=OWNER)

    def never(*args):
        pytest.fail("Unexpected provider or database access")

    app.dependency_overrides[production_client] = never
    monkeypatch.setattr(routes, "GeminiPlanner", never)
    return app


def client(app):
    return httpx.AsyncClient(transport=httpx.ASGITransport(app=app), base_url="http://test")


@pytest.mark.parametrize("provider", ["gemini", "cloudflare"])
async def test_image_and_caption_delivered_together_as_user_input(ready, monkeypatch, provider):
    from artha_api import money_cloudflare as cf

    caption = "₹217 office commute from Practice card on 6th dec 2025"
    seen = []

    def transport(request):
        wire = json.loads(request.content)
        if provider == "gemini":
            parts = wire["input"]
            assert caption not in wire["system_instruction"] and wire["store"] is False
        else:
            assert wire["messages"][1]["role"] == "user"
            parts = wire["messages"][1]["content"]
            assert caption not in wire["messages"][0]["content"]
        assert json.loads(parts[0]["text"]) == {"user_caption": caption}
        assert parts[1]["type"] in {"image", "image_url"}
        facts = {
            "subject": "expense",
            "currency": "INR",
            "amount_paise": 21700,
            "category": "transport",
            "payment_date": "2025-12-06",
            "caption_relation": "consistent",
            "amount_quote": "₹217",
            "date_quote": "on 6th dec 2025",
        }
        output = json.dumps(facts)
        seen.append(True)
        if provider == "cloudflare":
            return httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "finish_reason": "stop",
                            "message": {"role": "assistant", "content": output},
                        }
                    ]
                },
            )
        return httpx.Response(
            200,
            json={
                "status": "completed",
                "steps": [{"type": "model_output", "content": [{"type": "text", "text": output}]}],
            },
        )

    if provider == "cloudflare":
        monkeypatch.setenv("ARTHA_MONEY_CHAT_PRIVATE_PROVIDER", "cloudflare")
        monkeypatch.setenv("ARTHA_CLOUDFLARE_TIER", "free_verified")
        monkeypatch.setenv("ARTHA_CLOUDFLARE_ACCOUNT_ID", "b" * 32)
        monkeypatch.setenv("ARTHA_CLOUDFLARE_API_TOKEN", "synthetic-only")
        cf_planner = cf.WorkersPlanner
        monkeypatch.setattr(
            cf,
            "WorkersPlanner",
            lambda *a: cf_planner(*a, transport=httpx.MockTransport(transport)),
        )
    else:
        monkeypatch.setattr(
            routes,
            "GeminiPlanner",
            lambda key: GeminiPlanner(key, transport=httpx.MockTransport(transport)),
        )
    async with client(ready) as c:
        label = (await c.get(STATUS)).json()["provider"]
        r = await c.post(
            URL, json={**payload(), "caption": caption}, headers={"X-Artha-Provider": label}
        )
    assert seen == [True] and r.status_code == 200
    assert r.json() == {
        "kind": "transaction",
        "suggestion": "Paid ₹217 for transport",
        "occurred_on": "2025-12-06",
        "caption_context": "office commute from Practice card",
    }


@pytest.mark.parametrize(
    ("caption", "relation", "amount", "day"),
    [
        ("Paid ₹87", "conflict", "₹87", ""),
        ("Paid ₹87", "consistent", "₹87", ""),  # model incorrectly agreed
        ("Paid 87", "consistent", "", ""),  # model dropped conflicting literal
        ("Paid ₹217 on 15 March 2025", "consistent", "₹217", "on 15 March 2025"),
        ("from Cash", "consistent", "made up", ""),
    ],
)
async def test_conflict_or_unverifiable_quotes_never_become_a_purchase(
    ready, monkeypatch, caption, relation, amount, day
):
    class Planner:
        async def choose_jpeg(self, model, instruction, jpeg, actual_caption):
            assert actual_caption == caption
            return model.model_validate(
                {
                    "subject": "expense",
                    "currency": "INR",
                    "amount_paise": 21700,
                    "category": "transport",
                    "payment_date": "2025-03-14",
                    "caption_relation": relation,
                    "amount_quote": amount,
                    "date_quote": day,
                }
            )

    monkeypatch.setattr(routes, "GeminiPlanner", lambda *_: Planner())
    async with client(ready) as c:
        result = (await c.post(URL, json={**payload(), "caption": caption})).json()
    assert result["kind"] == "clarify" and "don’t clearly match" in result["suggestion"]
    assert "caption_context" not in result and "occurred_on" not in result


@pytest.mark.parametrize(
    ("subject", "visible_date", "expected"),
    [
        ("expense", "2024-02-29", "2024-02-29"),
        ("income", "2025-08-17", "2025-08-17"),
        ("transfer", "2025-12-01", "2025-12-01"),
        ("expense", None, None),
        ("expense", "2025-02-29", None),
        ("balance", "2025-12-01", None),
        ("unclear", "2025-12-01", None),
    ],
)
async def test_preview_exposes_only_calendar_valid_completed_payment_dates(
    ready, monkeypatch, subject, visible_date, expected
):
    class Planner:
        async def choose_jpeg(self, model, instruction, jpeg):
            assert "ambiguous numeric date" in instruction and "due date" in instruction
            return model.model_validate(
                {
                    "subject": subject,
                    "currency": "INR",
                    "amount_paise": 8540,
                    "category": "food",
                    "payment_date": visible_date,
                }
            )

    monkeypatch.setattr(routes, "GeminiPlanner", lambda *_args: Planner())
    async with client(ready) as c:
        result = await c.post(URL, json=payload())
    assert result.status_code == 200
    assert result.json().get("occurred_on") == expected
    assert ("occurred_on" in result.json()) is (expected is not None)


@pytest.mark.parametrize(
    ("env", "value"),
    [
        ("ARTHA_GEMINI_API_KEY", ""),
        ("ARTHA_MONEY_CHAT_GEMINI_TIER", "free_verified"),
        ("ARTHA_AI_DATA_POLICY", ""),
        ("ARTHA_MONEY_CHAT_PRIVATE_PROVIDER", "ollama_local"),
        ("ARTHA_MONEY_CHAT_PRIVATE_OWNERS", OTHER),
    ],
)
async def test_all_private_gates_required_before_read(ready, monkeypatch, env, value):
    monkeypatch.setenv(env, value)
    monkeypatch.setattr(routes, "read_image", lambda *args: pytest.fail("read before allowed"))
    async with client(ready) as c:
        assert (await c.get(STATUS)).json()["image_preview"] is False
        assert (await c.post(URL, content=MARKER)).status_code == 403


async def test_no_auth_is_denied_before_read(ready, monkeypatch):
    ready.dependency_overrides.pop(get_auth_context)
    monkeypatch.setattr(routes, "read_image", lambda *args: pytest.fail("unauthenticated read"))
    async with client(ready) as c:
        assert (await c.post(URL, content=MARKER)).status_code == 401


async def test_cloudflare_private_image_requires_new_recipient_and_explicit_read(
    ready, monkeypatch
):
    from artha_api import money_cloudflare as cf
    from artha_api.money_image import ImageFacts

    monkeypatch.setenv("ARTHA_MONEY_CHAT_PRIVATE_PROVIDER", "cloudflare")
    monkeypatch.setenv("ARTHA_CLOUDFLARE_TIER", "free_verified")
    monkeypatch.setenv("ARTHA_CLOUDFLARE_ACCOUNT_ID", "b" * 32)
    monkeypatch.setenv("ARTHA_CLOUDFLARE_API_TOKEN", "synthetic-only")
    sent = []

    async def choose_jpeg(self, model, instruction, jpeg):
        assert MARKER.encode() not in base64.b64decode(jpeg)
        sent.append(model)
        return ImageFacts(
            subject="expense", currency="INR", amount_paise=21700, category="transport"
        )

    monkeypatch.setattr(cf.WorkersPlanner, "choose_jpeg", choose_jpeg)
    async with client(ready) as c:
        status = (await c.get(STATUS)).json()
        assert status["provider"] == cf.PROVIDER and status["image_preview"] is True
        for headers in [{}, {"X-Artha-Provider": "Google Gemini"}]:
            assert (await c.post(URL, headers=headers, content=b"not even read")).status_code == 409
        current = {"X-Artha-Provider": cf.PROVIDER}
        assert (
            await c.post(URL, headers=current, json={**payload(), "consent": False})
        ).status_code == 403
        assert not sent
        r = await c.post(URL, headers=current, json=payload())
        assert r.json() == {"kind": "transaction", "suggestion": "Paid ₹217 for transport"}
        ready.dependency_overrides[get_auth_context] = lambda: AuthContext(user_id=OTHER)
        assert (await c.post(URL, headers=current, json=payload())).status_code == 403
        assert sent == [ImageFacts]


async def test_worker_at_capacity_rejects_without_read(ready, monkeypatch):
    monkeypatch.setattr(routes, "read_image", lambda *args: pytest.fail("read at capacity"))
    async with routes._image_slots, routes._image_slots, client(ready) as c:
        assert (await c.post(URL, content=MARKER)).status_code == 429


@pytest.mark.parametrize(
    ("change", "code"),
    [
        ({"consent": False}, 403),
        ({"consent": 1}, 403),
        ({"consent": "true"}, 403),
        ({"raw": MARKER}, 400),
        ({"mime_type": "image/png"}, 415),
        ({"image_base64": MARKER}, 400),
        ({"image_base64": None}, 400),
        ({"caption": ["not text"]}, 400),
        ({"caption": "x" * 1201}, 400),
        ({"caption": "secret\u0000"}, 400),
    ],
)
async def test_invalid_request_never_echoes_body(ready, change, code):
    async with client(ready) as c:
        data = {**payload(), **change}
        r = await c.post(URL, json=data)
        assert r.status_code == code and MARKER not in r.text
        assert r.headers["cache-control"] == "no-store"
        assert set(r.json()) == {"detail"} and len(r.text) < 150


async def test_checks_real_bytes_before_decoding_and_raster_limits(ready):
    jpeg = asset()
    async with client(ready) as c:
        for raw, code in [
            (asset(fmt="PNG"), 400),
            (jpeg[:-2], 400),
            (jpeg[:210] + jpeg[-2:], 400),
            (jpeg + b"trailing", 400),
            (asset((4100, 2)), 413),
            (asset((2400, 2400)), 413),
        ]:
            assert (await c.post(URL, json=payload(raw))).status_code == code


async def test_chunked_size_declared_size_and_content_encoding(ready):
    async def body():
        yield b"a" * MAX_BODY
        yield b"z"

    async with client(ready) as c:
        header = {"content-type": "application/json"}
        assert (await c.post(URL, content=body(), headers=header)).status_code == 413
        assert (
            await c.post(
                URL, content="bad", headers={**header, "content-length": str(MAX_BODY + 1)}
            )
        ).status_code == 413
        assert (
            await c.post(URL, content="bad", headers={**header, "content-encoding": "gzip"})
        ).status_code == 415
        assert (await c.post(URL, content="bad")).status_code == 415
        assert (
            await c.post(URL, content=b'{"consent":false,"consent":true}', headers=header)
        ).status_code == 400


@pytest.mark.parametrize(
    ("subject", "currency", "amount", "kind", "phrase"),
    [
        ("expense", "INR", 12345, "transaction", "Paid ₹123.45 for groceries"),
        ("income", "INR", 12345, "transaction", "Received ₹123.45"),
        ("transfer", "INR", 12345, "transaction", "Transferred ₹123.45"),
        ("balance", "INR", 0, "balances", "Balance shown: ₹0"),
        ("balance", "INR", -12345678, "balances", "Balance shown: −₹1,23,456.78"),
        ("balance", "other", 300, "balances", "A balance is visible"),
        ("multiple_balances", "INR", None, "balances", "not new transactions"),
        ("multiple_transactions", "INR", 12345, "clarify", "Crop to one"),
        ("unclear", "INR", 12345, "clarify", "couldn’t identify"),
        ("sensitive", "INR", 12345, "clarify", "couldn’t identify"),
        ("expense", "other", 12345, "clarify", "couldn’t identify"),
        ("income", "INR", None, "clarify", "couldn’t identify"),
    ],
)
async def test_one_stateless_sanitized_provider_call(
    ready, monkeypatch, subject, currency, amount, kind, phrase
):
    calls = []

    def provider(req):
        assert req.method == "POST" and str(req.url) == INTERACTIONS_URL
        assert req.headers["api-revision"] == "2026-05-20"
        wire = json.loads(req.content)
        assert set(wire) == {
            "model",
            "input",
            "system_instruction",
            "response_format",
            "generation_config",
            "store",
        }
        assert wire["model"] == GEMINI_MODEL and wire["store"] is False
        parts = wire["input"]
        assert [part["type"] for part in parts] == ["text", "image"]
        assert parts[1]["mime_type"] == "image/jpeg" and set(parts[1]) == {
            "data",
            "mime_type",
            "type",
        }
        clean = base64.b64decode(parts[1]["data"], validate=True)
        assert MARKER.encode() not in clean
        with Image.open(BytesIO(clean)) as img:
            assert not img.getexif() and max(img.size) <= PREVIEW_EDGE
        result = {
            "subject": subject,
            "currency": currency,
            "amount_paise": amount,
            "category": "groceries",
        }
        calls.append(True)
        return httpx.Response(
            200,
            json={
                "status": "completed",
                "steps": [
                    {"type": "user_input", "content": parts},
                    {
                        "type": "model_output",
                        "content": [{"type": "text", "text": json.dumps(result)}],
                    },
                ],
            },
        )

    monkeypatch.setattr(
        routes,
        "GeminiPlanner",
        lambda key: GeminiPlanner(key, transport=httpx.MockTransport(provider)),
    )
    async with client(ready) as c:
        assert (await c.get(STATUS)).json()["image_preview"] is True
        result = await c.post(URL, json=payload())
    assert (
        calls == [True]
        and result.status_code == 200
        and result.headers["cache-control"] == "no-store"
    )
    assert set(result.json()) == {"kind", "suggestion"} and result.json()["kind"] == kind
    suggestion = result.json()["suggestion"]
    assert (
        phrase in suggestion
        and MARKER not in suggestion
        and len(suggestion) <= 220
        and "\n" not in suggestion
    )


@pytest.mark.parametrize(
    ("status", "body", "expected"),
    [
        (307, {}, 503),
        (429, {}, 429),
        (503, {}, 503),
        (
            200,
            {"subject": "expense", "currency": "INR", "amount_paise": "100", "category": "food"},
            503,
        ),
        (
            200,
            {"subject": "expense", "currency": "INR", "amount_paise": 100, "category": MARKER},
            503,
        ),
        (
            200,
            {
                "subject": "expense",
                "currency": "INR",
                "amount_paise": 100,
                "category": "food",
                "note": MARKER,
            },
            503,
        ),
    ],
)
async def test_provider_quota_redirect_and_bad_output_are_not_retried_or_leaked(
    ready, monkeypatch, status, body, expected
):
    seen = []

    def provider(req):
        seen.append(str(req.url))
        return httpx.Response(
            status,
            headers={"location": "https://example.invalid/"},
            json={
                "error": MARKER,
                "status": "completed",
                "steps": [
                    {
                        "type": "model_output",
                        "content": [{"type": "text", "text": json.dumps(body)}],
                    }
                ],
            },
        )

    monkeypatch.setattr(
        routes,
        "GeminiPlanner",
        lambda key: GeminiPlanner(key, transport=httpx.MockTransport(provider)),
    )
    async with client(ready) as c:
        result = await c.post(URL, json=payload())
    assert (
        seen == [INTERACTIONS_URL] and result.status_code == expected and MARKER not in result.text
    )
