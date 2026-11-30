# Money Chat: the expense diary you actually open

**Product brief · 30 November 2026 · Design for review, not a release announcement**

One owner, a phone, and a purchase they will otherwise forget. **The first job is to remember what happened.** Account reconciliation is a second job; financial advice is not the job. The benchmark is a note sent to oneself, not another finance dashboard.

[Try the offline concept](../ui/money-chat-pilot/index.html) · [Chat interface comparison](2026-11-30-money-chat-options.md) · [Agent and cost decisions](../architecture/2026-11-30-money-chat-agent-contract.md)

## What a good Tuesday looks like

On the way home, type **“275 Zepto”**. Artha proposes *₹275 · Zepto · Groceries*, with removable tags such as *delivery*. If the payment account is missing, the draft offers account buttons. You can type the next purchase immediately. Later, choose the card and confirm; a receipt opens the exact entry. A tag is never homework.

At night, open **Dashboard → November → Food & dining** and ask **“Which merchants?”** right there, without retyping filters. In the untouched fictional ledger the answer is **₹1,210 across four expenses**, including **₹825 at Pepper Table**. Tap that evidence to check the entries. **“What about October?”** changes the month, not the meaning of food. The two October entries total **₹820**. The dashboard should still be where you left it.

At statement time, paying a card bill is *not another purchase*. A difference between Artha and the statement starts a check, not a silent change to last month's lunch.

## Who this is for, and what we actually know

- Primary user: one person in India recording their own INR purchases across bank, credit card, cash and wallet. Friends and family can be part of a split; adding another person's identity or ledger is not necessary for this test.
- Existing behaviour: short amount-plus-description messages, late entries, multiple payment sources, and questions about where money went. The previous [redacted product validation](2026-10-22-real-statement-product-validation.md) found that bank movement alone cannot answer personal-spending questions. The original private material is not part of this pilot.
- Hypothesis: making accounts selectable and suggesting a category and optional tags will preserve the speed of a self-chat while making later answers useful. We have **not** measured that habit, the real-world tagging accuracy, or owner preference for this design.
- Success is voluntary use. A beautiful demo that the owner abandons for self-chat after two days is a product failure even if every automated test passes.

## Scope by job

| Job | First useful behaviour | What must never happen |
| --- | --- | --- |
| Start in under a minute | Open a mobile link. Offer **Track expenses** or **Set up balances**. Expense-first needs a nickname for the payment source when used, not four opening balances. | Show an invented zero balance or require bank credentials. Unknown opening balance means **balance not set**. |
| Capture on the move | Amount, merchant or description, purchase date (India time), suggested category. Offer the missing payment account once. Let multiple drafts wait independently. | An unanswered question blocks the next note, or a draft changes spending. |
| Find it later | One main category; multiple optional tags; merchant distinct from platform and payment account. Case-insensitive search; edit before save. | Assume all marketplace purchases are groceries. A correction applies to this entry; offer a future rule separately, never rewrite history silently. |
| Understand the dashboard | Ask inline using period, category, account and search. State the scope and whether the answer means personal spending, money paid out, or card outstanding. Link the exact rows. | Answer a filtered question with a whole-ledger number, read the visible page as if complete, or interpret missing data as zero spend. |
| Learn a finance concept | Answer a basic definition without reading the ledger. “What is available credit?” differs from “What is **my** available credit?” | Open private data for a definition, invent a missing card limit, or turn an affordability question into a confident instruction. |
| Reconcile deliberately | Optional dated opening snapshot, then compare posted balance/outstanding with calculated balance. Present a discrepancy and any adjustment before confirmation. | Treat a balance screenshot as income, spending or an authoritative automatic overwrite. |

**Sequence:** (1) test the diary and inline dashboard companion with fictional data; (2) connect authenticated history, source-linked entries and safe retries; (3) accept card repayments, transfers, refunds, shared outlay versus personal share, and corrections before claiming full personal-spending accuracy; (4) reconcile one statement cycle. Voice, bulk import, brokerage tracking, ambient bank sync, proactive nudges and a full family workspace stay out until this works. Existing Artha capabilities are reuse candidates, not proof they work through the new chat.

## When Artha should ask, and when it should stay out of the way

| What you type | Best response | Why |
| --- | --- | --- |
| “85 bhel yesterday, cash” | Show an editable draft dated yesterday in India, with the cash source and snack tag. | Nothing material needs clarification. |
| “Paid 600 for dinner, split equally with a friend” | Ask which account paid if absent. At review show **₹600 paid · ₹300 my share · ₹300 owed to me** when the payer is the owner. | Account movement and personal spend answer different questions. |
| “700 to R” | “Was this a purchase, a repayment, or a transfer?” Keep the note and permit **Later**. | A person's name doesn't reveal the purpose. |
| “How much went out?” on a card-filtered dashboard | If meaning is unclear, ask **Purchases on this card** or **Payments to this card**. Keep the other filters. | A precise number for the wrong question is still wrong. |
| “What is a refund?” | A short general explanation; no ledger lookup. A subsequent “Did I get one?” is a new, personal lookup. | Education and private analytics have different permissions. |
| “Can I spend ₹8,000 this weekend?” | If future bills, usable balances or commitments are unknown, say what is missing. Offer recorded spending instead. | Capture history alone does not establish affordability. |
| “Paid my card bill” after a purchase | Confirm the two accounts and amount; link movements and do not add spending. | The purchase and its repayment aren't two purchases. |

**Interaction rule:** use the current view first, ask one short question only when its answer changes the result, and offer choices plus a way to type. A question never becomes a write. On failure, keep the note; after a lost confirmation response, check for its receipt before offering a retry. Never say “Saved” because an animation finished.

## Two destinations, with saved questions one level deeper

- **Money Chat** is the default. Continuous, date-grouped notes and receipts. Enter sends. Tags are useful quietly: searchable, removable, never front and centre. A future home-screen shortcut should reopen capture, not a marketing page.
- **Dashboard** is the index of confirmed activity. Compare recorded income and spending for the selected period; tap either for the source entries. Filter to a spending category for a merchant breakdown. **Current balances** is separate: it shows today's bank, cash, wallet and card outstanding, not a filtered period total. Inline **Ask about this view** starts with the visible filters and stays beside the entries on a laptop or under an expandable control on a phone.
- **Explore** is optional space for a longer, saved question. Enter with a snapshot of dashboard filters; distinguish the question's updated time range from the starting view. Back restores the original filters. Store receipts and references as durable facts; raw chat/evaluation retention needs a separate, visible choice.
- **Visual direction:** warm paper, dark ink, forest for actions/confirmed, amber for needs-review; dark mode uses charcoal surfaces and pale sage. Use labels as well as colour. Prefer one number, one explanation and the entries behind it to a wall of charts. No gradients, financial health scores or exposed agent jargon.

## How to decide if this is easier

**Round 1 · ten-minute prototype review.** On a real phone, with fictional inputs only: (a) log two notes before resolving the first; (b) reopen and finish the remaining draft; (c) try a receipt and a card balance; (d) filter the dashboard and follow an answer to its source. No coaching. Record where the owner pauses, what they thought was saved and what they'd remove. A browser-width test is not a substitute for this.

**Round 2 · seven-day diary trial, after integration gates.** Start with three matched fictional tasks in the old self-chat and in Artha; alternate order to reduce learning bias. Across seven days, keep an independent, local checklist of 21 intended events, including cash, a backdated entry, card purchase/payment, share, correction, duplicate retry and a day with no entries. Use fictional data or an approved manual private path. Time from opening capture to acknowledgement; separately time review to receipt. Count abandoned drafts as incomplete, not fast captures.

| Decision signal | Proposed threshold, not a result |
| --- | --- |
| Habit & friction | At least 19 of 21 intended events recorded on the same day; median ordinary capture-to-receipt ≤20 seconds. Compare with the owner's baseline, including review time. |
| Suggestions help rather than annoy | Record suggested, accepted, corrected and missing categories/tags separately. Do not count absent tags as correct predictions. Review every wrong type/amount/account. |
| Trust | Zero silent or duplicate saves; weekly personal total matches the independent checklist exactly. Owner can distinguish a draft, an entry and incomplete coverage without prompting. |
| Answers | Exact period, scope, paise and evidence set for all scripted questions. One clarification is preferable to any wrong answer. |
| Adoption decision | Ask on day seven: “Tomorrow, would you open Artha or your old chat? Show me why.” If the old chat wins, reduce friction before adding agent features. |

**Before real data:** sign-in survives reopen; owner isolation and confirmation retries pass; returning users never repeat setup; history/export/deletion are defined; provider consent and no-payload telemetry are verified; private backups work. Receipts and card images need redaction, duplicate checks and a deletion policy before real upload. No bank feed, automatic debit, background financial action or unbounded model access in this pilot.

## Portfolio story, without turning the product into a demo

Show one fictional purchase, one ambiguous question and one verifiable answer in under two minutes. Then open the engineering evidence: which tool the agent selected, what it was allowed to read, why it asked rather than guessed, and the tests that catch a wrong result. Show a failure case as well as a success. Publish aggregate accuracy, latency, cost and baseline differences **after** measurement. Until then say “designed and prototyped,” not “deployed an autonomous finance agent.”

**Design precedents:** [Actual's transfer model](https://actualbudget.org/docs/transactions/transfers/) illustrates why a transfer's two sides belong together; [its import matching](https://actualbudget.org/docs/transactions/importing/) illustrates why a later statement shouldn't duplicate a note. Artha's product decision is to expose uncertainty and evidence, not replicate another app's register.
