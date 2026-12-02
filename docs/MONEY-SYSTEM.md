# Artha: one money conversation, one dashboard

**Product decision · 30 November 2026.** Money Chat is the front door. Dashboard is the other destination. They read the same private ledger. We are retiring a competing navigation system, not the ledger, identities, transaction history, account tools or backups.

## What a day looks like

| Job | Start here | What counts as done |
| --- | --- | --- |
| Record something before you forget | Chat: type an amount and purpose, or choose a screenshot | A typed note can stay pending. An image preview is not even a saved note. A transaction exists only after review and confirmation. |
| Fix a missing detail | Open the pending note | Ask one question that changes the books, such as which card paid; offer the owner's actual accounts rather than guessing. Manual editing remains available without a model. |
| Understand a number | Dashboard: choose month, optionally narrow by category, account or search | A total and its source entries use the same filters; tap through to the receipt. Missing coverage is not a zero. |
| Explore | Ask inside Chat, or inside the filtered dashboard | Reports work without a model. When private AI is available it can choose a supported report, clarify, explain a concept or prepare a draft. Show where an answer came from; decline unsupported forecasts. |
| Maintain the books | Secondary links to accounts, transactions, sharing, settings and backup | Correct an entry, record a settlement, reconcile balances, or export an encrypted copy without going through another home screen. |

On a phone the composer and latest entry come first. Dashboard shows the period, totals and source rows before extra detail. Larger screens add breathing room, not more destinations. Keep amounts and labels readable without relying on color or hovering. An offline banner must distinguish a browser signal from a failed ledger request. Retrying a connectivity check must never resubmit a purchase.

## System map

The chat and dashboard share one identity and one ledger. Supabase Auth issues the session; FastAPI verifies it, validates suggestions and calls Postgres using the owner's token. The model has no database connection. Saving a diary note or draft is not the same as posting a transaction: only the separate confirm endpoint can post a chat purchase.

![Backend map: browser to Supabase Auth, authenticated FastAPI to owner-scoped Postgres, and a separate optional model with no database access.](artifacts/architecture/diagrams/artha-money-backend.svg)

[Open at full size](artifacts/architecture/diagrams/artha-money-backend.svg) · [Editable Excalidraw board](artifacts/architecture/diagrams/artha-money-backend.excalidraw)

### Inside the money assistant

![Three routes: fixed reports read the ledger without AI; authorized text runs a bounded planner and read-only tools; one explicitly sent image yields an editable preview.](artifacts/architecture/diagrams/artha-money-agent-runtime.svg)

[Open at full size](artifacts/architecture/diagrams/artha-money-agent-runtime.svg) · [Editable Excalidraw board](artifacts/architecture/diagrams/artha-money-agent-runtime.excalidraw)

| Input | What the backend actually does |
| --- | --- |
| Tap **What did I spend?** | Runs the selected report directly. The signed-in ledger supplies integer-paise totals, counts and source entries. No provider, key or model opt-in is required. |
| Type **What drove the increase?** | A permitted provider proposes a typed action. The server validates it, resolves the month and filters, reads the two periods, calculates the difference and can drill into the largest observed category increase. The model never invents the amount or runs SQL. A definition or clarification may need no ledger read. |
| Describe a purchase | For a draft, the provider can receive the submitted message and a bounded catalog of account names, types, IDs and categories. Artha checks the proposed values and requests any missing detail. The UI can persist the review draft in the diary; the agent cannot confirm it. |
| Send a screenshot | Picking a file stays local. Explicit Send allows the backend to validate and re-encode one image without file metadata; the named provider sees the pixels, not a ledger extract. The owner can bring a suggestion into the composer. A balance takes the reconciliation path, not the spending path. |

**Why free-form can be off.** The API checks the exact owner allowlist (`ARTHA_MONEY_CHAT_PRIVATE_OWNERS`), named provider (`ARTHA_MONEY_CHAT_PRIVATE_PROVIDER`), provider credentials and tier approval. The browser also needs a preference for that owner **and** that provider. A separately approved Cloudflare pilot owner can start on; a saved Off wins. A provider change does not transfer consent. A failed status check means **unknown**, not an invalid account. An enabled provider can still hit a timeout or quota limit. Built-in reports and manual entry remain available when the ledger itself is reachable.

**What “agent” means here.** The streamed text route allows up to 35 seconds, and its planner permits at most three provider calls (a ceiling, not three calls every time). Its two read capabilities are the signed-in account/category context and a filtered ledger overview. FastAPI sends progress and a validated answer, clarification or draft; it does not expose open-ended tools, start background jobs, connect to banks or move money. The Cloudflare pilot uses Workers AI's Gemma 4 (`@cf/google/gemma-4-26b-a4b-it`); the [dated pilot checks](artifacts/qa/money-chat-2026-11-30/cloudflare-pilot.md) record deployment evidence, not a guarantee for a given account today. Gemini is a separately gated option, not automatic failover; the [ADK harness](artifacts/architecture/money-chat-planner-transport.md) is for engineering evaluation, not the production runtime.

- **Identity:** email login and a separately provisioned username are distinct Supabase users with separate households. Either can hold real balances. A username is not a shared guest mode or a disposable testing identity.
- **Capture:** one stable message ID per send; preserve unsent text on failure. The assistant sees only the input/context needed for the turn. Transfers need both accounts. Payment of a card bill moves money; it is not a second purchase.
- **Intelligence:** one bounded planner, not an autonomous finance operator. The assistant streams progress, not hidden reasoning. The server owns monetary arithmetic, date scope, tools and allowed result types. A model outage must not disable the manual diary, confirmation or reports.
- **Proof:** dashboard totals come from confirmed books, never a model's estimate. Responses render trusted UI structures, not generated HTML. Ledger writes use a separate confirmation endpoint; retrying confirmation must not duplicate a movement.
- **Screenshots:** the image reader strips file metadata, but anything still visible in the pixels is shared with the chosen provider. Crop unrelated private details before Send. If a preview fails, the owner can type the details instead.
- **Recovery:** restore only through the existing signed-in recovery path; do not treat chat transcripts, service-worker cache, or an import file as a database backup.

Implementation anchors (source reviewed 2 December 2026): [chat and review](../apps/web/src/pages/MoneyChatPage.tsx), [dashboard](../apps/web/src/pages/MoneyDashboard.tsx), [JWT verification](../apps/api/src/artha_api/auth.py), [planner and scoped report tools](../apps/api/src/artha_api/money_agent_routes.py), [provider controls](../apps/api/src/artha_api/money_policy.py), [browser permission](../apps/web/src/lib/moneyConsent.ts), [Cloudflare adapter](../apps/api/src/artha_api/money_cloudflare.py), [image processing](../apps/api/src/artha_api/money_image.py), [diary and confirmation](../supabase/migrations/20261130010000_money_chat.sql), [recovery](../supabase/migrations/20261130040000_money_chat_backup.sql).

## Historic WhatsApp entries: a one-time migration, not another app

Keep the original archive private. A local preview assigns one source message ID, original timestamp in India time, effective event date, proposed amount/type/category, and one row per independently reviewed purchase. A ledger note, a historical expense and an actual movement between accounts are different records.

1. **Approved accounting rule:** a reviewed older purchase with an unidentified payment account contributes to historical spending under **Payment account unknown**, with zero bank/card movement. Do not create a fake bank account. Implement this reporting capability before writing such an import. An ambiguous note is not a reviewed purchase.
2. Separate bill reminders, actual card repayments, refunds, income and expenses. Unclear amount, payer or purpose stays pending. Never count a reminder as a payment or a repayment as a new purchase.
3. Compare the candidate batch with the personal ledger and prior batches. Show exact and possible matches, exclusions, count and totals. Do not silently skip similar purchases.
4. Require explicit batch approval for a specific owner and opening date. Verify replay produces zero new entries; verify dashboard totals, current balances and backup/restore separately. **No historical import is live merely because a local preview exists.**

## Retirement and release gates

| Stage | What ships | What must be true |
| --- | --- | --- |
| Daily-use front door | Money Chat and Dashboard; legacy home/assistant/dashboard links land in the new workspace | Returning session and deep links work; receipts, corrections, manual capture, member settlements, account maintenance and backups remain reachable. No destructive migration. |
| Owner pilot | Distinct email and username logins, no fictional controls in private surfaces | One login cannot read the other’s entries. Automated write checks use separate disposable QA owners, never either everyday ledger. |
| Hosted personal assistant | Owner allowlist, reviewed billing-linked provider, scoped consent, text and optional screenshot review | Provider key metadata **and** a bounded live end-to-end turn pass. Text/upload denial, quota failure and empty ledger have honest results. Totals link to receipts. |
| Historical backfill | Reviewed, deduplicated, owner-scoped import with an opening cutoff | Accounting policy agreed, dry-run totals match, no unintended movements, existing ledger is recoverable. |
| Later, only if diary use sticks | Voice notes, cash-flow scenarios, more automation | Same draft/review and source-evidence rules; no permission to move money or sync banks silently. |

No separate WhatsApp bot, brokerage integration or new brand is required for this pilot. See [operational status](PROJECT-CHECKPOINT.md) and [assistant commissioning](MONEY-ASSISTANT.md) for what is deployed versus gated.
