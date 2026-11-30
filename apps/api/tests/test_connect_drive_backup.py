"""Offline setup checks. Never opens Google, reads operator secrets or uses an actual account."""

import base64
import importlib.util
import json
from http.client import HTTPConnection
from pathlib import Path
from threading import Thread
from unittest.mock import Mock
from urllib.parse import parse_qs, urlsplit

import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.rsa import RSAPrivateKey

from artha_api.drive_backup import config, public_key

SCRIPT = Path(__file__).resolve().parents[3] / "scripts" / "connect_drive_backup.py"
SPEC = importlib.util.spec_from_file_location("artha_local_backup_setup", SCRIPT)
assert SPEC and SPEC.loader
setup = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(setup)
UID = "f0400000-0000-4000-8000-000000000001"


def args(tmp_path):
    src = tmp_path / "desktop.json"
    src.write_text(
        json.dumps(
            {
                "installed": {
                    "client_id": "123.apps.googleusercontent.com",
                    "client_secret": "GOCSPX-SYNTHETIC",
                }
            }
        )
    )
    return ["init", "--owner", UID, "--client-json", str(src), "--out-dir", str(tmp_path / "keys")]


def test_setup_creates_compatible_private_key_and_env_without_printing(
    tmp_path, monkeypatch, capsys
):
    cli = args(tmp_path)
    google = Mock(return_value="1//SYNTHETIC-REFRESH")
    monkeypatch.setattr(setup, "authorize", google)
    assert setup.main(cli) == 0
    base = tmp_path / "keys"
    private, env = base / setup.KEY_FILE, base / setup.ENV_FILE
    assert all(p.stat().st_mode & 0o777 == 0o600 for p in (private, env))
    assert base.stat().st_mode & 0o777 == 0o700
    values = dict(line.split("=", 1) for line in env.read_text().splitlines())
    assert set(values) == {"ARTHA_BACKUP_" + k for k in config()}
    assert values["ARTHA_BACKUP_OWNER_ID"] == UID and "PRIVATE KEY" not in env.read_text()
    cap = bytes.fromhex(values["ARTHA_BACKUP_CAPABILITY"])
    assert len(cap) == 32
    pem = private.read_bytes()
    assert pem.startswith(b"-----BEGIN PRIVATE KEY-----")
    key = serialization.load_pem_private_key(pem, password=None)
    assert isinstance(key, RSAPrivateKey) and key.key_size == 3072
    assert key.public_key() == public_key(values["ARTHA_BACKUP_PUBLIC_PEM_B64"])
    before = (pem, env.read_bytes())
    assert setup.main(cli) == 1
    assert before == (private.read_bytes(), env.read_bytes()) and google.call_count == 1
    capture = capsys.readouterr()
    assert all(v not in capture.out + capture.err for v in values.values())


def test_forbid_repositories_and_never_follow_output_symlink(tmp_path, monkeypatch):
    fake_repo = tmp_path / "repository"
    fake_repo.mkdir()
    (fake_repo / ".git").mkdir()
    alias = tmp_path / "link"
    alias.symlink_to(fake_repo, target_is_directory=True)
    google = Mock()
    monkeypatch.setattr(setup, "authorize", google)
    cli = args(tmp_path)
    for path in (setup.REPO / "do-not-write", fake_repo / "unused", alias / "unused"):
        assert setup.main([*cli[:-1], str(path)]) == 1
        assert not path.exists()
    google.assert_not_called()


def test_secrets_suppressed_on_failure_and_no_clobber(tmp_path, monkeypatch, capsys):
    cli = args(tmp_path)
    monkeypatch.setattr(setup, "authorize", Mock(side_effect=RuntimeError("SENSITIVE-MARKER")))
    assert setup.main(cli) == 1
    capture = capsys.readouterr()
    assert "SENSITIVE-MARKER" not in capture.out + capture.err
    assert not (tmp_path / "keys").exists()
    file = tmp_path / "existing"
    file.write_bytes(b"previous")
    with pytest.raises(FileExistsError):
        setup.write_new(file, b"replacement")
    assert file.read_bytes() == b"previous"


def test_pkce_scope_state_denial_and_strict_exchange(monkeypatch):
    import hashlib

    redirect = "http://127.0.0.1:1234/"
    url = setup.auth_url("synthetic-id", redirect, "synthetic-verifier", "synthetic-state")
    qs = parse_qs(urlsplit(url).query)
    assert qs["code_challenge"] == [
        base64.urlsafe_b64encode(hashlib.sha256(b"synthetic-verifier").digest())
        .decode()
        .rstrip("=")
    ]
    assert qs["scope"] == [setup.SCOPE] and qs["code_challenge_method"] == ["S256"]
    assert qs["access_type"] == ["offline"] and qs["redirect_uri"] == [redirect]
    assert "synthetic-verifier" not in url
    assert setup.callback("/?code=fake&state=no", "expected") is None
    assert setup.callback("/?state=expected&state=expected&code=fake", "expected") is None
    assert setup.callback("/?state=expected&error=access_denied", "expected") == {"denied": True}
    assert setup.callback("/?state=expected&code=fake", "expected") == {"code": "fake"}
    reply = Mock(status_code=200)
    post = Mock(return_value=reply)
    monkeypatch.setattr(setup.httpx, "post", post)
    reply.json.return_value = {"scope": "unexpected", "refresh_token": "SECRET-MARKER"}
    with pytest.raises(setup.SetupError) as error:
        setup.exchange("CID", "SECRET", "CODE", redirect, "VERIFIER")
    assert "SECRET-MARKER" not in str(error.value)
    assert post.call_args.args == (setup.TOKEN,)
    assert post.call_args.kwargs["data"]["code_verifier"] == "VERIFIER"
    assert not post.call_args.kwargs["follow_redirects"]
    reply.status_code = 403
    with pytest.raises(setup.SetupError, match="did not issue"):
        setup.exchange("CID", "CSECRET", "CODE", redirect, "VERIFIER")


def test_local_browser_callback_ignores_wrong_state_then_completes_without_external_network(
    monkeypatch, capsys
):
    responses = []
    browser_threads = []

    def fake_open(url, *, new):
        q = parse_qs(urlsplit(url).query)
        uri = urlsplit(q["redirect_uri"][0])
        assert new == 2 and uri.hostname == "127.0.0.1" and uri.port

        def local_browser():
            for state in ("wrong", q["state"][0]):
                conn = HTTPConnection("127.0.0.1", uri.port, timeout=4)
                try:
                    conn.request("GET", "/?code=DISPOSABLE-CODE&state=" + state)
                    resp = conn.getresponse()
                    responses.append(resp.status)
                    assert b"DISPOSABLE" not in resp.read()
                finally:
                    conn.close()

        thread = Thread(target=local_browser)
        thread.start()
        browser_threads.append(thread)
        return True

    monkeypatch.setattr(setup.webbrowser, "open", fake_open)
    redeem = Mock(return_value="temporary-test-token")
    monkeypatch.setattr(setup, "exchange", redeem)
    assert setup.authorize("test-id", "test-secret") == "temporary-test-token"
    browser_threads[0].join(timeout=4)
    assert responses == [400, 200] and redeem.call_args.args[2] == "DISPOSABLE-CODE"
    capture = capsys.readouterr()
    assert "DISPOSABLE" not in capture.out + capture.err
