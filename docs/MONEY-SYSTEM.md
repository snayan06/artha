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

The web client uses two views and one signed-in identity. FastAPI owns authorization, validates model suggestions and calls database functions with the user's session. The model cannot connect to the database. This is a container-level map; the text below it is the same map without a diagram renderer.

```mermaid
flowchart TD
  WEB["Money Chat and Dashboard · React on Vercel"]
  AUTH["Identity · Supabase Auth"]
  API["Ledger and assistant API · FastAPI on Vercel"]
  DB[("Diary and confirmed ledger · Supabase Postgres")]
  AI["Authorized private model · Cloudflare Workers AI pilot"]
  WEB -->|sign in| AUTH
  WEB -->|authenticated reads, drafts and confirmations| API
  API -->|user-scoped reads and validated writes| DB
  API -->|selected input only, when enabled| AI
  AI -->|structured suggestions, never writes| API
```

- **Identity:** email login and a separately provisioned username are distinct Supabase users with separate households. Either can hold real balances. A username is not a shared guest mode or a disposable testing identity.
- **Capture:** one stable message ID per send; preserve unsent text on failure. The assistant sees only the input/context needed for the turn. Transfers need both accounts. Payment of a card bill moves money; it is not a second purchase.
- **Intelligence:** one bounded planner, not an autonomous finance operator. The assistant streams progress, not hidden reasoning. The server owns monetary arithmetic, date scope, tools and allowed result types. A model outage must not disable the manual diary, confirmation or reports.
- **Proof:** dashboard totals come from confirmed books, never a model's estimate. Responses render trusted UI structures, not generated HTML. Ledger writes use a separate confirmation endpoint; retrying confirmation must not duplicate a movement.
- **Screenshots:** show a local preview before sending one explicitly selected image. The proposed flow strips file metadata, sends no ledger context with the image, returns editable suggestions and does not automatically save a file, note or transaction. A balance screenshot belongs in reconciliation, not spending. Live sign-off requires a real provider pass.
- **Recovery:** restore only through the existing signed-in recovery path; do not treat chat transcripts, service-worker cache, or an import file as a database backup.

Implementation anchors: [chat and review](../apps/web/src/pages/MoneyChatPage.tsx), [dashboard](../apps/web/src/pages/MoneyDashboard.tsx), [planner and scoped report tools](../apps/api/src/artha_api/money_agent_routes.py), [provider controls](../apps/api/src/artha_api/money_policy.py), [diary and confirmation](../supabase/migrations/20261130010000_money_chat.sql), [recovery](../supabase/migrations/20261130040000_money_chat_backup.sql).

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
