from copy import deepcopy

from test_monthly_review import sample

from artha_api.money_agent_routes import report_provider
from artha_api.monthly_publication import export_story, prepare, seal, unseal


class Database:
    def __init__(self):
        self.snapshots = {}
        self.reads = []

    async def rpc(self, name, args):
        self.reads.append(name)
        if name == "money_review_window":
            return [sample()]
        if name == "monthly_money_review":
            before = deepcopy(sample())
            before["month"] = args["p_month"][:7]
            for entry in before["categories"][0]["entries"] + before["other_activity"]:
                entry["date"] = args["p_month"]
            return before
        key = args["p_month"], args["p_source"]
        if name == "put_monthly_story":
            return self.snapshots.setdefault(key, args["p_story"])
        assert name == "get_monthly_story"
        return self.snapshots.get(key)


async def test_month_and_download_keep_verified_story(monkeypatch):
    key = b"s" * 32
    monkeypatch.setenv("ARTHA_MONTHLY_STORY_SIGNING_KEY", key.decode())
    db = Database()
    window, first = await prepare(db, "a", "2025-11", None, None)
    assert first.comparison_available and first.previous_spend_paise == 6300
    _, second = await prepare(db, "a", "2025-11", None, None)
    assert second == first and db.reads.count("put_monthly_story") == 1
    assert first.paragraphs[0].text in export_story(window, second)
    signed = seal(key,"a","2025-11","v1",first)
    assert unseal(signed,key,"b","2025-11","v1") is None
    assert unseal(signed,key,"a","2025-10","v1") is None
    assert unseal(signed,key,"a","2025-11","v2") is None
    signed["report"]["paragraphs"][0]["text"] = "wrong amount"
    assert unseal(signed,key,"a","2025-11","v1") is None


def test_only_approved_gemini_can_write_narrative(monkeypatch):
    monkeypatch.setenv("ARTHA_MONTHLY_ANALYST_OWNERS","alice")
    monkeypatch.setenv("ARTHA_MONEY_CHAT_PRIVATE_PROVIDER","cloudflare")
    monkeypatch.setenv("ARTHA_MONEY_CHAT_GEMINI_TIER","free_verified")
    monkeypatch.setenv("ARTHA_AI_DATA_POLICY","private_approved")
    monkeypatch.setattr("artha_api.money_agent_routes.gemini_api_key", lambda: "test-not-a-key")
    assert report_provider("alice") == (None,None)
    monkeypatch.setenv("ARTHA_MONEY_CHAT_GEMINI_TIER","paid_reviewed")
    assert report_provider("another") == (None,None)
    assert report_provider("alice")[0] == "gemini"
    monkeypatch.delenv("ARTHA_AI_DATA_POLICY")
    assert report_provider("alice") == (None,None)
