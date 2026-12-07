# Money Chat: let people write the way they track spending

A message can be a question, one payment, or a list of purchases under a single date.
The model gets the whole message before the app decides which of those it is.
A missing account is a reason to offer an account picker, not to ask for the whole story again.

## From a message to a reviewed expense

1. The signed-in chat keeps the original text. With the assistant enabled, the server asks the model to choose a tool: a ledger question, an explanation, one draft, a list of drafts, or a clarification. A fixed report button remains a fixed report.
2. For capture only, that tool loads the owner's active accounts and categories. If available, previously confirmed purchases can support a payment nickname. Only a relevant nickname and its candidate account are shared with the model—not the old chats. Ambiguous or conflicting evidence does not assign an account.
3. The model proposes each amount, date, description, category and payment account together. For a list it references the original line for every purchase. The server verifies all source lines, dates, account choices and exact integer paise. It never silently drops a line or books part of a list. For example, a single shop with `14 + 31` is one ₹45 draft; two purchase lines are two drafts. A balance question does not create drafts.
4. Each purchase is independently reviewable; only Save posts it. Retrying preparation of the same batch must not create extra child entries. Resending as an entirely new chat is different: cross-message duplicate reconciliation is not promised.

Scope: two to eight purchases on separate lines, optionally after one shared date heading. An unknown payment method can remain blank. Mixed cash flows, free-form paragraphs with several amounts, disputed transactions, and corrections should not be silently posted. No background model training, no shared history across users, no schema migration.

## Verification

- **Scripted model and UI tests:** check exact amounts, actual date, card/bank collisions, repeated attempts, partial writes and the confirmation boundary. These test safety and handling, not a model's interpretation accuracy.
- **Live hosted model:** with pilot Cloudflare credentials exported, run `cd apps/api && uv run python -m artha_api.money_shorthand_eval`. It exercises a short meal note, an addition, and five dated payments against a fabricated catalog and repeat-alias evidence. There is no database connection or personal data in the fixture. A run fails unless the row counts, amounts, dates, payment accounts and obvious meal categories match.
- **Personal audit:** never publish raw messages, account identifiers or the owner's review file. Confirmation establishes the final choice, not how accurate the first draft was. Do not replay past entries to correct or train the system.
