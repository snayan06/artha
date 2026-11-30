import base64
import hashlib
import json
from typing import Any

import httpx
import pytest
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import HTTPException
from test_recovery import valid_bundle_payload

from artha_api.drive_backup import AAD, daily, run_backup


@pytest.mark.asyncio
@pytest.mark.parametrize("quota_failure", [True, False])
async def test_daily_encrypts_before_drive_and_verifies_remote_bytes(
    monkeypatch: pytest.MonkeyPatch,
    quota_failure: bool,
) -> None:
    key = rsa.generate_private_key(65537, 3072)
    pem = key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    )
    c = {
        "PUBLIC_PEM_B64": base64.b64encode(pem).decode(),
        "CAPABILITY": "b" * 64,
        "GOOGLE_CLIENT_ID": "fictional",
        "GOOGLE_CLIENT_SECRET": "unused",
        "GOOGLE_REFRESH_TOKEN": "fake",
    }
    monkeypatch.setenv("SUPABASE_URL", "https://db.invalid")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "fake")
    events = []
    snapshot: dict[str, Any] = {**valid_bundle_payload(), "schema_version": 2, "diary": []}

    def mock(req: httpx.Request) -> httpx.Response:
        if req.url.host == "db.invalid":
            args = json.loads(req.content)
            assert set(args) == {"p_action", "p_capability"}
            events.append(args["p_action"])
            return httpx.Response(200, json=snapshot if args["p_action"] == "export" else {})
        if req.url.host == "oauth2.googleapis.com":
            events.append("auth")
            return httpx.Response(200, json={"access_token": "mock"})
        assert req.url.host == "www.googleapis.com"
        events.append("upload")
        content = req.content
        assert b"Fictional household" not in content
        blob = content.split(b"application/octet-stream\r\n\r\n", 1)[1].split(b"\r\n--", 1)[0]
        env = json.loads(blob)
        aes = key.decrypt(
            base64.b64decode(env["key"]),
            padding.OAEP(padding.MGF1(hashes.SHA256()), hashes.SHA256(), None),
        )
        raw = AESGCM(aes).decrypt(base64.b64decode(env["iv"]), base64.b64decode(env["data"]), AAD)
        assert json.loads(raw)["household"]["name"] == snapshot["household"]["name"]
        if quota_failure:
            return httpx.Response(403)
        return httpx.Response(
            200,
            json={
                "id": "fake",
                "size": len(blob),
                "md5Checksum": hashlib.md5(blob, usedforsecurity=False).hexdigest(),
            },
        )

    async with httpx.AsyncClient(transport=httpx.MockTransport(mock)) as client:
        if quota_failure:
            with pytest.raises(httpx.HTTPStatusError):
                await run_backup(client, c)
            assert events == ["export", "auth", "upload"]
        else:
            await run_backup(client, c)
            assert events == ["export", "auth", "upload", "saved"]


@pytest.mark.asyncio
async def test_cron_cannot_run_without_authorization(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CRON_SECRET", "fictional-only")
    with pytest.raises(HTTPException) as raised:
        await daily("Bearer invalid")
    assert raised.value.status_code == 401
    monkeypatch.delenv("ARTHA_BACKUP_OWNER_ID", raising=False)
    assert await daily("Bearer fictional-only") == {"configured": False}
