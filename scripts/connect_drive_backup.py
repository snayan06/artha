"""Local-only setup for Artha's single-owner Drive backup. Never runs in the app."""

import argparse
import base64
import hashlib
import json
import os
import re
import secrets
import sys
import time
import webbrowser
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlencode, urlsplit
from uuid import UUID

import httpx
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa

REPO = Path(__file__).resolve().parents[1]
SCOPE = "https://www.googleapis.com/auth/drive.file"
AUTH = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN = "https://oauth2.googleapis.com/token"
KEY_FILE = "recovery-private.pem"
ENV_FILE = ".env.vercel-backup"


class SetupError(Exception):
    """Messages must be safe to display without any input values."""


def secret_field(value):
    # Dotenv-safe, single-line tokens; do not quote or interpolate unknown strings.
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9._+:/=-]{1,8192}", value):
        raise SetupError("A Google credential was missing or in an unexpected format.")
    return value


def outside_git(path):
    p = Path(path).expanduser().resolve()
    if p.is_relative_to(REPO) or any((part / ".git").exists() for part in (p, *p.parents)):
        raise SetupError("Choose a location outside this and all other Git repositories.")
    return p


def read_client(path):
    p = outside_git(path)
    if not p.is_file() or p.stat().st_size > 64 * 1024:
        raise SetupError("Choose the downloaded Google Desktop OAuth client JSON file.")
    try:
        src = json.loads(p.read_bytes())["installed"]
        return secret_field(src["client_id"]), secret_field(src["client_secret"])
    except (ValueError, KeyError, TypeError) as e:
        raise SetupError("Choose an OAuth client JSON of type Desktop app, not Web.") from e


def auth_url(client_id, redirect, verifier, state):
    digest = hashlib.sha256(verifier.encode("ascii")).digest()
    return (
        AUTH
        + "?"
        + urlencode(
            {
                "client_id": client_id,
                "redirect_uri": redirect,
                "response_type": "code",
                "scope": SCOPE,
                "state": state,
                "code_challenge_method": "S256",
                "code_challenge": base64.urlsafe_b64encode(digest).rstrip(b"=").decode(),
                "access_type": "offline",
                "prompt": "consent",
            }
        )
    )


def callback(path, state):
    parts = urlsplit(path)
    if parts.path != "/":
        return None
    fields = parse_qs(parts.query, max_num_fields=20)
    provided = fields.get("state", [])
    if len(provided) != 1 or not secrets.compare_digest(state.encode(), provided[0].encode()):
        return None
    if "error" in fields:
        return {"denied": True}
    codes = fields.get("code", [])
    return {"code": codes[0]} if len(codes) == 1 and 0 < len(codes[0]) <= 8192 else None


def authorize(client_id, client_secret):
    result = {}
    verifier, state = secrets.token_urlsafe(64), secrets.token_urlsafe(32)

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args):
            pass  # Default HTTP logging includes the credential-bearing callback URL.

        def do_GET(self):
            try:
                accepted = callback(self.path, state)
            except ValueError:
                accepted = None
            self.send_response(200 if accepted else 400)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.end_headers()
            if accepted:
                result.update(accepted)
            self.wfile.write(b"Return to your Artha setup terminal. You can close this tab.")

    class Loopback(HTTPServer):
        def get_request(self):
            sock, addr = super().get_request()
            sock.settimeout(3)
            return sock, addr

        def handle_error(self, *_args):
            pass  # Never emit a traceback containing request material.

    with Loopback(("127.0.0.1", 0), Handler) as server:
        server.timeout = 1
        redirect = f"http://127.0.0.1:{server.server_port}/"
        if not webbrowser.open(auth_url(client_id, redirect, verifier, state), new=2):
            raise SetupError("No system browser opened. Run setup on a desktop with a browser.")
        deadline = time.monotonic() + 180
        while not result and time.monotonic() < deadline:
            server.handle_request()
    if "code" not in result:
        raise SetupError("Consent was declined or timed out. No settings were created.")
    return exchange(client_id, client_secret, result["code"], redirect, verifier)


def exchange(client_id, client_secret, code, redirect, verifier):
    try:
        reply = httpx.post(
            TOKEN,
            data={
                "client_id": client_id,
                "client_secret": client_secret,
                "code": code,
                "code_verifier": verifier,
                "grant_type": "authorization_code",
                "redirect_uri": redirect,
            },
            follow_redirects=False,
            timeout=25,
        )
        if reply.status_code != 200:
            raise SetupError(
                "Google did not issue credentials. Check the Desktop client and retry."
            )
        body = reply.json()
        if not isinstance(body, dict) or body.get("scope") != SCOPE:
            raise SetupError("Google did not return exactly the requested per-file Drive scope.")
        return secret_field(body.get("refresh_token"))
    except (httpx.HTTPError, ValueError) as e:
        raise SetupError(
            "Google authorization could not be verified. No credentials are shown."
        ) from e


def write_new(path, data):
    with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f:
        f.write(data)
        f.flush()
        os.fsync(f.fileno())


def initialize(owner, client_json, out_dir, include_new_cron_secret=False):
    # Require a brand-new private folder even if an existing one currently looks empty.
    folder = outside_git(out_dir)
    if Path(out_dir).expanduser().is_symlink() or folder.exists():
        raise SetupError("Destination exists. Nothing was overwritten; choose a new directory.")
    try:
        uid = str(UUID(owner))
    except ValueError as e:
        raise SetupError("Use the Supabase Auth user UUID of the single pilot owner.") from e
    client_id, client_secret = read_client(client_json)
    folder.mkdir(mode=0o700, parents=False, exist_ok=False)
    try:
        refresh = authorize(client_id, client_secret)
        key = rsa.generate_private_key(65537, 3072)
        public = key.public_key().public_bytes(
            serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
        )
        values = {
            "ARTHA_BACKUP_OWNER_ID": uid,
            "ARTHA_BACKUP_CAPABILITY": secrets.token_hex(32),
            "ARTHA_BACKUP_PUBLIC_PEM_B64": base64.b64encode(public).decode(),
            "ARTHA_BACKUP_GOOGLE_CLIENT_ID": client_id,
            "ARTHA_BACKUP_GOOGLE_CLIENT_SECRET": client_secret,
            "ARTHA_BACKUP_GOOGLE_REFRESH_TOKEN": secret_field(refresh),
        }
        if include_new_cron_secret:
            values["CRON_SECRET"] = secrets.token_hex(32)
        write_new(
            folder / KEY_FILE,
            key.private_bytes(
                serialization.Encoding.PEM,
                serialization.PrivateFormat.PKCS8,
                serialization.NoEncryption(),
            ),
        )
        write_new(folder / ENV_FILE, "".join(f"{k}={v}\n" for k, v in values.items()).encode())
    finally:
        # Remove only our own directory if still empty. Never unlink any key/partial output.
        if not any(folder.iterdir()):
            folder.rmdir()


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    opts = parser.add_subparsers(dest="command", required=True)
    init = opts.add_parser(
        "init", help="Open Google consent and create new owner-only setup files."
    )
    init.add_argument("--owner", required=True, metavar="UUID", help="Pilot owner's Auth user ID")
    init.add_argument("--client-json", required=True, metavar="PATH", help="Desktop client JSON")
    init.add_argument(
        "--out-dir",
        required=True,
        metavar="NEW_DIRECTORY",
        help="New directory outside Git, inside an existing private parent",
    )
    init.add_argument(
        "--include-new-cron-secret",
        action="store_true",
        help="Only for a server without an existing shared CRON_SECRET",
    )
    args = parser.parse_args(argv)
    try:
        initialize(args.owner, args.client_json, args.out_dir, args.include_new_cron_secret)
    except SetupError as e:
        print(str(e), file=sys.stderr)
        return 1
    except (Exception, KeyboardInterrupt):
        print(
            "Setup did not complete. No secrets were printed. Check the folder before retrying.",
            file=sys.stderr,
        )
        return 1
    print(
        f"Created {KEY_FILE} and {ENV_FILE} in your chosen folder. "
        "Store two safe offline copies of the private key. Never send the key to Vercel or chat. "
        "Nothing has been deployed or enabled."
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
