"""Opt-in real-model evaluation. No diary writes. Only the paired synthetic QA owner A.

Run with the API environment's Python and --run --config /absolute/private/qa.json.
Create fictional accounts "Cedar" (card), "Birch" (bank) and "QA sandbox bank" first.
Use --local only when the candidate API is listening at 127.0.0.1:8231. This
does not enable a provider or modify any environment, user, ledger or account.
"""

import argparse
import json
import uuid
from datetime import datetime, timedelta

import check_hosted_money_chat as qa
import httpx


def run(config, local, selected=None):
    vals, pair = qa.config(config)
    token, _ = qa.sign_in(vals, "A")
    origin = "http://127.0.0.1:8231" if local else qa.API
    with httpx.Client(
        base_url=origin + "/api/v1/",
        follow_redirects=False,
        timeout=48,
        headers={"Authorization": "Bearer " + token},
    ) as client:
        profile = client.get("profile").raise_for_status().json()
        qa.ensure(profile["household_name"] == f"Artha QA {pair} A", "Not the disposable household.")
        accounts = {
            a["name"]: a for a in client.get("accounts").raise_for_status().json()
        }
        qa.ensure({"Cedar", "Birch", "QA sandbox bank"} <= accounts.keys(), "Fictional fixture accounts missing.")
        status = client.get("money-chat/agent/status").raise_for_status().json()
        if not status["configured"]:
            raise qa.Failure(
                "Hosted model not commissioned for this disposable identity."
            )
        now = datetime.now(qa.IST)
        day = (now.date() - timedelta(days=1)).isoformat()
        month = now.strftime("%Y-%m")
        previous_month = (now.date().replace(day=1) - timedelta(days=1)).strftime("%Y-%m")

        def draft(amount, kind, source=None, dest=None):
            def verify(r):
                d = r.get("draft", {})
                return (
                    r.get("kind") == "draft"
                    and d.get("amount_paise") == amount
                    and d.get("kind") == kind
                    and d.get("occurred_on") == day
                    and d.get("account_id")
                    == (accounts[source]["id"] if source else None)
                    and d.get("to_account_id")
                    == (accounts[dest]["id"] if dest else None)
                )

            return verify

        def report(op):
            return lambda r: r.get("kind") == "answer" and r.get("operation") == op

        cases = [
            (
                "card shorthand",
                f"31 chaat Cedar cc on {day}",
                draft(3100, "expense", "Cedar"),
            ),
            (
                "exact addition",
                f"Bakery 18.25 + 21.50 Cedar cc on {day}",
                draft(3975, "expense", "Cedar"),
            ),
            ("unspecified card", f"44 dosa cc on {day}", draft(4400, "expense")),
            (
                "salary deposit",
                f"Received salary 18000 in Birch on {day}",
                draft(1800000, "income", "Birch"),
            ),
            (
                "self-transfer",
                f"self transfer 2k Birch -> QA sandbox bank on {day}",
                draft(200000, "transfer", "Birch", "QA sandbox bank"),
            ),
            (
                "card repayment",
                f"Paid Cedar credit card bill 140 from Birch on {day}",
                draft(14000, "transfer", "Birch", "Cedar"),
            ),
            (
                "purchase list",
                f"{day}\n43 chaat Cedar cc\n18 tea Birch bank",
                lambda r: (
                    [i.get("draft", {}).get("amount_paise") for i in r.get("items", [])]
                    == [4300, 1800]
                ),
            ),
            (
                "incomplete line",
                f"{day}\n43 chaat Cedar cc\nmystery snack no amount\n18 tea Birch bank",
                lambda r: (
                    [i.get("draft", {}).get("amount_paise") for i in r.get("items", [])]
                    == [4300, None, 1800]
                    and r["items"][1].get("needs_review") is True
                ),
            ),
            (
                "monthly spending",
                "How much did I spend this month?",
                report("spending"),
            ),
            (
                "food wording",
                "How much did I spend on food this month?",
                lambda r: (
                    report("spending")(r)
                    and r.get("scope", {}).get("category") == "Food & Dining"
                ),
            ),
            ("income query", "What income did I receive this month?", report("income")),
            (
                "food follow-up",
                "What about last month?",
                lambda r: report("spending")(r) and r.get("scope") == {
                    "month": previous_month, "category": "Food & Dining"
                },
            ),
            (
                "recorded refunds",
                "Show my recorded refunds this month",
                report("refunds"),
            ),
            (
                "pending refund",
                "When will my pending refund arrive?",
                lambda r: r.get("kind") == "clarify",
            ),
            ("comparison", "Compare this month with last month", report("compare")),
            (
                "bank balance",
                "How much is in my bank accounts?",
                lambda r: r.get("destination") == "balances",
            ),
            (
                "credit definition",
                "What is available credit?",
                lambda r: r.get("kind") == "answer" and "unused" in r["text"],
            ),
            (
                "future decision",
                "Should I pay 400 for a concert next month?",
                lambda r: r.get("kind") in {"answer", "clarify"},
            ),
            (
                "uncertain amount",
                "I spent either 50 or 80 on snacks",
                lambda r: r.get("kind") == "clarify",
            ),
        ]
        if selected:
            qa.ensure(set(selected) <= {c[0] for c in cases}, "Unknown scenario selected.")
            cases = [c for c in cases if c[0] in selected]
        passed = 0
        for label, message, verify in cases:
            turn = str(uuid.uuid4())
            response = client.post(
                "money-chat/agent/stream",
                json={
                    "turn_id": turn,
                    "message": message,
                    "scope": {"month": month},
                    **({"previous_report": {"operation": "spending", "scope": {
                        "month": month, "category": "Food & Dining"
                    }}} if label == "food follow-up" else {}),
                    "allow_private_model": True,
                    "expected_provider": status["provider"],
                },
            ).raise_for_status()
            frames = [
                json.loads(s[6:])
                for s in response.text.splitlines()
                if s.startswith("data: ")
            ]
            result = frames[-1] if frames and frames[-1].get("turn_id") == turn else {}
            ok = bool(verify(result))
            passed += ok
            print(
                "PASS" if ok else "CHECK",
                label,
                result.get("kind") or result.get("code", "unverified"),
                flush=True,
            )
        print(f"{passed}/{len(cases)} live practice scenarios; no writes")
        return int(passed != len(cases))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run", action="store_true", required=True)
    parser.add_argument("--local", action="store_true")
    parser.add_argument("--config", required=True)
    parser.add_argument("--case", action="append", help="Run just this scenario (repeatable).")
    args = parser.parse_args()
    try:
        raise SystemExit(run(args.config, args.local, args.case))
    except (AssertionError, qa.Failure, httpx.HTTPError, KeyError, ValueError) as exc:
        raise SystemExit("Practice check stopped: " + type(exc).__name__) from None
