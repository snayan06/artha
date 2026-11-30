# Money Chat: deployment and acceptance checkpoint

## What can I try?

- **Hosted now:** [fictional Money Chat](https://artha-web-one.vercel.app/money-chat-preview/index.html). This is only four static assets. It needs no login, makes no inference calls, and saves only in this browser. Never enter real financial notes here.
- **Connected candidate:** in the React/FastAPI app, the signed-in paths are `/money` and `/money/dashboard`. Keep `VITE_MONEY_CHAT_ENABLED` off until final-domain acceptance. The classic dashboard stays accessible; none of the fictional preview's records migrate.
- **Do not set up a private account on this candidate yet.** A successful web build or a Vercel preview is not evidence that the production database was migrated. The local CLI is linked to a different project; the saved management credential returned HTTP 401. No production database write was attempted.

## Built and checked

| Journey | Evidence | Still required |
| --- | --- | --- |
| Open a link without the Mac | PR [#61](https://github.com/snayan06/artha/pull/61), main `fca7eb2`, Vercel production. The public fictional URL passed the full Chrome walkthrough at 320, 390, 768 and 1440 px, light and dark. | Physical-phone keyboard and owner feedback. |
| Capture, review and confirm | Connected React screen, independent owner-scoped notes, version-checked edits and atomic transaction/receipt. On synthetic local HTTP fixtures: send, keep a draft, return, select a bank, confirm, open the receipt and filter the dashboard. | Two real disposable sign-ins, phone-to-laptop reopen, lost-response retry, and fresh-user onboarding on the final origin. |
| Find old notes and explain a total | Resolved notes move out of Recent after 30 days, not out of the database. Unfinished notes remain visible. Searchable archive, source receipts, full scoped aggregates and India-time date boundaries. SQL fixture includes over 1,000 rows. | Reconcile a final-domain fixture and check owner isolation with two identities. |
| Run an assistant | An authenticated bounded tool stream and disabled-by-default experimental adapter are present. Tests use synthetic model responses. Legacy intent routing is also subject to the private-data policy. | The owner moved model selection to a separate research chat. No provider is promoted or authorized for real data by this release; live inference evaluation and free-quota checks remain. |
| Recover data | Backward-compatible backup v2 includes diary, archive, drafts, entries and receipt links. SQL checks cover atomic restore and remapping. The optional one-owner Drive job encrypts before upload, checks the returned checksum and reports the last verified success. | [One-time Drive connection](../../../DRIVE-BACKUP-SETUP.md), a real encrypted upload and an empty-account restore drill. No external transfer was used for these tests. |

## Deployment order and rollback

1. Obtain valid management access to the exact project identified in the deployed web configuration. At this checkpoint it was `vggvufukkkirlwxqkjhz`. Do not reuse a different project's existing CLI link. Confirm migrations and hosted RPC availability before changing the app.
2. Apply the four additive November migrations in order: private diary, full-scope overview, recovery v2, then narrowly scoped backup permission. Keep original ledger, login and recovery v1 in place. Run all rollback-only SQL contracts against disposable Supabase; run isolation and recovery checks on the authorized target as described in the release runbook.
3. Deploy the tested API and web revisions behind the default-home flag. Verify signed-in `/money` first. With two disposable owners confirm persistence, authorization, chart totals, idempotency, and backup/restore. Never send fixtures containing personal data to a model.
4. Enable the default home only after gates pass. Roll back by disabling the new home, disabling the assistant/Drive jobs as applicable, and restoring the last compatible web/API releases. Do not downgrade the schema or delete notes.
