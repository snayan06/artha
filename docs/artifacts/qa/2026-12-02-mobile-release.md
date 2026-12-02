# Mobile Money Chat acceptance — 2 December 2026

The audit contained 22 tasks. A code change, an automated check, a test on a
resized desktop and a physical-device check are different claims. **The physical
phone gate is still open.** No personal or practice ledger writes are required
to test these changes. Production read-only reports use the authorized username;
write, failure and recovery scenarios use disposable fixtures.

[Fixture results, device widths and outstanding checks for attachments, shared expenses, accounts and large histories](2026-12-02-mobile-checklist-fixtures.md).

**Additional acceptance:** A read-only sign-in reproduced the original live refund rejection (HTTP 422) and the empty “food” follow-up. A fictional receipt sent to the configured production image-preview endpoint was classified as a transaction with the exact amount (₹217); no ledger entry was created. A forced 45-second assistant stall, lost response, and offline/reconnect verified original-message retry; 200% text on 360, 390 and 1440 px verified visible review and Send. The production image check is a single sample, not an OCR accuracy benchmark.

| Task | Change / evidence | Boundary |
|---|---|---|
| T01 everyday categories | Resolve real owner category names and aliases, including common misspellings. The same December fixture returns ₹145 for food or Food & Dining. | Ambiguous or unknown wording asks, rather than inventing an empty report. |
| T02 follow-ups | ₹362 total → ₹145 food → ₹40 food last month. Only the immediately preceding report supplies context; a new topic starts fresh. | Only operation and filters are reused, not the conversation or receipt list. |
| T03 response states + refunds | Explicit incoming refund credits have their own source-linked report and a built-in button. A tracked-balance question points to Accounts & cards. | No bank connection, pending refund status, refund issuance or automatic reversal. Never count all credits as refunds or report partial totals as complete. |
| T04 privacy/status | Settings reads the two separate capability endpoints. Chat also checks this owner’s preference in this browser; Add explains its separate policy and manual option. | A failed check is unknown, not consent. No change to server permissions. |
| T05 evidence | New saved report cards persist their month, category, account, search and calculation time. Reload reproduces the same result and supporting entries. | Previously saved answers cannot gain missing information retroactively. Built-in reports are live lookups; they do not write a chat message. |
| T06 composer | The history scrolls independently of the composer/navigation. Browser fixture checks the position of an expanded supporting entry. | Desktop Chromium phone widths, not a phone keyboard. |
| T07 review | Review opens at a focused heading with amount visible; Back returns to the draft. | Tested with a long synthetic conversation. |
| T08 physical phones | **OPEN** — run iOS Safari and Android Chrome on actual hardware. | Record OS/browser, keyboard open/closed, rotation and evidence. |
| T09 manual | Manual entry has its own visible form and focus. | Back/exit does not post an entry. |
| T10 categories/errors | No alphabetical default. Missing fields have specific guidance. | Invalid amounts cannot be confirmed. |
| T11 navigation | Chat, Dashboard and Activity use a common navigation bar across screens; appearance/sign-out moved to settings. | Phone and laptop checks. |
| T12 overview | Selected-month income/spending, tracked balances, Add, pending reviews and category shares are discoverable. | Missing income is “Not recorded”; balances are across dates and not live bank balances. |
| T13 recent/drafts | Most recent conversation, dated groups, pending review filter and Jump to latest. | Draft count is scoped to the displayed messages; earlier pages can be loaded. |
| T14 visual consistency | Common mobile nav, typography, functional controls, and light/dark dashboard checks. | No claim that every possible content combination was visually inspected. |
| T15 wording | Distinguish entry descriptions from merchants, snapshots from current balances, and dates from reporting periods. | No invented bank-update timestamp. |
| T16 accessibility | Named chart values in rupees, focus and keyboard regressions. | **Open:** physical VoiceOver/TalkBack and complete contrast audit. |
| T17 retry/offline | Request cancellation, retry and reconnect testing; failed sends retain the original message. | Explicit confirmation remains necessary. |
| T18 ledger invariants | Disposable SQL contracts 002–009 and API/web tests cover confirmation, replay, adjustments, splits, corrections, reversals and isolation. | Run DB contracts in CI; no destructive tests in either everyday ledger. |
| T19 attachments | Local preview, send, removal, size/type limits and provider failure have fixture coverage. | Real camera, physical chooser and accuracy on varied receipts are separate acceptance checks. |
| T20 shared | Empty screen points to manual shared entry. Fixtures separate own share, amount paid and settlements. | No actual family transactions used. |
| T21 accounts/backup | Card creation and preserved draft, reconciliation, encrypted backup and empty-ledger restore contracts. | A disposable round-trip is not a guarantee for someone’s untested personal backup. |
| T22 scale | SQL contract 010 uses 1,002 seeded transactions across a month boundary; aggregate and the last page are checked together. | Not a production performance benchmark. |

### How to retest

1. Run `make check` at repo root, and the CI **Supabase SQL checks** job for the rollback-only database suite.
2. Browser acceptance: `scripts/tests/report-conversation.cjs` uses local Vite (see its header), isolated local fixtures and installed Playwright/Chrome. It checks ₹362 → ₹145, settings-independent history after reload and opening evidence above the composer at 360, 390 and 1440 pixels. `scripts/tests/dashboard-navigation.cjs` covers navigation and category drill-down in both themes.
3. On real iPhone Safari and Android Chrome, ask a question with the keyboard open, expand supporting entries, rotate, enlarge text, then open and exit an existing draft. Verify Send, amount, focus, latest message and navigation remain reachable. No ledger write is needed.
4. On a signed-in ledger use **Reports from your ledger → Refunds received**. Typed questions such as “Show my recorded refunds this month” use the chat assistant if enabled. Viewed totals are posted refund-labelled credits only; “When will my refund arrive?” must not supply a date or a false zero.
