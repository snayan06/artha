# Monthly money review

**Job:** “When a month ends, let me see where my money went and inspect the
purchases behind the totals.” The report is private to the signed-in ledger
owner. It is an in-app view, not an email, chat reminder, AI estimate or bank statement.

[Open the standalone design sample](../ui/monthly-review-sample.html) in a browser.
All figures in the sample are invented; the authenticated app reads the owner's ledger.

## Reading order

1. Choose an India calendar month. Distinguish the ongoing month from a complete one.
2. Read **recorded spending**: the owner's share of posted purchases, regardless of
   whether a bank account or a card paid. A refund is shown separately.
3. Compare spending with actual income received. Expected salary, opening balances
   and credit limits are not income. Do not announce a surplus or savings rate
   based on an incomplete ledger.
4. Read purchases grouped by category, with date, description, payment source
   and amount. Category subtotals should reconcile to recorded spending.
5. Read other posted activity separately. A card payment moves money from bank
   to card; it is not a second purchase. Do not count both transfer legs twice.

An empty ledger period means **no recorded activity**. A data error is not an
empty month. Revising a transaction can change a historical report: the app
shows the current ledger, not a snapshot of an email or an official statement.

## Acceptance checks

- Only the signed-in owner can open their report; no user selector, arbitrary
  recipient, public report link or report payload in analytics.
- Verify boundaries at midnight India time, including December/January; distinguish
   personal share from total paid and recorded refunds from pending refunds.
   An incoming entry labelled as a pending refund stays visible for review,
   outside both received-income and received-refund totals.
- Test bank and credit purchases, an ordinary transfer, a card payment and an
  empty category/month. None of the read actions may mutate transactions.
- A narrow screen must show totals and readable transaction rows without horizontal
  scrolling. The grouped list must make sense without a chart.

**Not now:** email delivery and automatic budgeting. After there is usable
history, the owner can plan each month's income and limit separately from the actuals.
