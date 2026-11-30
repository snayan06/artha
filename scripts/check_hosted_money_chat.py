"""Two-owner, fictional Money Chat release acceptance (stdlib; no AI or admin key).

Use pre-confirmed synthetic accounts artha-qa-<run>-{a,b}@example.invalid.
Supply ARTHA_QA_EMAIL_A/B, ARTHA_QA_PASSWORD_A/B and ARTHA_SUPABASE_ANON_KEY
in the environment, or via --config pointing at owner-only JSON outside Git.
Run with --run. A successful run leaves one clearly labeled fictional purchase
in A's test ledger; it never deletes anything. Does not test email delivery,
browser persistence, Drive, encrypted export/restore or any AI provider.
"""

import argparse
import base64
import json
import os
import re
import stat
import sys
import uuid
from datetime import datetime, timedelta, timezone
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

WEB = "https://artha-web-one.vercel.app"
API = "https://artha-api-mu.vercel.app"
AUTH = "https://vggvufukkkirlwxqkjhz.supabase.co"
PREFIX = "/api/v1"
DIARY = PREFIX + "/money-chat/messages"
OVERVIEW = PREFIX + "/money-chat/overview"
IST = timezone(timedelta(hours=5, minutes=30))
FIELDS = ("ARTHA_QA_EMAIL_A", "ARTHA_QA_PASSWORD_A", "ARTHA_QA_EMAIL_B",
          "ARTHA_QA_PASSWORD_B", "ARTHA_SUPABASE_ANON_KEY")


class Failure(Exception):
    """Only emit controlled, credential-free diagnostics."""


def ensure(ok, message):
    if not ok:
        raise Failure(message)


def config(path=None):
    if path is None:
        values = {k: os.environ.get(k) for k in FIELDS}
    else:
        p = Path(path)
        repo = Path(__file__).resolve().parents[1]
        ensure(p.is_absolute() and not p.is_symlink() and not p.resolve().is_relative_to(repo),
               "Config must be an absolute, private path outside the repository.")
        with p.open(encoding="utf-8") as f:
            info = os.fstat(f.fileno())
            ensure(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid()
                   and info.st_mode & 0o077 == 0 and info.st_size < 16384,
                   "Config must be a small regular file owned by you, mode 0600.")
            values = json.load(f)
        ensure(isinstance(values, dict) and set(values) == set(FIELDS),
               "Config must contain exactly the five documented keys.")
    ensure(all(isinstance(values[k], str) and values[k] for k in FIELDS),
           "Missing synthetic credentials or publishable key.")
    pair = re.fullmatch(r"artha-qa-([a-z0-9]{6,32})-a@example\.invalid", values[FIELDS[0]])
    ensure(pair and values[FIELDS[2]] == f"artha-qa-{pair[1]}-b@example.invalid",
           "Refusing credentials outside the matched synthetic A/B pair.")
    key = values[FIELDS[-1]]
    if not key.startswith("sb_publishable_"):
        try:
            _, payload, _ = key.split(".")
            claims = json.loads(base64.urlsafe_b64decode(payload + "=" * (-len(payload) % 4)))
        except (TypeError, ValueError):
            claims = {}
        ensure(isinstance(claims, dict) and claims.get("role") == "anon"
               and claims.get("ref") == "vggvufukkkirlwxqkjhz",
               "A production publishable or legacy anon key is required; no privileged keys.")
    return values, pair[1]


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None  # Never forward a credential to a redirect, even a same-site one.


HTTP = build_opener(NoRedirect())


def request(method, origin, path, *, token=None, key=None, data=None, expected=(200,), html=False):
    ensure(origin in {WEB, API, AUTH} and path.startswith("/") and not path.startswith("//"),
           "Refused unexpected request destination.")
    ensure(not key or origin == AUTH, "Publishable key sent to unexpected origin.")
    ensure(not token or origin == API, "User token sent to unexpected origin.")
    ensure(origin != AUTH or path == "/auth/v1/token?grant_type=password",
           "Only the normal password sign-in flow is allowed.")
    headers = {"Accept": "text/html" if html else "application/json", "Origin": WEB}
    if token:
        headers["Authorization"] = "Bearer " + token
    if key:
        headers["apikey"] = key
    if data is not None:
        headers["Content-Type"] = "application/json"
    target = Request(origin + path, data=None if data is None else json.dumps(data).encode(),
                     headers=headers, method=method)
    try:
        response = HTTP.open(target, timeout=30)
    except HTTPError as exc:
        response = exc
    except (TimeoutError, URLError):
        raise Failure(f"Connection failed at {method} {path.split('?')[0]}.") from None
    with response:
        status = response.status
        ensure(status in expected, f"{method} {path.split('?')[0]} returned HTTP {status}.")
        if html:
            ensure(response.headers.get_content_type() == "text/html", "Not a web page.")
            return status, None
        body = response.read(2_000_001)
        ensure(len(body) <= 2_000_000, "Unexpectedly large response.")
        return status, json.loads(body) if body else None


def sign_in(values, side):
    email = values[f"ARTHA_QA_EMAIL_{side}"]
    _, result = request("POST", AUTH, "/auth/v1/token?grant_type=password",
                        key=values["ARTHA_SUPABASE_ANON_KEY"],
                        data={"email": email, "password": values[f"ARTHA_QA_PASSWORD_{side}"]})
    user = result["user"]
    ensure(user["email"] == email and user.get("role") == "authenticated",
           "Sign-in did not return the expected synthetic owner.")
    return result["access_token"], str(uuid.UUID(user["id"]))


def setup(token, pair, side):
    label = f"Artha QA {pair} {side}"
    st, profile = request("GET", API, PREFIX + "/profile", token=token, expected=(200, 409))
    if st == 409:
        ensure(profile.get("detail") == "complete household onboarding first",
               "Unexpected onboarding conflict; no changes made.")
        request("POST", API, PREFIX + "/onboarding/setup", token=token, expected=(201,),
                data={"display_name": label, "household_name": label, "members": [],
                      "accounts": [{"kind": "bank", "name": "QA sandbox bank",
                                    "opening_balance_paise": 1000000}]})
        _, profile = request("GET", API, PREFIX + "/profile", token=token)
    ensure(profile["display_name"] == label and profile["household_name"] == label
           and not profile["members"] and not profile["is_demo"],
           "Refusing a household that lacks the dedicated QA label or has other members.")
    _, accounts = request("GET", API, PREFIX + "/accounts", token=token)
    ensure(len(accounts) == 1 and accounts[0]["name"] == "QA sandbox bank",
           "Refusing a non-fixture account configuration.")
    return str(uuid.UUID(accounts[0]["id"]))


def run(values, pair):
    request("GET", WEB, "/money", html=True)
    # An old SPA can return HTML for an unknown path. Require the actual
    # authenticated release routes before provisioning either QA household.
    request("GET", API, DIARY, expected=(401,))
    request("POST", API, OVERVIEW, data={}, expected=(401,))
    a, owner_a = sign_in(values, "A")
    b, owner_b = sign_in(values, "B")
    ensure(owner_a != owner_b, "Use distinct synthetic identities.")
    bank = setup(a, pair, "A")
    ensure(bank != setup(b, pair, "B"), "Duplicate test account identifiers.")
    print("PASS: both synthetic logins and dedicated ledgers")
    message_id = str(uuid.uuid4())
    label = "QA fictional stationery " + message_id[:18]
    now = datetime.now(IST)
    amount = 12345
    overview = {"month": now.strftime("%Y-%m"), "search": label}
    _, before = request("POST", API, OVERVIEW, token=a, data=overview)
    ensure(before["source_count"] == 0 and before["spend_paise"] == 0, "Fixture already exists.")
    send = {"id": message_id, "text": label}
    _, note = request("POST", API, DIARY, token=a, data=send)
    _, resent = request("POST", API, DIARY, token=a, data=send)
    ensure(note["id"] == resent["id"] == message_id and note["status"] == "pending"
           and note["text"] == label and not note["receipt_id"], "Note creation/retry mismatch.")
    a, reopened_owner = sign_in(values, "A")
    ensure(owner_a == reopened_owner, "Reopened a different owner.")
    item = DIARY + "/" + message_id
    _, reopened = request("GET", API, item, token=a)
    ensure(reopened == note, "Fresh login did not reopen the same pending note.")
    search = {"view": "recent", "q": label}
    _, results = request("POST", API, DIARY + "/search", token=a, data=search)
    ensure([r["id"] for r in results["items"]] == [message_id], "Diary search mismatch.")
    _, b_results = request("POST", API, DIARY + "/search", token=b, data=search)
    _, b_list = request("GET", API, DIARY, token=b)
    ensure(not b_results["items"] and all(r["id"] != message_id for r in b_list["items"]),
           "Synthetic owners' diary results overlap.")
    request("GET", API, item, token=b, expected=(404,))
    print("PASS: note retry, fresh-login persistence, owner isolation")
    draft = {"kind": "expense", "source_account_id": bank, "amount_paise": amount,
             "personal_share_paise": amount, "occurred_at": now.isoformat(),
             "description": label, "category": "Groceries", "splits": []}
    _, modified = request("PATCH", API, item, token=a, data={
        "version": reopened["version"], "status": "pending", "draft": draft})
    _, pending = request("POST", API, OVERVIEW, token=a, data=overview)
    ensure(pending["source_count"] == 0 and modified["status"] == "pending"
           and modified["draft"] == draft and not modified["receipt_id"], "Draft posted early.")
    review = {"version": modified["version"], "draft": draft}
    _, saved = request("POST", API, item + "/confirm", token=a, data=review)
    _, retried = request("POST", API, item + "/confirm", token=a, data=review)
    ensure(saved["status"] == "confirmed" and saved == retried, "Confirmation retry mismatch.")
    receipt_id = str(uuid.UUID(saved["receipt_id"]))
    _, receipt = request("GET", API, PREFIX + "/transactions/" + receipt_id, token=a)
    ensure(receipt["id"] == receipt_id and receipt["amount_paise"] == amount
           and receipt["description"] == label and receipt["source_account_id"] == bank,
           "Receipt did not match the reviewed purchase.")
    request("GET", API, PREFIX + "/transactions/" + receipt_id, token=b, expected=(404,))
    _, after = request("POST", API, OVERVIEW, token=a, data=overview)
    ensure(after["source_count"] == after["expense_count"] == 1 and after["income_paise"] == 0
           and after["spend_paise"] == amount and [r["id"] for r in after["entries"]] == [receipt_id],
           "Scoped dashboard total or source receipt mismatch.")
    _, other = request("POST", API, OVERVIEW, token=b, data=overview)
    ensure(other["source_count"] == other["spend_paise"] == 0 and not other["entries"],
           "Synthetic owners' dashboard results overlap.")
    print("PASS: manual draft, explicit exactly-once purchase, receipt, exact scoped totals")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--config", type=Path)
    parser.add_argument("--run", action="store_true", help="create fictional data on the allowlisted release")
    args = parser.parse_args()
    if not args.run:
        parser.error("--run required; no requests made")
    try:
        run(*config(args.config))
    except Failure as exc:
        print(f"FAIL: {exc}", file=sys.stderr)
        return 1
    except (KeyError, TypeError, ValueError, OSError):
        print("FAIL: unexpected credentials, config or release response shape (details withheld).",
              file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
