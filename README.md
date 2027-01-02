# Artha · Money Chat

[![CI](https://github.com/snayan06/artha/actions/workflows/ci.yml/badge.svg)](https://github.com/snayan06/artha/actions) [![License: MIT](https://img.shields.io/badge/License-MIT-2f6f4e.svg)](LICENSE)

**[Open Money Chat](https://artha-web-one.vercel.app/money)** · [Dashboard](https://artha-web-one.vercel.app/money/dashboard) · [How the system works](docs/MONEY-SYSTEM.md)

Artha is a private money diary with two destinations. **Chat** is where you jot down what happened. **Dashboard** is where you check what counted and open the entries behind the total. They share one ledger, so you never have to keep a chat log and a spreadsheet in sync.

## A purchase, a transfer, a question

| What you bring | What Artha does |
| --- | --- |
| “₹190 for lunch yesterday” | Keep it as a note, review the amount, date and payment account, then confirm. An unfinished note never changes a balance. |
| “Self transfer 25k ICICI → HDFC” | With the private assistant enabled, propose a ₹25,000 transfer for review. Move money between the two accounts only after confirmation. It is not spending. |
| “What did I spend?” | Use the report in Chat or Dashboard. Artha adds confirmed entries on the server and links the supporting receipts. No AI credits needed. |
| “Where did my money go this month?” | Open the [monthly review](https://artha-web-one.vercel.app/money/review). Read the findings, compare recorded purchases, inspect card repayments separately and download the monthly HTML. Approved accounts can receive a Gemini-written interpretation; otherwise the report shows verified calculations. No automatic email yet. |
| A payment confirmation or balance screenshot | With private image processing enabled, choose the image, then explicitly ask Artha to read it. A payment can suggest editable text; a balance belongs in reconciliation. Nothing is posted from the image. |
| A screenshot of a one-day expense list | Attach it in Money Chat. Review the purchases, refunds and printed totals; choose the date, then compare with your ledger. You can fix any misread line before checking for missing entries. |

**What works without a model:** sign-in, a synced diary, manual entry and confirmation, spending/income/merchant/month-comparison reports, transaction search and corrections, accounts and shared balances, and encrypted export/restore. A real account never falls back to fictional balances.

**What needs a provider:** typed free-form interpretation and screenshot reading are separately gated from reports. They require an authorized owner and a configured private provider. The browser remembers the user's choice for that account and provider. Model access is not implied by the site being online. [Assistant activation and limits](docs/MONEY-ASSISTANT.md)

## Sign in and use it

1. Use your email on [Money Chat](https://artha-web-one.vercel.app/money) or your provisioned [username and password](https://artha-web-one.vercel.app/money?login=username). Each identity opens its own persistent ledger. Signing in again does not reset it or combine it with another login.
   If your email contains a code, paste it into the Artha screen where you started. A sign-in link is still supported; open it in that same browser. To keep Artha one tap away on Android, use Chrome’s **Add to Home screen** or **Install**.
2. Set up accounts and cards with a dated opening position. A card purchase is spending; paying the card bill is not another purchase.
3. Capture in Chat; review and confirm when ready. Open Dashboard to check a month or a filtered account, category or merchant.
4. Open a supporting entry for the receipt. Account maintenance, corrections, settlement and encrypted backup are supporting tools, not separate home screens.

**One tap on Android:** Open [Money Chat](https://artha-web-one.vercel.app/money) in Chrome. Choose **⋮ → Install and create shortcut → Install** (some versions say **Add to Home screen**). The Artha icon opens Chat. It is an app shortcut, not a live balance widget; private balances aren't shown on the launcher. [Google's Android instructions](https://support.google.com/chrome/answer/9658361?co=GENIE.Platform%3DAndroid&hl=en).

**Historical conversations:** the design supports a one-time reviewed migration, not a live WhatsApp integration. The agreed rule is that a reviewed older purchase with an unknown payment account can count toward historical spending without changing any actual bank/card balance. The batch import and reconciliation gate are separate work. Never put a private export in an issue, PR or model fixture.

## Architecture

**Development pilot, not a production release:** the [financial intelligence design
and delivery checklist](docs/artifacts/product/financial-intelligence.md) explains the
Gemini/Google ADK runtime, evidence-based analyst, and custom-date HTML export. It
distinguishes the working pilot from the scheduled report and email still to come.

![Artha system map: the signed-in app opens the ledger through FastAPI. Optional model requests are separate from confirmed writes.](docs/artifacts/architecture/diagrams/artha-money-backend.svg)

[Editable system board](docs/artifacts/architecture/diagrams/artha-money-backend.excalidraw) · [Inside the assistant](docs/MONEY-SYSTEM.md#inside-the-money-assistant)

The assistant chooses a bounded action; application code validates it, calculates money in integer paise, and builds the result. The model has no database credentials or write tool. A confirmation request is separate and safe to retry. Chat and Dashboard share the same authorization boundary. [System map and feature contracts](docs/MONEY-SYSTEM.md) · [Database structure](docs/database-schema.md) · [Earlier component diagrams](docs/artifacts/architecture/README.md).

| Area | Implementation |
| --- | --- |
| Client | React, TypeScript, Vite, Tailwind; mobile-first light/dark PWA in [apps/web](apps/web) |
| Server | Python 3.13, FastAPI, Pydantic and authenticated ledger functions in [apps/api](apps/api) |
| Storage and identity | Supabase Auth, Postgres row-level security and atomic RPCs in [supabase](supabase) |
| Private AI | Money Chat supports Gemma 4 hosted on Cloudflare Workers AI for the free pilot. A verified free account, a scoped server token and an enabled owner are required. The model proposes drafts, never writes. Free-tier Gemini is for synthetic evaluation only; [provider setup and data handling](docs/MONEY-ASSISTANT.md). |
| Recovery | Client-side encrypted export; restore requires a signed-in, empty household. A chat transcript is not a backup. |

## Run locally

Install Node.js 22+, Python 3.13 and [uv](https://docs.astral.sh/uv/), then:

```bash
git clone https://github.com/snayan06/artha.git
cd artha
cp .env.example .env
make setup
```

Run `make dev-api` and `make dev-web` in separate terminals, then open [the local app](http://127.0.0.1:5173). The default local demo and a connected private account are different modes. Read the [deployment runbook](docs/DEPLOYMENT.md) before configuring cloud services. Keep keys server-side; do not commit them or put them in frontend environment variables.

## Quality and current work

Run `make check` for web and API tests, lint, typing, the PWA build, SQL contracts and offline evaluation checks. An offline evaluation is not evidence of live model accuracy. [Connected acceptance evidence](docs/artifacts/qa/money-chat-2026-11-30/connected-release.md) · [API health](https://artha-api-mu.vercel.app/health) · [Latest checkpoint](docs/PROJECT-CHECKPOINT.md).

Current priorities: an end-to-end personal-provider test, a reconciled historical import, and a week of day-to-day use on a phone. Voice and richer financial scenarios come after that. [Sprint board](docs/SPRINT-BOARD.md) · [Task list](docs/TASKS.md) · [Evaluation datasets](evals/README.md).

See [contributing](CONTRIBUTING.md), [security reporting](SECURITY.md) and the [MIT license](LICENSE).
