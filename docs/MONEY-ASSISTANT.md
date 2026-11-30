# Money assistant: what works, and where the data goes

**Start:** [Money Chat](https://artha-web-one.vercel.app/money) or the [Dashboard](https://artha-web-one.vercel.app/money/dashboard). Choose a report. Tap a supporting entry to see its receipt. Filtering the dashboard to an account, category or merchant narrows the report; it does not silently fall back to the whole household.

| Interaction | Where it runs | What happens |
| --- | --- | --- |
| What did I spend? · What came in? · Top merchants · Compare months | Artha API + your signed-in ledger; no model | Counts confirmed entries, uses integer paise and links actual sources. The comparison can drill into the category with the biggest increase. Missing history is not treated as zero spending. |
| Try a Gemini example | Gemini 4 Hydrogen, **only** on an operator-verified free project | Only an ID for one of four fixed, fictional examples is accepted. No typed text, household, filters, account identifiers or uploaded receipts are sent. The model can prepare a fictional transfer or ask for clarification. The example has no confirm button. |
| Ask in your own words or prepare a real draft | Owner-authorized private provider, plus user opt-in on that screen | Interprets one note/question, then selects a bounded read, a draft or clarification. For capture it receives the submitted text and bounded accounts/categories. The assistant cannot commit a transaction; confirmation remains separate. Off by default. |

Examples are not diary entries. A ₹25,000 self-transfer from ICICI to HDFC must keep the direction and cannot count as spending. A model error, exhausted quota or uncertain interpretation must never replace real evidence or save a transaction. This release does not read bank feeds or ingest receipt photos or voice.

## Activate without surprises

1. **Reports:** nothing to configure. Use a signed-in, onboarded account. They do not depend on Google.
2. **Fictional Gemini:** use [Google AI Studio](https://aistudio.google.com/apikey) to confirm a free project without billing. Verify the selected project's [rate limits](https://aistudio.google.com/rate-limit). Only in the API environment, set `ARTHA_GEMINI_API_KEY` and `ARTHA_MONEY_CHAT_GEMINI_TIER=free_verified`. Redeploy the API. Do not put a key in a Vite variable or in Git. No automatic paid fallback. Up to three model requests per turn; immutable successful examples may be reused for an hour per worker. Errors are not converted to sample answers.
3. **Local private free-form (optional):** on a trusted self-hosted backend with real sign-in, run [Ollama with the local qwen3:4b-instruct weights](https://ollama.com/library/qwen3:4b-instruct). Set `ARTHA_MONEY_CHAT_PRIVATE_PROVIDER=ollama_local` and `ARTHA_MONEY_CHAT_PRIVATE_OWNERS` to the exact authorized owner UUID(s). The adapter only calls the fixed loopback address; it will not call a public proxy, cloud model, or a user's laptop from Vercel. Model download and a separate local setup are required.
4. **Hosted private free-form (optional, not free):** only after an explicit billing/privacy decision, use a separately reviewed paid Google project, the owner allowlist, `ARTHA_MONEY_CHAT_PRIVATE_PROVIDER=gemini`, `ARTHA_MONEY_CHAT_GEMINI_TIER=paid_reviewed` and `ARTHA_AI_DATA_POLICY=private_approved`. A free key, demo login, or consent checkbox is never sufficient. Artha never enables billing.

Disable model use by unsetting the tier and private-provider settings and redeploying the API. The diary, manual confirmation and reports continue to work. Google's [data terms](https://aistudio.google.com/docs/terms) apply independently of the request's `store:false` flag.

## Evidence and next gate

- The fixed-example and free-form paths use the same turn orchestration. Only the former is bound to in-memory, immutable fictional tools. Ledger tools are always authenticated and server-owned; the model never gets credentials, SQL, a write tool or the ability to choose another owner.
- [Why direct Gemini transport and a separate real ADK eval?](artifacts/architecture/money-chat-planner-transport.md) One model decides what to do. Application code calculates the money. The optional ADK smoke test runs a real agent event loop with simulated provider responses; it is not a model benchmark.
- Run `make check` from the repo root. To inspect the synthetic eval suite with **zero** provider calls: `cd apps/api && uv run python -m artha_api.money_examples_eval`. It covers 17 cases, including Hinglish, dates, transfers, card repayments and ambiguous notes. To measure real accuracy, verify the free-project key, supply it only to that process, then run with `--hosted --free-tier-confirmed --case transfer-arrow` before running the full suite. Report exact passes and failed cases, not just whether the model returned JSON.
- **Remaining:** live Hydrogen evaluation and quota confirmation on the chosen project; real local inference if that option is selected; richer follow-up context, receipt images and voice. Until a live provider passes, don't label demonstrations or offline tests as measured model performance.
