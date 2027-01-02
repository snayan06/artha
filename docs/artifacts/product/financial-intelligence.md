# Financial intelligence: implementation and release plan

Extend the existing Monthly money review. A single report should answer what was
recorded, what deserves attention, and what could change. The reference HTML is a
design example, not training data or a data fixture. Never check personal example
amounts, narratives, screenshots or exports into Git.

**Written review release:** the page opens on findings, comparison, categories,
card repayments, checklist and ledger. An approved Gemini planner can compose
evidence-bound sentences about personal purchases. The application validates the
claims, inserts the real labels and figures, and links the sources. A private,
signed snapshot supports reuse by the page and monthly HTML. The table below
records the earlier pilot and remaining scope, notably publication without a visit,
email, and verified statement coverage.

| Stage | In the development copy | Gate before release |
|---|---|---|
| Owner-scoped facts | Read an inclusive date range (up to 366 days) using the existing validated India-month reports in one database snapshot. Separate purchases, repayments, income and refunds. | Run migration and cross-owner SQL acceptance in a disposable database. Support additional owner time zones before claiming them. |
| Analyst | Separate ADK run can rank facts about categories, small purchases, and the largest purchase. Only computed figures appear; invalid selections fall back to calculated facts. No raw labels, diary text or receipt IDs go to the model in this tool. | Extend discovery to comparable prior periods, verified statements, rich explanations and a bounded request for an additional breakdown. Evaluate limited history, abstention, duplicates and incorrect claims. |
| Interactive page | Month selector, date pickers, explicit Generate insights, evidence links, downloadable self-contained HTML of figures and entries. | Match the reference's Overview → Compare → Insights → Bills → Ledger order; test both colour schemes, real mobile interaction, exports and accessibility. Include the validated findings in the export. |
| Publication | Planned. Daily scheduler finds completed, unpublished local months; one revision per ledger, scope, window, source digest and calculation/prompt version. Reuse completed revisions, even if the page is reopened. | Two simultaneous runs publish once. Late corrections create a new revision with change notes. A failed replacement leaves the last good revision available. No silent restatement. |
| HTML email | The local email renderer produces HTML and plain text for a complete calendar month, with a sign-in link to the matching review. No transaction table or balances in email. It cannot send. | Wire to published reports and a verified sender. Deliver only to an opted-in, verified owner; add deduplication, retry handling and unsubscribe. Test with a dedicated mailbox before enabling a monthly schedule. |

**Accounting:** store actual statement period, closing total, payment evidence and
due date separately from estimates. Partial capture, unknown opening balances and
partial statement coverage remain unknown. Do not equate a repayment with this
month's purchases. No trends or savings claims on incomplete periods. Compare the
owner's share on both sides, and never divide by missing or zero baselines.

**Agent tool contract:** Money Chat may request the monthly totals or a date-window
summary; the read layer resolves only the signed-in user's records. Explicit
date-window chat requests currently require source-grounded ISO dates. The report
analyst takes computed facts and returns ranked keys, not executable SQL or
ledger changes. A future published revision must be identical across chat, page,
email link and export for the same snapshot. Model and mail failures are separate.
