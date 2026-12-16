# Money assistant: what works, and where the data goes

**Start tracking from today's balances.** Open [balance setup](https://artha-web-one.vercel.app/settings?section=balances),
choose **Paste a list**, and enter one line per account: `Everyday Bank | 1250.50`.
For a new bank use `New bank: Savings Bank | 0`. A positive card amount means money
you owe; `Rewards Card | credit 25` means the issuer owes you ₹25.
Preview the changes, then confirm. Omitted accounts aren't changed. This reconciles
the ledger, not your real bank; it doesn't record a purchase or replay an existing one.

**Start:** [Money Chat](https://artha-web-one.vercel.app/money) or the [Dashboard](https://artha-web-one.vercel.app/money/dashboard). Choose a report. Tap a supporting entry to see its receipt. Filtering the dashboard to an account, category or merchant narrows the report; it does not silently fall back to the whole household.

| Interaction | Where it runs | What happens |
| --- | --- | --- |
| What did I spend? · What came in? · Top merchants · Compare months | Artha API + your signed-in ledger; no model | Counts confirmed entries, uses integer paise and links actual sources. The comparison can drill into the category with the biggest increase. Missing history is not treated as zero spending. |
| Ask in your own words or prepare a real draft | Owner-authorized private provider, with an owner- and provider-specific preference | Interprets the submitted note/question, then selects a read, a draft or a clarification. For capture it receives the submitted text and bounded accounts/categories. It cannot commit a transaction. Off unless the owner has opted in; an approved Cloudflare pilot owner can start on and turn it off under **⋯ → Chat preferences**. |
| Read a payment or balance screenshot | Attach a JPEG or PNG, optionally type context such as “office lunch from my card”, then send. Only at this point does Artha send the resized image and your message together to the named assistant. | Check the day and choose **Prepare transaction draft**. A matching amount in the message and receipt counts once. Conflicting evidence asks for clarification; a balance is not a purchase. A separate **Save** is required to update the ledger. |

There are no fictional controls in the signed-in chat or dashboard. Developer examples are isolated evaluation fixtures, not substitutes for live answers. A model error or exhausted quota never replaces ledger evidence or saves a transaction. Bank feeds, automatic receipt imports and voice are not supported here. Crop unrelated private information before sharing an image; removing metadata does not hide text visible in the picture. Data terms follow the provider named in Chat preferences.

### Checking a screenshot of an expense list

For a list you wrote in chat or notes, attach a clear picture of **one day's rupee entries**
and send it. You do not need to type the list again. Check and correct the editable
transcription against the original, especially payee names, refunds and payment accounts.
Choose the actual date: “Today” in an old screenshot is not necessarily today.
**Compare with my ledger** sends the reviewed text through the same reconciliation as a paste.
Printed totals are cross-checks, not extra transactions. A ledger entry still needs confirmation.

If a line is cut off, the picture includes several days, or it is a bank statement rather
than a diary, paste the text or share a clearer single-day list. Sensitive identifiers
do not belong in a diary preview. An upload that fails does not save a transaction.

### Paying a credit-card bill from a screenshot

A purchase **on** a card is spending. A payment **to** the card moves money and reduces what you owe. It must not add to spending again.

For example, a bill-payment app might show “payment received” and “deposited to card” underneath one successful amount. These are two steps of **one** repayment. Attach the screenshot in Money Chat. If the bank is not on the receipt, add a caption like “paid from Maple Bank”. The receiving card is not the paying bank. Review the amount, date, destination card and funding account before confirming.

If the receipt says “UPI and wallet balance” without the breakdown, the total alone cannot establish how much left your bank. Check the payment breakdown, or specify that the whole amount was paid by your bank. A due date or pending bill is not proof of payment. No attachment by itself changes either balance.

**Two logins, two ledgers:** use email or your provisioned [username and password](https://artha-web-one.vercel.app/money?login=username). The username opens a real, private ledger, not a demo. The previous test entrance still opens the same identity. Its accounts and earlier entries stay as they are; nothing is copied, cleared or combined with the email ledger. Do not run write tests against either everyday login. Use separate disposable QA owners.

## Save a purchase in chat

Send **65 chai**. Artha shows the amount, description, category and purchase date together. If you did not say how you paid, it asks for a bank, card, wallet or cash account. When there is just one account, its name is on the Save button. **Sending and choosing an account never post an expense.** Tap **Save from [account]** to count it. **Expense saved → View receipt** shows what was recorded.

**Catching up after a trip?** Paste the purchases you remember, grouped by date if
you know it. No special command is needed. Artha compares those purchases with
posted entries; it doesn't assume the list is everything you spent. A repeated
amount isn't proof of a duplicate. If a written total differs, you'll see the
difference and the comparison. Correct the total, or choose **Add a detail** and
say to use the listed amounts. Review any possible matches before saving.

Use **Edit details** for a wrong date, category or suggested tag. Transfers and shared expenses need the fuller review. An older pending purchase opens the same way, without sending the text again. If Artha could not interpret a message, **Add transaction details** lets you finish it yourself. **Entry options → Skip this entry** hides an unwanted message without adding spending. To see it again, open **⋯ → Show skipped messages** in recent chat; it also remains in the archive when old enough.

**Paying by credit card:** a purchase goes on the card; it does not leave your bank yet. If the card isn't clear, choose a saved credit card or add one without retyping the purchase. Adding a card does not save the expense. When you later pay the card bill, record a bank-to-card transfer, not another expense.

**Reading the dashboard:** the first three income and expense transactions match the month and filters. Select **Show more entries** for more, or **All activity** for transfers and other movements too. Below them, **Bank accounts & cash** includes tracked bank, cash and wallet balances. **Credit cards** shows what is currently owed; a surplus on a different card is shown separately, never added to your cash or taken off another bill. Expand a group for individual accounts. A card’s statement and due days appear when configured, but the running balance is not the issuer’s billed statement. The monthly spending total counts your share of purchases regardless of how you paid; cards and bank payments both count once. Account balances are always current across all dates, not limited by the selected report filters.

**Starting with today's balances:** go to **Accounts & settings → Accounts & cards** to add bank accounts and cards. **Update all balances** lets you compare them on one date without deleting history. If a pending purchase is already in the card outstanding you see today, do not enter that full outstanding as the opening amount and then post the same purchase on top.

## Activate without surprises

1. **Reports:** nothing to configure. Use a signed-in, onboarded account. They do not depend on Google.
2. **Developer-only synthetic evaluations:** free-tier evaluation uses an operator-verified free project, separate from private usage. Set `ARTHA_GEMINI_API_KEY` and `ARTHA_MONEY_CHAT_GEMINI_TIER=free_verified` in the evaluation environment only. Do not put a key in a Vite variable or in Git. No automatic paid fallback.
3. **Local private free-form (optional):** on a trusted self-hosted backend with real sign-in, run [Ollama with the local qwen3:4b-instruct weights](https://ollama.com/library/qwen3:4b-instruct). Set `ARTHA_MONEY_CHAT_PRIVATE_PROVIDER=ollama_local` and `ARTHA_MONEY_CHAT_PRIVATE_OWNERS` to the exact authorized owner UUID(s). The adapter only calls the fixed loopback address; it will not call a public proxy, cloud model, or a user's laptop from Vercel. Model download and a separate local setup are required.
4. **Hosted private free-form (optional, not free):** only after an explicit billing/privacy decision, use a separately reviewed paid Google project, the owner allowlist, `ARTHA_MONEY_CHAT_PRIVATE_PROVIDER=gemini`, `ARTHA_MONEY_CHAT_GEMINI_TIER=paid_reviewed` and `ARTHA_AI_DATA_POLICY=private_approved`. A free key, demo login, or consent checkbox is never sufficient. Artha never enables billing.
5. **Cloudflare personal pilot (Workers Free):** confirm **Workers Free** in Cloudflare, then use the [Workers AI token template](https://developers.cloudflare.com/workers-ai/get-started/rest-api/) restricted to the pilot account. Set `ARTHA_CLOUDFLARE_ACCOUNT_ID`, `ARTHA_CLOUDFLARE_API_TOKEN`, and `ARTHA_CLOUDFLARE_TIER=free_verified` in the backend evaluation environment. Run the two synthetic checks below with `--provider cloudflare --hosted` before commissioning. For the API deployment only, also set `ARTHA_MONEY_CHAT_PRIVATE_PROVIDER=cloudflare` and the exact authorized owner UUID(s) in `ARTHA_MONEY_CHAT_PRIVATE_OWNERS`. No change to legacy Gemini permissions is needed. To start on for an owner who explicitly approved Cloudflare, list their UUID separately in `ARTHA_MONEY_CHAT_CLOUDFLARE_DEFAULT_ON_OWNERS`. Access alone does not imply approval. A saved Off overrides the default in that browser. Other owners/providers continue to require opt-in under **⋯ → Chat preferences**. Disable by unsetting the private provider; reports still work.

   Money Chat calls [Gemma 4 on Workers AI](https://developers.cloudflare.com/workers-ai/models/gemma-4-26b-a4b-it/) directly. No AI Gateway logging, caching, storage or fallback to Google is involved. On Workers Free the [daily allowance](https://developers.cloudflare.com/workers-ai/platform/pricing/) runs out rather than billing; the app setting records verification, it cannot change or enforce a third-party account plan. See [Cloudflare's data handling and exceptions](https://developers.cloudflare.com/workers-ai/platform/data-usage/). Before release, check one receipt-backed turn, an editable image preview and rejection for a second, non-enabled account.

Disable model use by unsetting the tier and private-provider settings and redeploying the API. The diary, manual confirmation and reports continue to work. Google's [data terms](https://aistudio.google.com/docs/terms) apply independently of the request's `store:false` flag.

## Evidence and next gate

**1 December — Cloudflare pilot.** The production API is configured for the two authorized
owners only, after verifying Workers Free. In the separate practice ledger, the deployed
image reader returned “Paid ₹217 for transport” on a generated ticket; a non-enabled login
could not use either hosted feature. The initial text planner timed out on an ordinary bus
expense. Money Chat now requests a small, schema-constrained answer without a separate
thinking pass and still validates every field server-side. A timeout never creates a
transaction. Those checks predate the username ledger’s promotion to everyday use. For new
write tests, provision separate QA owners. The approved pilot opens ready to chat; use **⋯ → Chat preferences** to turn it off.
Only an explicit confirmation changes the dashboard. [Signed-in production results and what remains untested](artifacts/qa/money-chat-2026-11-30/cloudflare-pilot.md).

- The fixed-example and free-form paths use the same turn orchestration. Only the former is bound to in-memory, immutable fictional tools. Ledger tools are always authenticated and server-owned; the model never gets credentials, SQL, a write tool or the ability to choose another owner.
- [Why direct Gemini transport and a separate real ADK eval?](artifacts/architecture/money-chat-planner-transport.md) One model decides what to do. Application code calculates the money. The optional ADK smoke test runs a real agent event loop with simulated provider responses; it is not a model benchmark.
- Run `make check` from the repo root. To inspect the synthetic eval suite with **zero** provider calls: `cd apps/api && uv run python -m artha_api.money_examples_eval`. It covers 17 cases, including Hinglish, dates, transfers, card repayments and ambiguous notes. To measure real accuracy, verify the free-project key, supply it only to that process, then run with `--hosted --free-tier-confirmed --case transfer-arrow` before running the full suite. Report exact passes and failed cases, not just whether the model returned JSON.
- **Not part of this pilot:** richer follow-up context, persistent receipt attachments and voice. Screenshot previews work now and are not an attachment store. Any future Hydrogen or local-model evaluation is separate from the active Cloudflare provider. A handful of live samples is not an accuracy benchmark.

### Repeat the free multimodal check

From `apps/api`, run `uv run python -m artha_api.money_multimodal_smoke` to list the two fixtures without a network request. With the verified free evaluation environment loaded, add `--hosted` to check Flash-Lite against (1) the exact spending total and three matching source entries and (2) an image generated in memory that should yield “Paid ₹217 for transport”. The command takes no personal text or file paths. It stops on a failed check and never changes models automatically.

On 30 November 2026 the same free key received a high-demand HTTP 503 from Hydrogen and successful text and image responses from Flash-Lite. Two passing samples establish connectivity and those two interpretations, not general accuracy, availability or permission for private data. Signed-in real-data model access and the production default were not changed.
