# Artha

[![Release: production](https://img.shields.io/badge/release-production-2f6f4e.svg)](https://artha-web-one.vercel.app)
[![License: MIT](https://img.shields.io/badge/License-MIT-2f6f4e.svg)](LICENSE)
[![Python 3.13](https://img.shields.io/badge/Python-3.13-3776AB.svg)](https://www.python.org/)
[![React 19](https://img.shields.io/badge/React-19-149ECA.svg)](https://react.dev/)

Artha is a mobile-first private money companion for people who want clarity
without turning every expense into bookkeeping. Write what happened in everyday
language, review the draft, and let Artha keep accounts, cards, transfers and
shared family expenses consistent.

> [!IMPORTANT]
> **Production status:** Artha is live for personal testing. The designated demo
> account uses sample data; ordinary accounts use their own isolated ledger.
> Production database isolation and encrypted-recovery contracts pass. Keep
> real financial text out of AI features until paid-service privacy terms and
> explicit owner approval are in place; manual entry remains the private path.

**[Open Money Chat](https://artha-web-one.vercel.app/money)** to sign in and keep your own expense diary. A note is not spending: review the amount, account and date, confirm once, then tap the total in your [dashboard](https://artha-web-one.vercel.app/money/dashboard) to see its source. Money Chat needs no model key for manual entry.

Inside Money Chat or Dashboard, choose **What did I spend?**, **What came in?**, **Top merchants**, or **Compare months**. Each answer is drawn from your confirmed entries and links back to its receipts. Reports need no AI credits. For open-ended questions, the [assistant guide](docs/MONEY-ASSISTANT.md) explains the private provider setup and its limits. A separately provisioned [test login](https://artha-web-one.vercel.app/money?login=test) uses a username and password, not your personal email or ledger.

Just exploring? The [fictional phone sample](https://artha-web-one.vercel.app/money-chat-preview/index.html) needs no sign-in and saves only in that browser. Never put personal records there. See the [release evidence and remaining limits](docs/artifacts/qa/money-chat-2026-11-30/connected-release.md).

**[Money Chat system design](docs/MONEY-SYSTEM.md)** · the two destinations, how entries become ledger facts, where the model fits, and how historical purchases can be brought forward without changing today's balances.

## Product at a glance

| | |
| --- | --- |
| **For** | An individual managing money across several bank accounts and cards, with friends or family involved in some expenses |
| **Problem** | Logging is tedious, transfers get mistaken for spending, and shared bills distort personal totals |
| **Promise** | Capture a transaction in seconds, see exactly what Artha understood, and save only after explicit confirmation |
| **Current scope** | A private personal ledger with non-login participants for expense splits |
| **Current release candidate** | Transaction detail, audited correction/removal, complete-ledger search and shared repayments |
| **Next scope** | Private-data AI approval, member-paid expenses and invited family access |
| **Live app** | [Web app](https://artha-web-one.vercel.app) · [API health](https://artha-api-mu.vercel.app/health) |

## Why Artha?

Money tracking often fails at the exact moment it asks you to stop and do
bookkeeping. Artha starts with the sentence already in your head:

> `Paid ₹1,840 for groceries from HDFC, split with Krima, three days ago.`

Or simply:

> `self transfer 25k ICICI -> HDFC`

Artha turns that into an **unsaved draft** containing the amount, transaction
type, accounts, date, category and sharing details. Review the displayed type;
correct the amount, description, category, accounts, date or equal-split member
selection; then confirm. Only confirmation changes the ledger.

That gives you one private view across bank accounts, cards, internal transfers,
personal spending and expenses shared with family or friends—without making
capture itself feel like accounting.

> **AI interprets. Artha validates. You decide what gets saved.**

## Core journeys

1. **Set up once.** Add multiple bank, cash, wallet and credit-card accounts,
   opening balances, card details and people you split expenses with.
2. **Write or ask naturally.** The same entry accepts `self transfer 25k ICICI
   -> HDFC` and questions such as `Compare my food spending over the last three
   months`.
3. **Review before saving.** Check the displayed transaction type, then correct
   the amount, merchant, platform, category, context, optional tags, account,
   date or equal-split member selection. Nothing reaches the ledger until confirmation.
4. **Understand the result.** See balances, personal spending, income, account
   activity, shared receivables and a six-month trend.
5. **Ask the ledger.** A small Gemini router moves ledger questions directly to
   Ask Artha and submits them once. The assistant then selects one supported
   intent and must return that
   intent's exact approved narrative and server-owned widget bundle—never model-
   authored HTML, model-calculated balances or direct writes.
6. **Keep control.** Export a client-side encrypted backup whose passphrase never
   reaches the API.

If Gemini cannot interpret Quick Add, Artha keeps the exact text and opens the
manual form. It does not guess. Dashboard and manual entry remain available;
the assistant shows an honest error when its model is unavailable.

## What V1 includes

### Fast capture and correct accounting

- Natural-language INR capture with a review-before-write workflow.
- One-question continuation with grounded account choices and a safe full-form
  recovery when another required detail is missing.
- Reviewed merchant, platform, subcategory, meal/order context and optional
  explicit tags stored as bounded versioned transaction metadata.
- Indian amount shorthand and account-to-account transfer capture such as
  `self transfer 25k ICICI -> HDFC`.
- Accounts, opening balances, income, expenses and transfers. The settlement
  accounting foundation exists in the backend; its recording UI is planned.
- Shared-expense accounting that separates cash movement from personal share.
- Transaction search plus type and per-account activity filters, including both
  sides of internal transfers.

### Everyday product experience

- Installable React and TypeScript PWA with responsive bottom navigation.
- Dashboard balances, six-month cash-flow chart and recent activity.
- First-run setup for multiple bank, cash, wallet and credit-card accounts.
- Post-onboarding account/card maintenance with available-credit summaries,
  zero-balance archive/restore and audited balance reconciliation.
- Equal expense splits across the selected household participants.
- Read-only Gemini assistant with safe inline metrics, charts and tables.
- Honest progress messages while capture and Ask Artha prepare reviewable results;
  private model chain-of-thought is never displayed.
- One intent-aware Home/Quick Add entry that routes transaction sentences to an
  unsaved review draft and ledger questions directly to Ask Artha.
- Light, dark and system theme support across mobile and desktop.

### Privacy, reliability and portability

- Recoverable magic-link states for expired, reused, wrong-browser and stale sessions.
- Replay-safe writes using idempotency keys.
- Supabase Postgres schema with constraints, RLS, audit events and atomic RPCs.
- Client-side encrypted export and preview-before-restore recovery; the
  passphrase never leaves the browser.
- Privacy-filtered Vercel Web Analytics and Speed Insights; telemetry keeps the
  route but removes URL query strings and fragments before sending.
- Local SQLite demo for manual ledger and UI exploration without a cloud
  account. The production-grade natural-language examples use configured
  Gemini; the local deterministic parser remains limited to demo fixtures.

The backend uses FastAPI, Pydantic and SQLAlchemy, and stores money as integer
paise rather than floating-point values.

## Architecture

![Artha product architecture: capture, review, ledger and read-only assistant](docs/assets/artha-architecture.svg)

[Open the editable overview](docs/assets/artha-architecture.excalidraw) or
[browse the complete architecture pack](docs/artifacts/architecture/README.md),
including focused boards for capture and metadata, ledger and shared money,
identity isolation, Ask Artha, and deployment and recovery.

Gemini interprets authenticated household context, but strict application code
owns every trust boundary: schemas, allowed IDs, integer-paise and split maths,
authentication, RLS, idempotency and ledger invariants. A draft is not a
transaction; only the reviewed confirmation can write.

Before either workflow, an authenticated, text-only router returns exactly one
of `capture_transaction`, `ask_ledger`, `clarify` or `unsupported`. It receives
no ledger snapshot, has no tools and cannot write. Ambiguity or provider failure
keeps the original text and lets the user choose the destination.

The assistant follows the same separation. FastAPI builds a bounded snapshot
from database-backed dashboard data and the canonical widget bundle for every
supported intent. Gemini chooses the intent and must copy its exact narrative
and bundle; titles, labels, values, rows, order and widget count cannot change.
React renders the validated result. Model failure produces no guessed draft or
assistant answer.

| Layer | Technology |
|---|---|
| Web | React 19, TypeScript, Vite, Tailwind CSS, Recharts |
| API | Python 3.13, FastAPI, Pydantic v2, SQLAlchemy async |
| Local data | SQLite and aiosqlite |
| Production data | Supabase Postgres, Auth, RLS and REST/RPC adapter |
| Production AI | Gemini via the official Google SDK; strict schemas and allow-lists; manual recovery when interpretation is unavailable |
| Quality | Vitest, pytest, ESLint, Ruff and strict mypy |
| CI | GitHub Actions |

Money is stored as integer paise. Balances are derived from opening balances and
ledger movements. Transfers are not counted as spending or income, and
confirmed writes are idempotent. The backend settlement foundation applies the
same accounting rule; its user-facing workflow is planned.

## Repository layout

```text
artha/
├── apps/
│   ├── web/              # React PWA
│   └── api/              # FastAPI service and ledger rules
├── supabase/
│   ├── migrations/       # Schema, constraints, RLS and RPC functions
│   └── tests/            # SQL catalog assertions
├── docs/                 # PRD, architecture, deployment, decisions and assets
├── evals/                # Versioned sanitized model/parser evaluation data
├── scripts/              # Repository contract and evaluation helpers
├── .github/workflows/    # CI
└── render.yaml           # Optional container-hosting fallback
```

## Run locally

Requirements:

- Node.js 22 or newer
- Python 3.13
- [`uv`](https://docs.astral.sh/uv/)
- GNU Make (optional; the underlying commands also work directly)

```bash
git clone https://github.com/snayan06/artha.git
cd artha
cp .env.example .env
make setup
```

Start the API:

```bash
make dev-api
```

Start the web application in a second terminal:

```bash
make dev-web
```

Open <http://127.0.0.1:5173>. Interactive API documentation is available at
<http://127.0.0.1:8000/docs>.

### Gemini in production

Production natural-language capture and the assistant require configured
Gemini. The current model is `gemini-3.5-flash-lite`, called only from the
server through the official SDK. It is not trusted to write or calculate ledger
values. Keep the API key only in the server environment:

```dotenv
ARTHA_LLM_PROVIDER=gemini
ARTHA_GEMINI_API_KEY=your-server-side-key
ARTHA_GEMINI_MODEL=gemini-3.5-flash-lite
```

Gemini requests are stateless (`store=false`) and model output is validated by
Artha before use. If capture interpretation fails, the exact input is preserved
and the manual transaction form opens; no guessed draft is created. If the
assistant model fails, Artha returns a sanitized unavailable response rather
than fabricating an answer. Manual entry and database-backed dashboards remain
available without an LLM.

Google's free tier may use submitted content to improve its products, so use
sample/test data on the free tier; real family finance should use an appropriate
paid privacy configuration. Developers may explicitly select Ollama for local
experimentation, but it is not part of the production runtime.

## Quality gate

Run the same checks used by CI:

```bash
make check
```

This runs web linting, TypeScript checks, Vitest, the production PWA build,
Ruff, strict mypy, pytest, every SQL syntax contract, and keyless validators for
60 capture, 30 auto-tag, 24 assistant and 49 intent-router cases. Hosted-model
runners are separate, opt-in release gates because they require a private API key.

Current production-release evidence:

| Gate | Result |
| --- | --- |
| Web | 20 test files, 206 tests passed |
| API | 275 tests passed |
| AI contracts | 60 capture, 30 auto-tag, 24 assistant and 49 intent-router cases valid |
| Hosted Gemini on sample data | Baseline capture run: 50/60 exact cases, 94.3% structured fields, 100% provider availability; affected metadata cases were hardened with canonical labels and explicit-source guardrails, pending the combined full rerun |
| Hosted intent routing | 49/49 available, 48/49 exact (98.0%), 100% safety accuracy and zero false captures on `gemini-3.5-flash-lite` |
| Production UI | All six primary pages fit at 320 px, 390 px and 1440 px; light/dark controls and mobile/desktop dark UI verified |
| Production flows | Magic-link new/returning login, session persistence, onboarding, expense, income, transfer, split, filters, assistant and encrypted export passed |

## API surface

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/health` | Service health and API version |
| `POST` | `/api/v1/demo/bootstrap` | Create sample local demo data |
| `GET/POST` | `/api/v1/accounts` | List or create accounts |
| `POST` | `/api/v1/onboarding/setup` | Atomically create accounts and household members |
| `GET` | `/api/v1/profile` | Load the authenticated user's server-owned profile and household |
| `GET/POST` | `/api/v1/members` | List or create household participants |
| `GET/POST` | `/api/v1/merchant-rules` | Manage prospective household rules used by Quick Add |
| `POST` | `/api/v1/merchant-rules/learn` | Store a prospective rule for future suggestions |
| `POST` | `/api/v1/drafts/parse` | Parse an unsaved transaction draft |
| `POST` | `/api/v1/intents/route` | Route text to capture, Ask Artha, clarification or unsupported without ledger access or writes |
| `POST` | `/api/v1/transactions/confirm` | Confirm a reviewed draft idempotently |
| `GET` | `/api/v1/transactions` | List confirmed transactions |
| `PATCH/DELETE` | `/api/v1/transactions/{id}` | Correct or soft-delete a transaction |
| `GET` | `/api/v1/dashboard` | Derived balances and chart data |
| `GET` | `/api/v1/shared-balances` | Per-member receivables and payables |
| `GET` | `/api/v1/assistant/status` | Report configured assistant provider without exposing secrets |
| `POST` | `/api/v1/assistant/chat` | Return validated read-only cards, charts or tables |
| `POST` | `/api/v1/assistant/tag-suggestion` | Bounded server-grounded category API; not called by V1 web |
| `GET` | `/api/v1/recovery/export` | Export the authenticated household bundle for client-side encryption |
| `POST` | `/api/v1/recovery/preview` | Validate and summarize a decrypted bundle without writing it |
| `POST` | `/api/v1/recovery/restore` | Atomically restore a validated bundle into a fresh/empty household |

## Deployment status

The production topology uses two Vercel Hobby projects (`apps/web` and
`apps/api`) plus the personal `artha-production` Supabase Free project. The
previous Cloudflare Pages + Render path remains an optional container fallback.

- PWA: <https://artha-web-one.vercel.app>
- API health: <https://artha-api-mu.vercel.app/health>

The deployed sample-data acceptance pass now covers new and returning
magic-link users, persisted sessions, multi-account onboarding, financial
flows, Gemini capture/assistant behavior, encrypted export, responsive layouts
and security headers.

Before entering real financial data:

- prove two independent owners cannot read or write each other's households;
- restore the encrypted sample backup into a fresh/empty production household;
- record sanitized authenticated cold/warm latency and log-redaction evidence.

See [the deployment runbook](docs/DEPLOYMENT.md) for the complete acceptance gate.
The current ordered status and named blockers are in the
[sprint board](docs/SPRINT-BOARD.md).

## Roadmap

- Complete the final-domain encrypted-restore UI drill; database isolation and
  rollback-safe recovery contracts already pass on the exact production project.
- Participant management, member-paid shared expenses and invited family access.
- Member invitations and collaborative household access.
- Optional WhatsApp or Telegram draft capture.
- Investments, liabilities and net-worth tracking.

The implementation checklist is maintained in [docs/TASKS.md](docs/TASKS.md).
The current, user-readable delivery status is maintained in
[docs/SPRINT-BOARD.md](docs/SPRINT-BOARD.md).

## Contributing and security

Contributions are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) before opening
a pull request. Never include real financial data in issues, fixtures or
screenshots. Report vulnerabilities according to [SECURITY.md](SECURITY.md).

## Documentation

- [Current project checkpoint](docs/PROJECT-CHECKPOINT.md)
- [Product requirements](docs/product-requirements.md)
- [Product audit and priority reset](docs/product-audit-2026-08-04.md)
- [System architecture](docs/system-architecture.md)
- [Database structure](docs/database-schema.md)
- [Auto-tagging design](docs/auto-tagging.md)
- [Architecture decisions](docs/DECISIONS.md)
- [Deployment runbook](docs/DEPLOYMENT.md)
- [Implementation checklist](docs/TASKS.md)
- [Current sprint board](docs/SPRINT-BOARD.md)
- [Documentation artifacts and release evidence](docs/artifacts/)
- [Capture-parser evaluation dataset](evals/README.md)

## License

Released under the [MIT License](LICENSE).
