# Review a purchase list and find its receipts

Paste a list into Money Chat. For example: “4 May: tea ₹18 from Birch, fuel ₹275 on Cedar CC,
parking ₹32 on Cedar CC.” The assistant can propose purchases; it does not post them.
If you asked only for a comparison, the result stays read-only.

## What the owner sees

1. Open **Review purchases together** from a newly prepared list. The original ledger check
   describes the initial comparison; the counts below it describe the current drafts.
2. Select individual ready purchases, or select all ready purchases. The confirmation button
   displays their exact total. An unknown account, uncertain category, possible repeat,
   refund or edited purchase stays available for individual review.
3. Confirm the selection. Each purchase is checked again and saved individually. A receipt
   from another device satisfies that draft. If the connection stops, some purchases may
   already be saved. Refresh the review, check receipts and select the remainder.
4. Use **View in Activity** on a saved purchase. Activity groups the visible transactions by
   their purchase date in India, newest date first. Search, date and account filters narrow the
   list; older pages can extend a day. “Shown” is not the total for an incomplete day.

The comparison can show a similar entry in the **ledger** or another line in **this list**.
Where available it identifies the label, account, amount, date and time. “Time not recorded”
does not mean midnight. The owner decides whether two similar payments are actually one.
Clear parking or fuel purchases can use a matching catalogue category. An explicitly supplied
category takes priority.

## Verification and limits

- Regression coverage: purchase-time and India-day boundaries; paging and filters; ledger versus
  list evidence; check-only wording; an unpaid draft with no category or account; receipts from
  another device; lost responses and retry without a second save. No live personal data is a fixture.
- Real hosted model with a disposable household, through the candidate API: a ten-line mixed
  diary produced nine purchases totalling ₹150 and a separate ₹155 refund; no ledger writes.
  This is one observed sample, not an accuracy or availability guarantee.
- Rendered checks used fictional records. Native macOS WebKit at 390 × 844 and
  1440 × 900 displayed three draft rows, allowed two selections (₹127), and produced
  two simulated receipts. The possible repeat stayed held. Desktop Safari separately
  displayed the candidate's dated Activity groups. Phone-sized WebKit is not a physical phone.
- Group approval is **not** one database transaction. Each diary row has its own version and
  receipt. Separate, unrelated messages saved simultaneously are not guaranteed to be the same
  payment merely because their fields match. Old lists without a retained plan still work
  through their original individual review cards.
- No change to model hosting, account balances, device permissions or external assistant access.
