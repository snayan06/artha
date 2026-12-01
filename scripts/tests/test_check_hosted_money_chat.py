"""Release-probe safeguards exercised without a network, real identity or key."""

import base64
import contextlib
import importlib.util
import io
import json
import os
import sys
import tempfile
import unittest
import uuid
from pathlib import Path
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "check_hosted_money_chat.py"
spec = importlib.util.spec_from_file_location("money_hosted_probe", SCRIPT)
qa = importlib.util.module_from_spec(spec)
spec.loader.exec_module(qa)


def credentials():
    return dict(zip(qa.FIELDS, ("artha-qa-test01-a@example.invalid", "offline-a",
                                "artha-qa-test01-b@example.invalid", "offline-b",
                                "sb_publishable_offline")))


def fake_key(role, ref):
    payload = base64.urlsafe_b64encode(json.dumps({"role": role, "ref": ref}).encode())
    return "header." + payload.decode().rstrip("=") + ".offline"


class HostedMoneyChatTests(unittest.TestCase):
    def setUp(self):
        # Even if a guard regresses, no test may call a hosted endpoint.
        self.network = self.enterContext(patch.object(qa.HTTP, "open",
                                                      side_effect=AssertionError("network")))

    def test_accepts_only_matched_synthetic_pairs(self):
        for email_a, email_b in (
            ("ordinary@example.org", "artha-qa-test01-b@example.invalid"),
            ("artha-qa-test01-a@example.invalid", "ordinary@example.org"),
            # The persistent username owner is never a disposable QA household.
            ("artha-personal-test-01@example.invalid", "artha-qa-test01-b@example.invalid"),
            ("artha-qa-test01-a@example.invalid", "artha-personal-test-01@example.invalid"),
            ("artha-qa-test01-a@example.invalid", "artha-qa-test02-b@example.invalid"),
            ("artha-qa-test01-a@example.invalid", "artha-qa-test01-a@example.invalid"),
        ):
            values = credentials() | {qa.FIELDS[0]: email_a, qa.FIELDS[2]: email_b}
            with self.subTest(email_a=email_a, email_b=email_b), patch.dict(os.environ, values):
                with self.assertRaises(qa.Failure):
                    qa.config()
        with patch.dict(os.environ, credentials()):
            self.assertEqual(qa.config()[1], "test01")
        self.network.assert_not_called()

    def test_rejects_privileged_keys_and_wrong_project(self):
        for key in ("sb_secret_not-a-real-key", fake_key("service_role", "vggvufukkkirlwxqkjhz"),
                    fake_key("anon", "not-the-release-project")):
            with self.subTest(key_type=key[:6]), patch.dict(os.environ, credentials() | {qa.FIELDS[-1]: key}):
                with self.assertRaises(qa.Failure):
                    qa.config()

    def test_private_file_permissions_and_symlinks(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "qa.json"
            path.write_text(json.dumps(credentials()), encoding="utf-8")
            path.chmod(0o600)
            self.assertEqual(qa.config(path)[1], "test01")
            linked = Path(tmp) / "alias"
            linked.symlink_to(path)
            with self.assertRaises(qa.Failure):
                qa.config(linked)
            path.chmod(0o644)
            with self.assertRaises(qa.Failure):
                qa.config(path)

    def test_credentials_must_stay_on_intended_origins(self):
        cases = [
            (qa.WEB, "/money", {"token": "fake"}),
            (qa.API, qa.DIARY, {"key": "fake"}),
            (qa.AUTH, "/auth/v1/admin/users", {}),
            (qa.AUTH, "//example.org", {}),
            ("https://example.org", "/", {}),
        ]
        for origin, path, kwargs in cases:
            with self.subTest(origin=origin, path=path), self.assertRaises(qa.Failure):
                qa.request("GET", origin, path, **kwargs)
        self.network.assert_not_called()

    def test_run_flag_required_before_reading_secrets_or_using_network(self):
        with patch.object(sys, "argv", [str(SCRIPT)]), patch.object(qa, "config") as config:
            with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                qa.main()
            config.assert_not_called()

    def test_old_api_aborts_before_login_or_onboarding(self):
        with patch.object(qa, "request", side_effect=[(200, None), qa.Failure("404")]) as rpc:
            with patch.object(qa, "sign_in") as auth, self.assertRaises(qa.Failure):
                qa.run(credentials(), "test01")
            auth.assert_not_called()
            self.assertEqual(rpc.call_args.args, ("GET", qa.API, qa.DIARY))

    def test_sign_in_refuses_unexpected_identity(self):
        for email, role in (("different@example.org", "authenticated"),
                            (credentials()[qa.FIELDS[0]], "service_role")):
            result = {"user": {"id": str(uuid.uuid4()), "email": email, "role": role},
                      "access_token": "offline"}
            with patch.object(qa, "request", return_value=(200, result)), self.assertRaises(qa.Failure):
                qa.sign_in(credentials(), "A")

    def test_setup_refuses_unmarked_household_and_non_onboarding_conflicts(self):
        bad_profiles = [(200, {"display_name": "Other household"}),
                        (409, {"detail": "not an onboarding conflict"})]
        for response in bad_profiles:
            with patch.object(qa, "request", return_value=response) as rpc, self.assertRaises(qa.Failure):
                qa.setup("offline", "test01", "A")
            self.assertEqual(rpc.call_count, 1)
            self.assertEqual(rpc.call_args.args[0], "GET")


if __name__ == "__main__":
    unittest.main()
