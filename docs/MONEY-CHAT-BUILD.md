# Money Chat: build checklist and checkpoint

**30 November 2026 · Next decision: would you use this instead of messaging yourself?**

**Current:** [Sign in to Money Chat](https://artha-web-one.vercel.app/money), or [open the fictional phone sample](https://artha-web-one.vercel.app/money-chat-preview/index.html) without an account. The signed-in release passed hosted tests with isolated accounts, real browser sign-ins and encrypted restore. See the [release evidence and remaining limits](artifacts/qa/money-chat-2026-11-30/connected-release.md). Automatic archive means no deletion. Private model selection is a separate track.

For a first connected test, record one fictional purchase, check that its total changes only after confirmation, then reload and open its receipt. To explore without saving to an account, use the separate fictional preview below. Preview entries are never copied into your ledger.

[Open the preview instructions](artifacts/ui/money-chat-pilot/README.md) · [Product brief](artifacts/product/2026-11-30-money-chat-pilot.md) · [Agent and cost decisions](artifacts/architecture/2026-11-30-money-chat-agent-contract.md)

## 1. Basic phone test — about five minutes

Use sample amounts only. For the seeded November figures below, start in a **fresh private browser window**. Returning to your usual browser keeps its existing data.

| Try this | What to look for |
| --- | --- |
| In **Money chat**, type **275 Zepto**, then **85 bhel** before finishing the first note. | Both remain separate drafts. Pick **Coral card** for Zepto. Review the category and optional tags; confirm only that note. The ₹275 now has a receipt; the ₹85 is still waiting after a reload. |
| Type **Salary received 42000 in Everyday bank**. View the dashboard, then return and confirm the draft. | Before confirmation, income does not change. After it, recorded November income rises by exactly ₹42,000, but spending does not move. Tap the income amount and trace it to the salary entry. |
| In **Dashboard**, open **Filters** and select **Food & dining** in November. Tap a merchant, then use **Ask about this view → Which merchants?** | In the untouched food sample, Pepper Table has two entries: ₹445 + ₹380 = ₹825. The unconfirmed bhel does not count. The chart and answer should lead to the same evidence. |
| Ask **What about October?** and return to the dashboard. Open **Current balances**. | The answer changes period without changing your November dashboard. Card outstanding is separate from what you spent during that period. |

With the phone keyboard open, can you still see what you are sending? Can you tell a draft from a saved entry without reading instructions? Note the *one point you would abandon this for your old chat*. That is more useful than a general thumbs-up. No need to send us your financial details.

## 2. Build board — in delivery order

| Stage | Status | Work and exit check |
| --- | --- | --- |
| 1. Fictional diary | Built locally | Two main destinations: capture in chat, inspect in Dashboard. Sample purchases and income, pending drafts, receipts, per-browser history, scoped charts and saved questions. No real user identity, live model or external ledger. |
| 2. Owner walkthrough | **Next: your basic test** | Run the four steps above on a physical phone. Record confusing copy, missed taps or wrong expectations; fix and retest the highest-friction step. Browser-width checks do not replace this. |
| 3. Connected vertical slice | Engineering, not in this preview | Reuse Artha sign-in and ledger services. Connect an owner’s private drafts, confirmed entries, receipts and dashboard. One fictional user can add a note on a phone, confirm once, and see the same entry on a second device; a returning user is not onboarded again. |
| 4. Assistant with evidence | Engineering, not in this preview | Send the question and visible filter scope to a bounded read-only tool. Stream progress, ask one question when meaning changes, distinguish general education from private queries, and link personal figures to the exact entries. Test provider failure without losing a draft, inventing an answer or saving anything. |
| 5. Release gate | **Before real account setup** | Pass the acceptance checks below on the actual deployment with two disposable users. Record date, revision and results, not just a green build. |
| 6. Your setup and seven-day diary | After sign-off | Choose your tracking start date. Add payment account/card nicknames (no bank login); choose expense-only capture or set dated posted balances and outstanding card amounts. Unknown balances stay unknown. Confirm the opening snapshot and try a week before importing old history. |

### Acceptance checks for using your own account

- [ ] Sign in, close the browser, reopen and switch devices: the same private ledger returns; sign-out removes access and switching users shows no previous user's drafts.
- [ ] Confirm a purchase, salary, transfer and card repayment. Drop a confirmation response and retry: exactly one entry and receipt; no draft, transfer or card repayment counted as spending.
- [ ] Compare dashboard totals and evidence against known fixtures, including a filtered question, missing income, and a month with no matches. A read-only question never alters the ledger.
- [ ] Check another signed-in user cannot see the first user's entries, chat, search results, attachments or answer evidence. Verify private content is absent from telemetry; agree on chat retention and model use before sending private data.
- [ ] Restore an encrypted backup into a fresh test ledger; reconcile totals and verify recovery on the deployed domain. Check dependency alerts, provider limits and failure handling before sign-off.

**Parked:** voice notes, real screenshot reading, bank feeds, investment tracking, multi-person permissions and proactive recommendations. A sample attachment is not an upload integration. Initial tests should answer whether the daily habit is worth building before expanding it.

## Handoff

**Latest local checkpoint:** [Browser walkthrough and screenshots](artifacts/qa/money-chat-2026-11-30/README.md) passed for four simulated widths, both themes and both entry points. Confirmed salary raises income and the receiving account, not spending. The next untested step is your five-minute walkthrough on a physical phone.

**Owner:** use only fictional notes in the preview and tell us where the flow breaks. **Engineering:** record fresh browser checks with the [pilot evidence](artifacts/qa/money-chat-2026-11-30/README.md), then integrate the first signed-in flow and exercise it end-to-end. Neither the older Artha deployment nor this standalone preview proves the connected Money Chat build is ready for personal data.
