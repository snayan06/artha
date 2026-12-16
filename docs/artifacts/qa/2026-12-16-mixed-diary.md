# Money Chat: one list, two ways in

Paste a diary that contains purchases and a received refund, or attach a clear
screenshot of a single day's list. No instruction such as “check my ledger” is
required. Both inputs go through the same comparison before a draft can be saved.

| What you send | What Artha does |
| --- | --- |
| Text headed “Today” | Uses the original message's India date when retrying that diary row. |
| An image of a single-day list | Shows an editable transcription. Check the rows and choose their date. A screenshot taken last week can also say “Today”. |
| Nine purchases and one received refund | Totals spending across cards and banks. Prepares the refund as money coming **in** to its receiving account. |
| Account subtotals, spending total and refund total | Checks them against the itemized rows. Never saves a subtotal as another transaction. |
| A partially entered day | Compares against posted entries, not a supposed full-day bank total. Skips exact matches and flags possible matches. |
| A pending or ambiguous refund | Does not post a received refund. A pending credit is not spendable money. |
| Two different merchants for the same amount | Does not assume they are the same purchase. Review possible matches. |
| Poor image, statement, ambiguous date, unknown account or conflicting totals | Stops at the uncertainty. Review, correct or paste the original list. |

### What happens to a request?

```mermaid
flowchart TD
    T[Typed diary] --> R[Model interprets intent]
    I[Screenshot] --> V[Vision reads the list]
    V --> D[You check the text and date]
    D --> R
    R --> E[Extract entries and written totals in the same call for an itemized list]
    E --> C[API checks evidence, integer amounts, accounts and totals]
    C --> L[Read posted transactions for the relevant days]
    L --> B[Show matches, possible matches and missing drafts]
    B --> H[You check and confirm an individual draft]
    H --> P[Ledger records it once]
```

**Diagnosing a slow turn.** Expand **Request details** under a Money Chat reply
during the current session. The reference identifies one attempt, not a person
or transaction. Retrying the same message produces a new reference. Search
the API runtime logs for that reference and `money_request`: each stage records
a start and an outcome with elapsed milliseconds. The event stream can return
HTTP 200 even when the model times out: inspect the terminal event, not just
the HTTP status. If the network drops, the browser may only have the initial
reference. The server trace covers the assistant's interpretation and ledger
reads, not a later tap on **Save**. It is not a reconstruction of old incidents.

Diagnostic events contain no prompts, answers, merchant names, account IDs,
amounts, emails or images. The owner-scoped diary still stores reviewable entries.
An assistant response is not evidence of a successful save: check the receipt.

**What the assistant remembers.** A report follow-up can reuse the preceding
report's operation, month and filters. New topics do not inherit a previous
filter. A short payment-account reply can resolve a pending entry; when several
drafts could match, select one. This is not an unrestricted memory of every chat.

### Verification

Use synthetic identities, merchant names and receipts for automated checks.
Test a single bank credit against existing expenses, salary, a received refund
and a pending refund of the same amount. Test the same input twice; never use
the personal ledger as a disposable account. Test image review and model failure
separately from successful text interpretation and ledger posting.

### Observed on 16 December 2026

- Reproduced two distinct failures with fictional data: one first model call hit
  its 10-second deadline; in another run, routing consumed 13.6 seconds and the
  previous 35-second turn deadline cancelled extraction. The historical personal
  attempt had no stage trace, so its precise failure is not known.
- In an authenticated disposable household, the updated API, real Workers AI and
  hosted ledger returned ten correct drafts in 15.1 seconds. The test confirmed one
  purchase and one refund, then retried. The comparison returned exactly eight
  missing in 12.8 seconds. A same-amount salary was not counted as a refund.
- Real Gemini text interpretation of the synthetic diary passed in 10.9 seconds.
  Workers AI read the single-day synthetic image (ten rows, four totals) in
  17.6 seconds. Gemini vision timed out on this sample; no automatic provider
  switch is made.
- The exact transcription from the hosted image preview, with unfamiliar account
  names, returned nine purchases and one separate refund in 20.1 seconds. It asked
  for the missing accounts. That replay did not save transactions. These are
  individual observations, not service latency guarantees.

The [guarded text acceptance runner](../../../scripts/check_mixed_diary_hosted.py)
checks the disposable household before sending a request. The
[image probe](../../../scripts/tests/screenshot-expense-list-eval.py) builds its
own fictional image. Never commit personal screenshots or run fixture writes
against a human account.
