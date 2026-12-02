"""Verify the actual client-encrypted file against a disposable local Supabase.

Runs the existing synthetic source/target contract in one rolled-back transaction.
Never reads an environment-provided database connection or real account.
"""
import json
from pathlib import Path
import subprocess

import psycopg

ROOT = Path(__file__).resolve().parents[1]
TARGET = "select set_config('request.jwt.claim.sub','b0000000-0000-4000-8000-000000000002',true);"


def check(conn):
    contract = (ROOT / "supabase/tests/011_money_chat_recovery.sql").read_text()
    source, target = contract.split(TARGET)
    try:
        conn.execute(source)
        exported = conn.execute("select current_setting('test_artha.fixture')").fetchone()[0]
        reread = subprocess.run(
            ["node", str(ROOT / "scripts/tests/recovery-file-roundtrip.mjs")],
            input=exported, text=True, capture_output=True, check=True,
        ).stdout
        assert json.loads(reread) == json.loads(exported)
        conn.execute("select set_config('test_artha.fixture', %s, true)", (reread,))
        conn.execute(TARGET + target)
    finally:
        conn.rollback()
    print("PASS: exported a reviewed ledger and chat, opened its encrypted .artha file, rejected a wrong passphrase, and restored into a fresh synthetic owner without duplicating an entry.")


if __name__ == "__main__":
    with psycopg.connect("postgresql://postgres:postgres@127.0.0.1:54322/postgres") as connection:
        check(connection)
