# Artha — System architecture and deployment

Scope: the established application and the local monthly intelligence pilot.
The pilot is not a production release. Provider availability depends on the signed-in owner and server configuration.

## How a money request works

1. The signed-in React app sends a message or a receipt to FastAPI. A dashboard filter or a previous report can supply context. Simple controls and some short replies stay in the browser.
2. FastAPI checks the owner and approved provider. A model selects from named actions. An itemised list can enter the reconciliation path first, where the model reads the entire list. A receipt uses a separate image path.
3. Python validates the selection and tool inputs. The tool can read that owner's ledger, ask a question or return a draft. No planner tool can post a transaction. A separate confirmation action saves a reviewed draft.
4. Money Chat keeps diary records. Selected previous report filters support follow-ups; the pilot's ADK session exists only for one request. There is no automatic model training from chat history.

| Tool family | User-visible result |
|---|---|
| Spending, income, refunds, merchants, balances, compare | An answer calculated from recorded entries in the selected scope |
| Prepare, prepare batch, reconcile expenses | Unsaved draft(s); compare date, amount, account and available merchant evidence |
| Clarify / payment status | Ask for missing information; in the pilot, distinguish a failed payment, pending payment and uncertain save |
| Explain | Bounded explanations about credit, repayments, budgets, salaries and transfers |
| Receipt preview | Try to extract payment details from an image and optional caption; not PDF statement reconciliation |
| Monthly review and date range (pilot tools) | Owner-scoped figures and purchase references; the separate monthly analyst ranks calculated findings |

Google ADK wraps the Gemini turn in the pilot; the existing Python dispatcher still executes the tools. The analyst is a separate report operation, not a second agent negotiating or transferring money. Cloudflare, Gemini and local Ollama are configuration choices, not an automatic chain of fallbacks.

## Architecture decision

### Monthly intelligence

Opening a populated month requests its written review. The API reads the owner's
current entries and previous calendar month's recorded totals. Private Gemini use
requires a separately approved monthly owner, reviewed paid tier, approved private
data policy and a working key. The report never falls back to a different provider.
Gemini receives anonymous aggregates, composes sentences with fact references, and
Artha checks each relationship before inserting names and amounts. If this fails,
the page labels the review as calculated. The API verifies a server signature and
reuses an owner/month/source snapshot for the page and monthly HTML export. Changed
inputs create a new revision. Very large reports or cache quota exhaustion can
result in a newly prepared review instead. This is not scheduled email delivery.

The current production month view is unchanged. In the pilot, the monthly reporting
SQL remains the source of truth: a signed-in date-range RPC calls it in one database
snapshot. FastAPI validates each source month, clips to the requested dates and
returns integer-paise facts and receipt references. The analyst receives aggregate
facts, not receipts. The export renderer has no script or model dependency.

```mermaid
flowchart LR
    Chat[Money Chat] --> Runtime[ADK turn / Gemini tool selection]
    Runtime --> Read[Owner-scoped reporting tools]
    Page[Monthly review] --> Read
    Read --> DB[(Supabase ledger)]
    Read --> Facts[Verified totals and evidence]
    Facts --> Analyst[Monthly analyst: rank fact IDs]
    Analyst --> Verify[Validate selections]
    Verify --> Page
    Facts --> HTML[Private HTML export]
```

Planned: a scheduled worker publishes immutable report revisions, then a separate
delivery worker sends one authorised HTML email. Neither worker is deployed or
represented as running in the diagram above. [Acceptance checklist](artifacts/product/financial-intelligence.md).

Artha is an installable React PWA backed by FastAPI and Supabase Postgres. A
provider-neutral LLM boundary interprets natural-language capture and assistant
questions. The current production provider is Gemini; application and database
code retain authority over identity, allowed entities, money, splits and writes.

The key product boundary is review before save. Quick Add creates an unsaved,
strictly validated draft; only explicit confirmation reaches the ledger. If
the configured LLM is unavailable or cannot return a valid interpretation,
Artha preserves the user's exact text and opens the manual form. Production
does not substitute a language parser or manufacture a likely draft.

The Home and Quick Add composer first calls a bounded intent router. The router
receives only the submitted text and returns one of `capture_transaction`,
`ask_ledger`, `clarify` or `unsupported`. It does not receive household or
ledger context, call tools, calculate money or write data.

## Chosen stack

| Layer | Choice | Responsibility |
|---|---|---|
| Web application | React 19 + TypeScript + Vite PWA | Screens, review/edit state, approved assistant widgets and installation |
| Styling and charts | Tailwind CSS + repository UI components + Recharts | Accessible presentation controlled by application code |
| API | Python 3.13, FastAPI, Pydantic v2, SQLAlchemy async | Authenticated orchestration, schemas, allow-lists and business services |
| Authentication | Supabase Auth password and magic link | Private identity and short-lived access tokens |
| Production database | Supabase Postgres with RLS | Ledger truth, relational integrity, atomic RPCs and household isolation |
| Local database | SQLite + aiosqlite | Keyless local demo and development |
| Model access | Depends on the surface and configured owner policy; inspect the signed-in agent status for Money Chat | Structured capture, category suggestions and tool selection. A configured key alone does not enable private Gemini access. |
| Hosting | Separate Vercel projects for the PWA and FastAPI | Current production deployment |
| CI | GitHub Actions | Lint, types, tests and migration checks |

An explicit Ollama provider remains available for local development. It is not
part of the production deployment, production evaluation gate or user-facing
recovery path.

## Runtime topology

```text
React PWA / Vercel
   │ Supabase access token
   ▼
FastAPI / Vercel ───── server-side only ─────► LLM service*
   │
   ├── intent router ──────────► capture | Ask Artha | clarify | unsupported
   ├── capture orchestration ─► validated unsaved draft ─► review ─► confirm
   ├── ledger and read models ─► atomic database functions
   └── assistant contract ─────► approved narrative and widget selection
   │
   ▼
Supabase Postgres / RLS

* Current production provider: Gemini
```

The browser signs in through Supabase and sends its short-lived access token to
FastAPI. FastAPI verifies the token and uses the authenticated database context
so RLS remains effective. LLM credentials and calls stay server-side. A
service-role key is not used in normal user request paths.

## Quick Add trust flow

Before this flow, `POST /api/v1/intents/route` classifies only the entry's
destination. A transaction continues below. A ledger question moves directly
to `/assistant`, where the exact question is submitted once and route state is
consumed. Routing failure never guesses: the original text remains editable and
the user chooses transaction or ledger question.

1. The authenticated user sends natural text to
   `POST /api/v1/drafts/parse`.
2. FastAPI loads grounded household context: current date/timezone and allowed
   account, member and category identifiers.
3. The configured LLM interprets the text into the strict capture schema.
4. Application code rejects malformed values, invented IDs, invalid dates,
   floating-point money and inconsistent splits.
5. A valid result becomes an unsaved draft in the review UI. The user reviews
   core fields plus bounded merchant/platform/subcategory/context/tag suggestions.
   Incomplete but safe results become one-question continuation cards with only
   grounded choices.
6. Only `POST /api/v1/transactions/confirm`, with an idempotency key, can invoke
   the atomic ledger write.

If step 3 or 4 fails, the exact source text is retained and the manual form
opens. No deterministic language-parser guess is promoted as production
recovery, and nothing is saved.

Production Quick Add asks the configured LLM to select from existing household
categories, then applies active household merchant rules before the server-owned
safe catalog and any grounded model suggestion.
The standalone production tag-suggestion endpoint accepts only description,
amount and direction; FastAPI loads up to 200 active, direction-eligible
categories from the authenticated household and supplies that allow-list to the
LLM. The V1 web app does not call this standalone endpoint because Quick Add
already returns its reviewed category suggestion inside the capture result.

Only reviewed bounded metadata is persisted inside the existing RLS-protected
`transactions.metadata` JSON object. Raw capture text remains browser-only and
is not sent by confirmation. The existing encrypted recovery bundle preserves
this metadata. Relational household tags and merchant/platform analytics remain
a separate planned data-model release.

## Assistant and generative UI

The assistant is read-only and LLM-powered. FastAPI first creates a bounded
financial snapshot from authenticated dashboard context: total balance,
current-month spending and income, up to 20 member balances, 5 top categories,
6 monthly cash-flow points and 8 recent transaction summaries.

From that snapshot, server code builds the exact canonical widget bundle for
each supported intent: `summary`, `spending`, `income`, `cashflow`, `shared`,
`transactions`, `clarification` and `unsupported`. The LLM selects one intent and
must copy that intent's approved narrative and widget array exactly. FastAPI
rejects any changed title, label, value, row, point, order or cardinality; React
then renders repository-owned metric, chart, table or clarification components.

The LLM cannot calculate authoritative financial values, add arbitrary numeric
prose, alter the ledger or render HTML/JavaScript. When the configured LLM is
unavailable or its output is invalid, the API returns a sanitized `503` and the
UI shows an honest error; it does not fall back to fabricated cards or an
assistant answer.
The UI may show truthful progress messages about loading ledger facts and
preparing validated widgets; it never exposes private model chain-of-thought.

## Ledger and security rules

- Money is integer paise throughout the contract and database.
- Transfers and card payments are account movements, not new spending.
- Shared cash movement and personal expense share remain separate.
- Every financial write is explicit, validated, idempotent and atomic.
- RLS is enabled on exposed household tables.
- Account, member and category references are resolved against authenticated
  household allow-lists.
- Model output is untrusted input; arbitrary model HTML or JavaScript is never
  rendered.
- Raw account/card numbers are neither required nor stored.
- Free-tier Gemini must receive sample/test data only; real financial text needs
  an appropriate paid privacy configuration.

## API boundaries

Important V1 routes include:

- `POST /api/v1/intents/route`: classify text into one bounded workflow without
  loading ledger context or writing data.
- `POST /api/v1/drafts/parse`: interpret natural language into an unsaved draft,
  or return manual-recovery context without guessing.
- `POST /api/v1/transactions/confirm`: atomically save a reviewed draft.
- `GET /api/v1/dashboard`: return server-derived balances and chart data.
- `GET /api/v1/transactions`: return searchable logical ledger activity.
- `PATCH/DELETE /api/v1/transactions/{id}`: audited correction or soft delete.
- `GET /api/v1/shared-balances`: calculate participant receivables/payables.
- `POST /api/v1/assistant/chat`: return a validated read-only narrative/widget
  response or sanitized unavailability.
- `POST /api/v1/assistant/tag-suggestion`: bounded server-grounded category API;
  it is not called by V1 web.
- Recovery export, preview and restore routes: protect client-side encrypted,
  explicit recovery operations.

## Current deployment

- PWA: Vercel Hobby project rooted at `apps/web`.
- API: separate Vercel Hobby project rooted at `apps/api`.
- Auth and ledger: the `artha-production` Supabase project with Postgres and
  RLS.
- AI: provider-neutral server boundary, currently backed by Gemini through the
  official Google SDK; the browser never receives the provider key.
- Source and CI: public GitHub repository and GitHub Actions.

Manual entry, dashboards and confirmed ledger history remain available when the
LLM is not configured. Natural-language capture and the assistant do not: Quick
Add opens manual recovery with preserved text, while assistant requests fail
closed with a sanitized error.

The checked-in Render blueprint remains an optional container-hosting fallback,
not the current production topology. Free plans have usage and privacy limits;
they must fail closed and must never silently enable billing.

Current official references: [Vercel Hobby](https://vercel.com/docs/plans/hobby),
[Vercel FastAPI](https://vercel.com/docs/frameworks/backend/fastapi),
[Vercel monorepos](https://vercel.com/docs/monorepos),
[Supabase pricing](https://supabase.com/pricing),
[Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security),
and [Ollama structured output](https://docs.ollama.com/capabilities/structured-outputs).

## Repository shape

```text
artha/
  apps/
    web/                 # React PWA
    api/                 # FastAPI application
  supabase/
    migrations/          # schema, RLS and atomic RPC functions
    tests/               # SQL contract assertions
  docs/
    assets/              # repository-owned architecture visual
    artifacts/           # versioned architecture and QA evidence
  evals/                 # sanitized model evaluation data
  .github/workflows/     # continuous integration
```

The ledger, not the model, is Artha's source of financial truth.
