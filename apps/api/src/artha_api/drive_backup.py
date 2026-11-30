"""Single-owner pilot: daily, write-only encrypted Drive snapshots. No service role."""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import secrets
from datetime import UTC, datetime
from typing import Annotated, Any
from uuid import UUID

import httpx
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from fastapi import APIRouter, Header, HTTPException
from pydantic import BaseModel

from .auth import AuthDependency
from .production_routes import ClientDependency
from .recovery import RecoveryBundle

router = APIRouter(tags=["private backup"])
PREFIX = "ARTHA_BACKUP_"
AAD = b"artha-drive/v1"
MAX_BYTES = 8 * 1024 * 1024


def config() -> dict[str, str]:
    return {
        k: os.getenv(PREFIX + k, "").strip()
        for k in (
            "OWNER_ID",
            "CAPABILITY",
            "PUBLIC_PEM_B64",
            "GOOGLE_CLIENT_ID",
            "GOOGLE_CLIENT_SECRET",
            "GOOGLE_REFRESH_TOKEN",
        )
    }


def public_key(value: str) -> rsa.RSAPublicKey:
    key = serialization.load_pem_public_key(base64.b64decode(value, validate=True))
    if not isinstance(key, rsa.RSAPublicKey) or key.key_size != 3072:
        raise ValueError("expected 3072-bit RSA public key")
    return key


def ready(c: dict[str, str]) -> bool:
    try:
        UUID(c["OWNER_ID"])
        public_key(c["PUBLIC_PEM_B64"])
    except (ValueError, TypeError):
        return False
    return bool(
        all(c.values())
        and re.fullmatch(r"[a-f0-9]{64}", c["CAPABILITY"])
        and os.environ.get("CRON_SECRET")
    )


def envelope(payload: dict[str, Any], key: rsa.RSAPublicKey) -> bytes:
    bundle = RecoveryBundle.model_validate(payload)
    if bundle.schema_version != 2:
        raise ValueError("incomplete backup")
    raw = json.dumps(bundle.portable_payload(), ensure_ascii=False, separators=(",", ":")).encode()
    if len(raw) > MAX_BYTES:
        raise ValueError("snapshot exceeds portable recovery limit")
    aes, nonce = AESGCM.generate_key(256), secrets.token_bytes(12)
    wrapped = key.encrypt(aes, padding.OAEP(padding.MGF1(hashes.SHA256()), hashes.SHA256(), None))

    def b64(b: bytes) -> str:
        return base64.b64encode(b).decode("ascii")

    return json.dumps(
        {
            "format": "artha-drive",
            "version": 1,
            "key": b64(wrapped),
            "iv": b64(nonce),
            "data": b64(AESGCM(aes).encrypt(nonce, raw, AAD)),
        }
    ).encode()


def scoped(c: dict[str, str], owner: str) -> bool:
    return ready(c) and owner == c["OWNER_ID"]


@router.get("/api/v1/backups/drive")
async def backup_status(auth: AuthDependency, client: ClientDependency) -> dict[str, Any]:
    state = await client.rpc("money_backup_settings", {"p_action": "status"})
    return {**dict(state), "configured": scoped(config(), auth.user_id)}


class BackupChoice(BaseModel):
    enabled: bool


@router.put("/api/v1/backups/drive")
async def set_backup(
    payload: BackupChoice, auth: AuthDependency, client: ClientDependency
) -> dict[str, Any]:
    c = config()
    if payload.enabled and not scoped(c, auth.user_id):
        raise HTTPException(409, "Drive backup is not connected for this account.")
    result = await client.rpc(
        "money_backup_settings",
        {
            "p_action": "enable" if payload.enabled else "disable",
            "p_hash": hashlib.sha256(c["CAPABILITY"].encode()).hexdigest()
            if payload.enabled
            else None,
        },
    )
    return {**dict(result), "configured": scoped(c, auth.user_id)}


async def rpc(http: httpx.AsyncClient, c: dict[str, str], action: str) -> Any:
    url = os.environ["SUPABASE_URL"].rstrip("/")
    if not url.startswith("https://"):
        raise ValueError("expected TLS")
    anon = os.environ["SUPABASE_ANON_KEY"]
    r = await http.post(
        url + "/rest/v1/rpc/money_backup_run",
        headers={"apikey": anon, "Authorization": "Bearer " + anon},
        json={"p_capability": c["CAPABILITY"], "p_action": action},
    )
    r.raise_for_status()
    return r.json()


async def run_backup(http: httpx.AsyncClient, c: dict[str, str]) -> None:
    # Authorization lives in the owner's DB grant, not a front-end toggle.
    snapshot = await rpc(http, c, "export")
    blob = envelope(snapshot, public_key(c["PUBLIC_PEM_B64"]))
    tok = await http.post(
        "https://oauth2.googleapis.com/token",
        data={
            "grant_type": "refresh_token",
            "client_id": c["GOOGLE_CLIENT_ID"],
            "client_secret": c["GOOGLE_CLIENT_SECRET"],
            "refresh_token": c["GOOGLE_REFRESH_TOKEN"],
        },
    )
    tok.raise_for_status()
    headers = {"Authorization": "Bearer " + tok.json()["access_token"]}
    stamp = datetime.now(UTC).date().isoformat()
    # Always create a new file; a retry may leave a second encrypted snapshot but
    # cannot overwrite the last good backup. No shares, deletions or Drive-wide scopes.
    metadata = json.dumps(
        {"name": "Artha-" + stamp + ".artha-drive", "mimeType": "application/octet-stream"}
    ).encode()
    boundary = secrets.token_hex(24)
    delimiter = b"--" + boundary.encode()
    body = (
        delimiter
        + b"\r\nContent-Type: application/json\r\n\r\n"
        + metadata
        + b"\r\n"
        + delimiter
        + b"\r\nContent-Type: application/octet-stream\r\n\r\n"
        + blob
        + b"\r\n"
        + delimiter
        + b"--\r\n"
    )
    uploaded = await http.post(
        "https://www.googleapis.com/upload/drive/v3/files",
        params={"uploadType": "multipart", "fields": "id,size,md5Checksum"},
        headers={**headers, "Content-Type": "multipart/related; boundary=" + boundary},
        content=body,
    )
    uploaded.raise_for_status()
    item = uploaded.json()
    # Drive supplies MD5 as a transport checksum, not the encryption/integrity mechanism.
    if (
        not item.get("id")
        or int(item.get("size", -1)) != len(blob)
        or item.get("md5Checksum") != hashlib.md5(blob, usedforsecurity=False).hexdigest()
    ):
        raise ValueError("upload not verified")
    await rpc(http, c, "saved")


@router.get("/internal/backup/daily", include_in_schema=False)
async def daily(authorization: Annotated[str | None, Header()] = None) -> dict[str, bool]:
    secret = os.getenv("CRON_SECRET", "")
    if not secret or not secrets.compare_digest(authorization or "", "Bearer " + secret):
        raise HTTPException(401, "Unavailable")
    c = config()
    if not ready(c):
        return {"configured": False}
    async with httpx.AsyncClient(timeout=20.0, follow_redirects=False) as http:
        try:
            await run_backup(http, c)
        except Exception:
            try:
                await rpc(http, c, "failed")
            except Exception:
                pass
            # Never log HTTP errors carrying data, database context, or OAuth details.
            raise HTTPException(503, "Backup not verified; previous files are unchanged.") from None
    return {"saved": True}
