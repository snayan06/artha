"""Opt-in hosted-model release check, through an authenticated in-process candidate API.

Use the API virtualenv, --run, --config /private/paired-qa.json, --provider gemini
or cloudflare, and the provider credentials in the environment. Only the pre-existing
three-account disposable household may be used. No production settings are changed.
--confirm-fixtures creates a fictional salary, purchase and refund in that household
and replays the same input. Stable IDs make repeat runs on the same day idempotent.
"""

import argparse
import json
import os
import time
import uuid
from contextlib import ExitStack
from datetime import datetime
from unittest.mock import patch

import check_hosted_money_chat as qa
from fastapi.testclient import TestClient


def examples():
    rows = [
        ("QA Bread", 12, "Cedar CC / RuPay", "Grocery"),
        ("QA Flour", 8, "Birch / UPI", "Grocery"),
        ("QA Cocoa", 14, "Cedar CC / RuPay", "Grocery"),
        ("QA Ginger", 17, "Cedar CC / RuPay", "Grocery"),
        ("QA Soap", 16, "Cedar CC / RuPay", "Grocery"),
        ("QA Spice", 5, "Cedar CC / RuPay", "Grocery"),
        ("QA Limes", 21, "Birch / UPI", "Grocery"),
        ("QA Cafe 27", 48, "Birch / UPI", "Food"),
        ("QA Diner", 9, "Cedar CC / RuPay", "Food"),
        ("QA Fiction Rail", 155, "Birch / UPI", "Refund"),
    ]
    return "\n".join(
        [
            "Today",
            *(f"• {m} – ₹{n} ({c} | {a})" for m, n, a, c in rows),
            "Cedar CC: ₹73",
            "Birch: ₹77",
            "Total Spending: ₹150",
            "Refund: ₹155",
        ]
    ), rows


def run(path, provider, write):
    values, pair = qa.config(path)
    token, owner = qa.sign_in(values, "A")
    # Verify the known household on the normal hosted API before any inference or write.
    _, profile = qa.request("GET", qa.API, qa.PREFIX + "/profile", token=token)
    label = f"Artha QA {pair} A"
    qa.ensure(
        profile["household_name"] == profile["display_name"] == label
        and not profile["members"]
        and not profile["is_demo"],
        "Not the disposable QA household.",
    )
    _, account_list = qa.request("GET", qa.API, qa.PREFIX + "/accounts", token=token)
    qa.ensure(
        {(a["name"], a["kind"]) for a in account_list}
        == {("Birch", "bank"), ("Cedar", "credit_card"), ("QA sandbox bank", "bank")},
        "Unexpected accounts in disposable QA household.",
    )
    accounts = {a["name"]: a["id"] for a in account_list}
    with ExitStack() as local:
        local.enter_context(
            patch.dict(
                os.environ,
                {
                    "ARTHA_ENV": "production",
                    "SUPABASE_ANON_KEY": values["ARTHA_SUPABASE_ANON_KEY"],
                    "SUPABASE_URL": qa.AUTH,
                    "SUPABASE_JWT_AUDIENCE": "authenticated",
                    "ARTHA_MONEY_CHAT_PRIVATE_PROVIDER": provider,
                    "ARTHA_MONEY_CHAT_PRIVATE_OWNERS": owner,
                },
            )
        )
        from artha_api import money_agent_routes as routes
        from artha_api.app import create_app
        from artha_api.money_cloudflare import MODEL
        from artha_api.money_gemini import GEMINI_MODEL, GeminiPlanner
        from artha_api.money_policy import example_key

        if provider == "gemini" and not routes.private_mode(owner):
            # Verified free example policy supports synthetic input only. This candidate
            # has no socket and the sole verified fixture owner is enforced again here.
            # Never spoof a paid-tier setting or broaden production's account allowlist.
            key = example_key()
            qa.ensure(key, "No free-verified Gemini example key; not testing this provider.")
            local.enter_context(
                patch.object(routes, "private_mode", lambda u: "gemini" if u == owner else None)
            )
            local.enter_context(
                patch.object(
                    routes, "personal_planner", lambda u: GeminiPlanner(key) if u == owner else None
                )
            )
        client = local.enter_context(
            TestClient(create_app(), headers={"Authorization": "Bearer " + token})
        )

        def call(method, endpoint, body=None):
            response = client.request(method, "/api/v1/" + endpoint, json=body)
            qa.ensure(
                response.is_success,
                f"Candidate {method} {endpoint.split('/')[0]}: HTTP {response.status_code}.",
            )
            return response.json()

        status = call("GET", "money-chat/agent/status")
        qa.ensure(status["configured"], "Provider not commissioned for QA.")
        now = datetime.now(qa.IST)
        model = GEMINI_MODEL if provider == "gemini" else MODEL
        print("Hosted model:", model, "· authenticated synthetic account A", flush=True)

        def confirm(merchant, kind, account, amount, category):
            mid = str(
                uuid.uuid5(
                    uuid.NAMESPACE_URL, f"artha:qa-diaries:v1:{owner}:{now.date()}:{merchant}"
                )
            )
            path = "money-chat/messages/" + mid
            note = call("POST", "money-chat/messages", {"id": mid, "text": merchant})
            if note["status"] == "confirmed":
                qa.ensure(bool(note["receipt_id"]), "No receipt for previous fixture.")
                return
            qa.ensure(note["status"] == "pending", "Unexpected fixture state.")
            draft = {
                "kind": kind,
                "source_account_id": account,
                "amount_paise": amount,
                "personal_share_paise": amount,
                "occurred_at": now.isoformat(),
                "category": category,
                "description": merchant,
                "splits": [],
            }
            staged = call(
                "PATCH", path, {"status": "pending", "version": note["version"], "draft": draft}
            )
            saved = call("POST", path + "/confirm", {"version": staged["version"], "draft": draft})
            qa.ensure(
                saved["status"] == "confirmed" and saved.get("receipt_id"), "QA fixture not posted."
            )
            row = call("GET", "transactions/" + saved["receipt_id"])
            qa.ensure(
                row["description"] == merchant
                and row["amount_paise"] == amount
                and row["source_account_id"] == account,
                "Posted fixture did not round trip.",
            )

        message, examples_ = examples()

        def check(tag):
            start = time.monotonic()
            res = client.post(
                "/api/v1/money-chat/agent/stream",
                json={
                    "turn_id": str(uuid.uuid4()),
                    "message": message,
                    "scope": {"month": now.strftime("%Y-%m")},
                    "allow_private_model": True,
                    "expected_provider": status["provider"],
                },
            )
            qa.ensure(res.is_success, "Stream unavailable.")
            frames = [json.loads(s[6:]) for s in res.text.splitlines() if s.startswith("data: ")]
            result = frames[-1]
            trace = result.get("request_trace", {})
            print(
                tag,
                f"{time.monotonic() - start:.1f}s",
                result.get("kind") or result.get("code", "error"),
                [(s["stage"], s["status"], s["duration_ms"]) for s in trace.get("steps", [])],
                flush=True,
            )
            if result.get("kind") != "batch_draft":
                # Only the synthetic diary is in scope. Never log provider output, tokens or UUIDs.
                raise qa.Failure("No reviewable batch: " + result.get("text", "no answer")[:250])
            qa.ensure(
                "9 purchases · ₹150; 1 incoming refund · ₹155" in result["text"]
                and "totals you supplied match" in result["text"],
                "Incorrect grouped totals.",
            )
            items = result["items"]
            expect = {
                ("Refund from " if hint == "Refund" else "") + m: (
                    "income" if hint == "Refund" else "expense",
                    n * 100,
                    accounts["Cedar" if "Cedar" in a else "Birch"],
                    {"Food": "Food & Dining", "Grocery": "Groceries", "Refund": "Other Income"}[
                        hint
                    ],
                )
                for m, n, a, hint in examples_
            }
            found = [i["draft"]["description"] for i in items]
            qa.ensure(len(found) == len(set(found)), "Repeated a fixture.")
            qa.ensure(
                set(expect) - set(found) <= {"QA Bread", "Refund from QA Fiction Rail"},
                "Unexpected missing synthetic entries.",
            )
            for item in items:
                d = item["draft"]
                qa.ensure(
                    (d["kind"], d["amount_paise"], d["account_id"], d["category"])
                    == expect.get(d["description"])
                    and d["occurred_on"] == str(now.date()),
                    "A synthetic row differs: "
                    + repr(
                        (
                            d["description"],
                            d["kind"],
                            d["category"],
                            d["amount_paise"],
                            next(
                                (k for k, v in accounts.items() if v == d["account_id"]),
                                "unresolved",
                            ),
                            d["occurred_on"],
                        )
                    ),
                )
                qa.ensure(item["comparison"] in ("missing", "possible"), "Account not grounded.")
            return {i["draft"]["description"]: i for i in items}

        if write:
            confirm(
                "QA fictional salary for duplicate check",
                "income",
                accounts["Birch"],
                15500,
                "Salary",
            )
        items = check("First review")
        targets = {"Refund from QA Fiction Rail", "QA Bread"}
        if write:
            qa.ensure(len(items) in (8, 9, 10), "Unexpected number of missing fictional entries.")
            for merchant in targets:
                if merchant in items:
                    i = items[merchant]
                    qa.ensure(
                        i["comparison"] == "missing",
                        "Unrelated payment misidentified as a possible duplicate.",
                    )
                    d = i["draft"]
                    confirm(merchant, d["kind"], d["account_id"], d["amount_paise"], d["category"])
            after = check("After confirmation")
            qa.ensure(len(after) == 8 and not (targets & after.keys()), "Saved entries reappeared.")
            print("PASS: salary excluded; posted purchase and refund skipped; eight drafts remain.")
        else:
            print("PASS: grounded drafts; no writes.")


if __name__ == "__main__":
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--run", action="store_true", required=True)
    p.add_argument("--config", required=True)
    p.add_argument("--provider", required=True, choices=("cloudflare", "gemini"))
    p.add_argument("--confirm-fixtures", action="store_true")
    args = p.parse_args()
    try:
        run(args.config, args.provider, args.confirm_fixtures)
    except qa.Failure as exc:
        raise SystemExit(str(exc)) from None
