"""Identify explicitly labelled refunds on already-posted incoming ledger rows only."""

import re

_REFUND = re.compile(r"\brefund(?:ed|s)?\b", re.I)
_NOT_RECEIVED = re.compile(
    r"\b(?:pending|await(?:ing|ed)?|expect(?:ed|ing)?|anticipated|unrefunded|"
    r"request(?:ed)?|initiated|processing|promised|reversed|failed|cancelled|canceled|"
    r"declined|not|never|no|due|will|unsuccessful|denied|waiting)\b",
    re.I,
)


def posted_refund_label(merchant: object, category: object = None) -> bool:
    """A refund label is evidence only if the caller established posted, incoming and owner."""
    if isinstance(category, dict):
        category = category.get("name")
    text = " ".join(s for s in (merchant, category) if isinstance(s, str))
    return bool(_REFUND.search(text) and not _NOT_RECEIVED.search(text))
