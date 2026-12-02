"""Test first and returning email-code sign-in on the disposable CI stack.

Pipe `supabase status -o json` to stdin (never echo the keys). Requires local
email confirmation to be enabled so both the confirmation and magic-link
templates actually go through SMTP. No service-role key or real address is used.
"""
import base64
import hashlib
from html.parser import HTMLParser
from http.client import HTTPConnection, HTTPException
import json
from pathlib import Path
import re
import secrets
import sys
import time
import tomllib
from urllib.parse import quote
from uuid import UUID, uuid4


API_PORT, MAIL_PORT = 54321, 54324
ROOT = Path(__file__).resolve().parents[1]


class CheckFailed(Exception):
    pass


def request(port, path, *, key=None, body=None):
    # Fixed loopback only; no proxy, redirect following, cookies, or remote URL.
    connection = HTTPConnection("127.0.0.1", port, timeout=5)
    try:
        headers = {"apikey": key} if key else {}
        if body is not None:
            headers["Content-Type"] = "application/json"
        connection.request("POST" if body is not None else "GET", path,
                           json.dumps(body) if body is not None else None, headers)
        response = connection.getresponse()
        if response.status != 200:
            # Error bodies and message URLs must not land in CI logs.
            raise CheckFailed(f"Local service returned HTTP {response.status}")
        return json.load(response)
    finally:
        connection.close()


class VisibleCodes(HTMLParser):
    """Read rendered code text, not digits in hrefs, markup, or styles."""
    def __init__(self):
        super().__init__()
        self.codes = []

    def handle_data(self, data):
        if re.fullmatch(r"[0-9]{6,10}", data.strip()):
            self.codes.append(data.strip())


def delivered_code(address, subject, seen):
    end = time.monotonic() + 30
    while time.monotonic() < end:
        inbox = request(MAIL_PORT, "/api/v1/search?query=" + quote("to:" + address, safe=""))
        for item in inbox["messages"]:
            if item["ID"] in seen or item["Subject"] != subject:
                continue
            if not any(recipient["Address"] == address for recipient in item["To"]):
                continue
            message = request(MAIL_PORT, "/api/v1/message/" + quote(item["ID"], safe=""))
            visible = VisibleCodes()
            visible.feed(message["HTML"])
            visible.close()
            if len(visible.codes) != 1:
                raise CheckFailed("The delivered email must display one standalone code")
            seen.add(item["ID"])
            return visible.codes[0]
        time.sleep(0.25)
    raise CheckFailed("The expected email did not arrive in the local inbox")


def check():
    status = json.load(sys.stdin)
    for url, port in [(status["API_URL"], API_PORT), (status["MAILPIT_URL"], MAIL_PORT)]:
        if url.rstrip("/") not in (f"http://127.0.0.1:{port}", f"http://localhost:{port}"):
            raise CheckFailed("Refusing anything except the disposable loopback stack")
    key = status["ANON_KEY"]
    if request(API_PORT, "/auth/v1/settings", key=key)["mailer_autoconfirm"] is not False:
        raise CheckFailed("Enable auth.email.enable_confirmations to exercise both email templates")
    with (ROOT / "supabase/config.toml").open("rb") as source:
        templates = tomllib.load(source)["auth"]["email"]["template"]
    address = f"otp-{uuid4().hex}@example.invalid"
    seen = set()
    owners = []
    for first, template in [(True, "confirmation"), (False, "magic_link")]:
        # Match the browser's PKCE send, then enter the code in a stateless
        # verifier: no link, sender cookies, verifier, or previous session.
        digest = hashlib.sha256(secrets.token_urlsafe(48).encode()).digest()
        challenge = base64.urlsafe_b64encode(digest).rstrip(b"=").decode()
        request(API_PORT, "/auth/v1/otp", key=key, body={
            "email": address, "create_user": first,
            "code_challenge": challenge, "code_challenge_method": "s256",
        })
        code = delivered_code(address, templates[template]["subject"], seen)
        verified = request(API_PORT, "/auth/v1/verify", key=key, body={
            "email": address, "token": code, "type": "email",
        })
        if not verified.get("access_token") or verified["user"]["email"] != address:
            raise CheckFailed("Code verification did not establish the expected user session")
        owners.append(UUID(verified["user"]["id"]))
        if first:
            time.sleep(1.2)  # Disposable config: max_frequency = "1s".
    if owners[0] != owners[1]:
        raise CheckFailed("Returning code signed in a different owner")


if __name__ == "__main__":
    try:
        check()
    except CheckFailed as exc:
        sys.exit(f"FAIL: {exc}")
    except (ValueError, KeyError, TypeError, OSError, HTTPException):
        sys.exit("FAIL: Invalid or unavailable local Auth/Mailpit service or CLI status")
    print("PASS: new signup and returning sign-in used separate locally delivered email codes for the same owner.")
