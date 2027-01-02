# Artha project checkpoint

Monthly intelligence: [current pilot vs pending release work](artifacts/product/financial-intelligence.md).
Date-range reporting shipped in PR #96. The written review release adds automatic
on-open analysis and owner-isolated report snapshots. Email and scheduling remain off.
The [request walkthrough and tool inventory](system-architecture.md#how-a-money-request-works)
distinguishes the existing app from the pilot. A monthly email can now be rendered
as HTML and plain text locally; no delivery provider has been verified for reports.

## Local pilot: Gemini and Google ADK for Money Chat (not deployed)

The personal Gemini stream now runs through a request-scoped ADK agent. Artha's
existing Gemini transport still requests stateless structured output; ADK session
events do not contain the original financial text or model output. The receipt and
caption preview also uses that runtime in Gemini mode. The production allow-list,
data-policy checks, and explicit confirmation for writes are unchanged.

New outcomes distinguish a failed payment, an unresolved payment, and an uncertain
Artha save. An uncertain save does not retry a financial write. A new read-only
monthly tool uses the existing verified report; it refuses to silently broaden a
filtered view. Gemini chooses the action; the model does not calculate the ledger.

Pilot evidence: real Gemini inference classified a fictional decline correctly and
the local agent returned no draft and accessed no ledger. Staging still has to prove
short account replies are routed with their pending task, bank balances can be
prepared from screenshots, statement PDFs can be compared with source evidence,
retries reopen the original receipt, and financial entries never cross owners.
These are not shipped capabilities. Do not infer production readiness from this pilot.

Latest handoff: grouped purchase review and dated Activity

Newly prepared purchase lists keep their original review after reload. Open **Review
purchases together**, select the ready purchases and confirm the displayed count and
total. Nothing is selected on opening. A fresh check can still hold a possible repeat;
you can inspect each saved receipt in Activity. There is no all-or-nothing batch write.
Activity groups rows by the India transaction date. [Release scope, recovery and
verification](artifacts/qa/purchase-list-review.md). No model hosting or ledger migration
is required for this change.

**Reviewing a pasted list:** Each row can have its own date, account and optional
India time. No total or special command is needed. The model reads the list; the
server checks each amount and date against the source, then reads only the
owner's posted payments on those dates. Exact matches use one receipt each.
A repeated row with no distinguishing time gets a visible skip-or-save choice.
Different times can represent separate visits. Confirming a timed draft keeps
the supplied time; an omitted time is never treated as evidence of a second visit.
Pasting a list alone cannot change a balance.

**Mixed diary and request diagnostics:** Text and a reviewed single-day screenshot
feed one list comparison. Credits stay out of spending, printed totals are not
extra rows, and a retry of a saved relative-date message uses its original IST date.
See [what the assistant checks, remembers and records](artifacts/qa/2026-12-16-mixed-diary.md)
for the review path, request timeline and verification boundary.

**Category display:** Activity, capture and edit forms, Money Chat drafts, the dashboard
and monthly review share a case-insensitive emoji map. Icons are presentation only:
stored category names, filters, search, model inputs and historical records stay unchanged.

**Partial recall:** Money Chat's model can interpret a single message containing several
dated groups and trailing account totals. A discrepancy now produces an explanation **and**
a ledger comparison, not an estimate of unrecorded spending. The agent has no write tool.
The [behavior and QA record](artifacts/qa/2026-12-14-expense-list.md) distinguishes hosted
model tests, browser tests and real-ledger access.

**Follow-up regression:** A plain pasted day report could be routed to the short-batch
tool, which cannot represent its last rows. The candidate passes the full request to
the reconciliation model in that case. A comparison remains read-only; review cards
still need explicit confirmation. [Test contract](artifacts/qa/2026-12-14-expense-list.md).

**Money Chat change:** A dated expense list can now be compared with the signed-in
ledger before preparing drafts. The model interprets the request; the API verifies
the amounts, reported totals and posted matches. A comparison alone creates no
transaction drafts. A request to add offers unmatched purchases for individual
confirmation and marks uncertain matches. [Behavior and acceptance evidence](artifacts/qa/2026-12-14-expense-list.md).

**Live:** [Money Chat #87](https://github.com/snayan06/artha/pull/87) shipped on main at
`23ed800`. The web and API production deployments both succeeded. In [Money Chat](https://artha-web-one.vercel.app/money),
two disposable owners verified account isolation; at phone and laptop widths, a card reply updated the
original draft and “Same payment” kept the ledger count and spend unchanged after reload.
[Practice and production evidence](artifacts/qa/2026-12-08-money-chat-practice.md#production-verification).
These owners do not have private-model access on production; 19/19 real-model scenarios
passed before deployment. A physical Android check and Windows development dependency update remain open.

**Card-bill screenshot follow-up:** A fictional issuer receipt reproduced two faults on the
previous production version: an ordinary bank caption was called a mismatch, and removing
the caption turned the same repayment into spending. The screenshot release distinguishes
the receiving card from the funding bank, treats settlement milestones as one payment and
asks about an unresolved wallet contribution before preparing any transfers.
See [the card-payment workflow](MONEY-ASSISTANT.md#paying-a-credit-card-bill-from-a-screenshot)
and the generated card-timeline cases in the multimodal smoke suite. No real receipt is a fixture.

**Delivery sequence:** Daily transactions and correct payment sources come first.
[Shorthand release #83](https://github.com/snayan06/artha/pull/83) is on production main;
web and API deployments, CI, CodeQL and a signed-in model check all passed. The new
[monthly budget backlog](TASKS.md#next-after-daily-tracking-monthly-budgets) is a later
sprint, not a live feature. Expected salary belongs to a plan, not to the ledger until received.

**Daily tracking release:** [#84](https://github.com/snayan06/artha/pull/84) merged
to main. Both production deployments and main CI/CodeQL passed. The dashboard lists
transactions before separate bank/cash and credit-card balances; a current card balance
is not a billed statement. The live signed-in account-position check and private
usage-counter installation check passed. Usage reports contain only fixed action counts.

**Monthly review release:** [#85](https://github.com/snayan06/artha/pull/85) is on production
main; both deployments, signed-in report access, private cache headers and denial of
signed-out access passed. Reports belong to the signed-in Artha dashboard. No email
provider, subscription, email schedule, or chat reminder is part of this release.
See [the monthly review brief](artifacts/product/monthly-money-review.md) before changing this choice.

**Money Chat capture:** [Model-first shorthand and purchase lists](artifacts/qa/money-chat-shorthand.md).
The planner sees the complete message before choosing a report, one draft or a batch. A draft
is not a ledger entry. The personal audit is private, outside Git; no historical purchases
were re-posted or changed. Release checks passed locally (443 web tests, 653 API tests);
the hosted model passed the fictional shorthand replay. A Chrome fixture at 390px and 1440px
verified that explicitly saving one of five drafts leaves four unsaved after reload. See
[release #83, deployment checks and signed-in smoke results](https://github.com/snayan06/artha/pull/83)
for hosted status. The browser fixture is not a physical-device test.

**Email sign-in:** The hosted default sends links. After requesting an email the UI now offers link instructions, with code entry available if the email contains one. Do not announce live numeric delivery until the sender, both hosted templates and an actual inbox sign-in pass the [rollout check](DEPLOYMENT.md#email-codes-without-breaking-existing-sign-in-links).

**Session recovery and history:** The full-page “Retry connection” was reproduced with a browser-local disruption to the signed-in setup read. An open page now rechecks temporary failures with backoff and wakes on reconnect/return; access denials do not retry automatically. Only the data needed on the current route blocks startup. Chat/archive show India send times; Activity details distinguish transaction day and ledger creation time when supplied. The web client can verify email codes; hosted email delivery requires the separate [template rollout and inbox check](DEPLOYMENT.md#email-codes-without-breaking-existing-sign-in-links). [Acceptance notes](artifacts/qa/2026-12-02-opening-artha.md).

**Phone dashboard and capture:** Monthly totals and the spending breakdown come before all-date account balances. Individual balances expand on demand on mobile. The installed app uses the Artha “A”, opens Money Chat, and allows rotation. Message delivery includes session lookup in its time limit, keeps the original message for retry, and won't let an old history response hide a just-sent message. This covers reproducible client failures, not a retrospective diagnosis of a specific phone. [Checks and limits](artifacts/qa/2026-12-02-phone-dashboard-capture.md).

**Mobile/refunds:** [#78](https://github.com/snayan06/artha/pull/78) merged and deployed. Verified username sign-in, a spending → food follow-up, posted-refund lookup, and refusal to guess a pending refund date against production. A Chrome phone-sized and laptop session opened the real dashboard report without writing anything. [Acceptance register and remaining gates](artifacts/qa/2026-12-02-mobile-release.md).

**Mobile follow-up:** Image previews allow on-device inspection of the original and a date check; capped Activity searches label the subtotal and scope. A private file was restored between disposable owners; this now runs in CI. Screen contrast and keyboard regressions were tested with fixtures. Still need actual Android Chrome/TalkBack and iPhone Safari/VoiceOver before calling the app mobile-ready. No ledger migration or owner data change.

**Balance update hotfix:** Single-account and bulk reconciliation no longer send a future
noon timestamp for the current India date. The database's future-date guard is unchanged.
Regression coverage includes the minute after midnight, a previous date and invalid dates.
No migration, balance change or replay of a purchase is part of this code release.

**Pilot setup:** Balance setup also accepts pasted account rows with preview, explicit
new banks, exact paise, and retry of unfinished rows. No database migration is required.

This is the first document to read when starting or resuming Artha work. It is
the concise handoff between the user and Codex. Use the
[sprint board](SPRINT-BOARD.md) for ordered sprint execution and
[task list](TASKS.md) for the complete backlog.

**Resume first:** [Connected release ledger and exact next steps](artifacts/qa/money-chat-2026-11-30/connected-release.md) · [signed-in phone test](https://artha-web-one.vercel.app/money). In PR #62 all four November migrations reached the correct production project. Isolated owners, exact receipts and encrypted restore passed on the live services. Do not infer a Drive connection or permission for real-data AI from those results.

## How to maintain this checkpoint

**Current handoff — everyday accounts and cards:** The provisioned username opens the same private, persistent ledger; it is no longer a disposable test identity. Keep both everyday owners out of write tests. Do not clean, combine or seed their accounts. An explicit credit-card purchase keeps its pending amount and asks for a saved card or lets the owner add one in chat. An absent card is never replaced by the sole bank. Creating a card and confirming the purchase are separate actions. Dashboard → Current balances → Manage accounts & cards opens setup. Single and bulk balance updates distinguish money owed from a credit in the owner's favor. The repeatable phone/laptop acceptance case uses fictional amounts; perform only read-only checks in the owner workspace. [User guide](MONEY-ASSISTANT.md#save-a-purchase-in-chat).

**Expense-first copy (1 December):** A saved purchase now tells you the amount, what it was for and the known payment account. Recent chat hides skipped entries by default, including older messages with a stored “Note kept” reply. Skipping does not write a transaction or delete history. Payment confirmation, dashboard totals and existing balances are unchanged. See the [daily capture flow](MONEY-ASSISTANT.md#save-a-purchase-in-chat).

**Everyday purchase journey (1 December):** Reproduced a short meal entry on the isolated practice login: the model found the amount and category but the chat hid both. The compact [expense review](MONEY-ASSISTANT.md#save-a-purchase-in-chat) shows the recognized fields, requests only missing choices and uses the existing explicit-confirm endpoint. Pending notes work without retyping or a migration. Account selection alone cannot save money. Desktop/mobile acceptance uses only the practice account.

**Live acceptance ([#72](https://github.com/snayan06/artha/pull/72)):** Verified the same previously pending purchase on desktop and phone widths, one explicit save from the practice bank, its receipt and its matching dashboard entry. A fresh message with a supported optional tag was kept as a chat note without a ledger write. On a narrow phone the secondary menu wrapped below Save; it now belongs beside the amount so the action row stays focused.

**Chat composer (1 December):** The paperclip in recent chat stages a screenshot locally;
Send reads it, and using its suggestion never confirms a transaction. Chat preferences live
under the heading’s **⋯** menu, including on the dashboard. For the approved personal/practice
pilot, Cloudflare can start on without a browser prompt; an explicit Off is remembered in this
browser. Other owners/providers do not inherit that approval. [Configuration and controls](MONEY-ASSISTANT.md).

**Provider check (30 November):** Google's free tier was verified for the local evaluation key. Hydrogen returned a high-demand 503; the same key with Flash-Lite passed a synthetic spending question and a generated ₹217 ticket image. This tests the backend adapter, not production access to personal data. [Repeat the two checks](MONEY-ASSISTANT.md#repeat-the-free-multimodal-check).

**Money assistant handoff (30 November):** [User flows, provider gates, tests and activation](MONEY-ASSISTANT.md). Reports require only sign-in. Synthetic Gemini and personal free-form access have separate server gates; don't use a checkbox or a historical global flag to authorize a free-tier transfer of private data.

**Earlier personal pilot (1 December):** Cloudflare Workers AI was activated for the two approved logins on Workers Free. [Production acceptance and outstanding items](artifacts/qa/money-chat-2026-11-30/cloudflare-pilot.md): after the timeout fix, typed capture, explicit confirmation, screenshot preview, source-backed answers and the mobile receipt link passed. These historical tests predate promotion of the username to an everyday login. Do not repeat their writes in that ledger.

**Workspace pivot:** [Money Chat system map, navigation and import policy](MONEY-SYSTEM.md). Use Chat and Dashboard as the two signed-in destinations; keep account maintenance, manual entry, transaction detail, sharing and recovery underneath. A screenshot is an explicit preview, not a write. The chosen unknown-account rule counts reviewed historical purchases in spending without moving bank/card balances. Personal input and row-level decisions never belong in this repository.

Post-merge maintenance snapshot (30 November): GitHub listed six high, six medium and one low open dependency alerts, none critical. The six high alerts reference the Python lockfile (pyasn1 and urllib3). Review before expanding the rollout; recheck current alerts rather than treating this count as permanent.

After every meaningful work batch:

1. Update the timestamp and current release state.
2. Record what changed, how it was verified and the next exact action.
3. Keep the morning/run-resume checklist current.
4. Link detailed evidence instead of copying large reports here.
5. Never include passwords, tokens, email links, real balances or private
   financial data.

## Current release state

**Status: the clean daily-use start release is published. The latest
application feature release is `a76b789` from
PR [#53](https://github.com/snayan06/artha/pull/53), following
the evidence-backed assistant release `b61858c` and
PR [#37](https://github.com/snayan06/artha/pull/37) and the earlier
PRs [#30](https://github.com/snayan06/artha/pull/30),
[#31](https://github.com/snayan06/artha/pull/31) and
[#32](https://github.com/snayan06/artha/pull/32). Complete-ledger search,
transaction detail/correction/removal, post-confirm recovery, shared repayments
and concise privacy status passed signed-in final-domain acceptance with
disposable fictional data.**

**Infrastructure recovery (22 October 2026):** the original
`artha-production` project is resumed. Its hostname resolves, authenticated-key
Auth health returns `200`, and a final-domain magic-link request was accepted
with `200`. The user still needs to open the newest link to complete the
callback/session check. A local auth hardening change distinguishes provider
outage and rate limiting without exposing provider details; it is tested but
not deployed.

Do not send real financial text to AI yet. New and returning login, onboarding,
financial flows, Gemini capture/assistant behavior, encrypted export, manual
Expense/Income/Transfer recovery and the responsive page sweep passed on the
final domain. Rollback-only production database isolation and encrypted-recovery
contracts now pass. A real provider-unavailable exercise, final-domain restore,
second-identity isolation/persistence and private-data AI approval remain
real-data guards.

| Surface | Current state |
| --- | --- |
| Combined message, metadata and unified-entry release | Deployed from `e32b5b6`; safe Enter behavior, grounded continuation, reviewed merchant/platform/category/context/tags, progress messages, strict text-only intent routing, shared composer and one-time Ask Artha handoff are live |
| Accounts and cards | Deployed from `a76b789`; one-screen dated reconciliation covers all active banks/cards with positive card-outstanding input, review and audited per-account adjustments |
| Daily-use transaction controls | Deployed and accepted from `1531968`; bounded database search, stable history paging, detail, atomic correction, audited removal, post-confirm recovery and atomic existing-participant repayment passed signed-in production QA |
| Architecture pack | Provider-neutral **LLM service** boundaries in the overview, capture, Ask Artha and deployment views; Gemini is identified only as the current production provider |
| AI-primary production release | PR [#20](https://github.com/snayan06/artha/pull/20) merged as `69e44a8`; model-only production capture/assistant behavior and honest failure boundaries are published |
| V1 capture hardening | PR [#21](https://github.com/snayan06/artha/pull/21) merged as `c4ae0dc`; server-owned capture context and complete manual Expense/Income/Transfer recovery are deployed and final-domain accepted |
| Evidence-backed Ask Artha | Deployed from `b61858c`; every answer has a bounded period/basis/source contract and recent supporting rows can open exact owner-scoped ledger activity |
| Application/dependency release | `a76b789`; PR #53 plus PR #37, daily-use PRs #30-#33 and reviewed dependency PRs #34/#35 are merged |
| GitHub checks | Main [CI run 39663523304](https://github.com/snayan06/artha/actions/runs/39663523304) and [CodeQL run 39663523267](https://github.com/snayan06/artha/actions/runs/39663523267) passed for `a76b789` |
| Vercel | Both exact-main production deployments completed successfully; web/API return `200` and the live bundle contains the bulk reconciliation and safe-auth release |
| Supabase RPC catalog | Project/Auth availability restored; repeat the exact RPC catalog and rollback-safe isolation checks before the next production sign-off |
| Public checks | Web/API return `200`, Supabase DNS resolves and authenticated-key Auth health returns `200` |
| Authenticated journey | New-user magic link, returning-user link, session persistence, sign-out and restored server-owned onboarding passed with fictional data |
| Financial journey | Backdated split expense, `25k` income, `25k` transfer, card expense, filters and live dashboard/member updates passed |
| Gemini production | Final-domain expense, `25k` income, `25k` transfer and read-only balance assistant were manually verified with fictional data after `c4ae0dc`; hosted fictional gates remain 50/50, 30/30 and 24/24 |
| Responsive/theme | Home, Transactions, Quick Add, Shared, Assistant and Settings have no horizontal overflow at 320, 390 or 1440 CSS px; light/dark switching and mobile/desktop dark UI passed |
| Remaining gate | Private-data AI approval before real finance text; full browser-process reopen and second-identity isolation; final-domain restore; real provider-unavailable recovery; sanitized log/latency evidence; fresh hosted capture rerun |

## Resume checklist

- [x] Resume the exact Supabase production project; verify DNS, authenticated-key
  Auth health and one accepted final-domain magic-link request.
- [ ] Open the newest sign-in email and complete callback/session acceptance.
- [x] Deploy the tested safe authentication outage/rate-limit messaging.
- [ ] Follow the dated opening-snapshot and forward-tracking acceptance in the
  [daily-use test-drive plan](artifacts/product/2026-10-22-daily-use-test-drive-plan.md).

- [x] Apply and verify `20260805010000_logical_ledger_activity.sql` remotely.
- [x] Merge PR #11 and pass fresh main CI, CodeQL and Vercel deployments.
- [x] Verify public API health, web routing and baseline security headers.
- [x] Verify the deployed `list_ledger_activity` and `get_account_balances`
  endpoints resolve through PostgREST instead of returning `PGRST202`.
- [x] Complete authenticated login, reopen, sign-out, transfer and account-filter
  smoke tests using fictional data.
- [x] Complete rollback-only two-owner production database isolation.
- [x] Complete the final-domain 320 px, 390 px and 1440 px primary-page sweep.
- [x] Implement client-side encrypted export/restore with an empty-household
  restore guard and local SQL round-trip contract.
- [x] Consolidate Gemini PR #15 and dependency PRs #8-#10 into one tested release.
- [x] Apply `20260806030000_encrypted_recovery.sql` to the exact Artha production
  project before deploying the application code that exposes recovery.
- [x] Merge and deploy the consolidated release; verify Gemini capture and
  assistant requests plus the hosted auto-tag gate.
- [x] Merge AI-primary PR #20 as `69e44a8`; pass main CI, CodeQL and both Vercel
  production deployments.
- [x] Publish the capture-hardening follow-up and manually accept Expense,
  Income, Transfer and exact-text manual recovery on the final domain.
- [x] Merge PRs #23 and #24 as `e32b5b6`; pass main CI, CodeQL, both Vercel
  production deployments and public smoke checks.
- [x] Pass fictional local browser acceptance for routed capture, routed Ask
  Artha and ambiguous mixed-input choice at 390 px and 1440 px.
- [ ] Exercise real provider-unavailable recovery on the final domain.
- [ ] Re-run the 60 capture, 30 auto-tag and 24 assistant hosted sample-data gates
  for the hardening follow-up.
- [ ] Verify session persistence across a full browser process close and reopen.
- [x] Download a client-side encrypted final-domain backup with fictional data.
- [x] Pass the rollback-only encrypted recovery round-trip contract in the exact production database.
- [ ] Repeat restore through the final-domain UI into a fresh/empty production household.
- [ ] Approve a real-data privacy configuration before entering real family-finance text.
- [x] Deploy and accept S2-01 through S2-04 owner account/card maintenance and audited reconciliation.
- [x] Publish and accept the daily-use transaction controls, including the live
  settlement-wire and owner-as-split-candidate fixes.
- [x] Publish evidence-backed Ask Artha through PR #37, apply the exact-detail
  RPC to the exact production project and pass its rollback-only isolation test.

## Completed in the deployed release and local hardening follow-up

- Explicit expired/reused magic-link, wrong-browser PKCE, invalid-callback and
  stale-session recovery.
- Server-owned onboarding/profile hydration for returning users.
- Correct `25k` → ₹25,000 transfer capture with source and destination accounts.
- Atomic idempotent transfers and pair-safe logical activity pagination.
- Transaction history filtering for banks/cards, including both transfer sides.
- Truthful offline state and baseline web/API security headers.
- A 60-case sample capture dataset plus a provider-neutral hosted evaluation
  runner. The pre-Gemini Qwen baseline is archived as historical evidence only;
  it is not a current provider or fallback.
- A Gemini provider adapter shared by capture, allow-listed auto-tagging and the
  validated read-only assistant, with fictional hosted gates of 50/50, 30/30
  and 24/24 respectively.
- Client-side encrypted export and preview-before-restore with an atomic,
  empty-household-only database restore boundary.
- Web bundle split: the main JavaScript chunk fell from 520 KB to 304 KB.
- Updated product, architecture, UI, backend, database and QA artifacts.
- Authenticated server-owned capture context for active accounts and
  direction-valid household categories.
- Exact-text manual Expense/Income/Transfer recovery, account-context retry and
  direction-valid category correction with no write before confirmation.
- A visible Gemini data-use notice that keeps the designated demo identity on
  fictional data and documents the no-financial-content telemetry boundary.

## Verification checkpoint

```text
Current production release web: 233 tests passed
Current production release API: 311 tests passed
Evidence assistant release: 233 web + 311 API tests, PWA build, 14 migrations, 8 SQL contracts and 60/30/30/24/49 keyless contracts pass
Current local test-drive candidate: 238 web + 311 API tests, lint, strict
TypeScript/mypy, production PWA build, 14 migrations, 8 SQL contracts and all
keyless eval contracts pass. Desktop/mobile browser QA verified the dated
opening snapshot, current-tab refresh recovery, exact paise display and the
bulk bank/card balance review in 390 px light/dark plus desktop layout.
Quality: ESLint, TypeScript, Ruff and strict mypy passed
Build: production PWA passed without the previous bundle-size warning
SQL: 14 migrations, seed and 8 SQL contract tests parsed; runtime account and exact-detail behavior contracts passed locally, in PR CI and against production
AI contracts: 60 capture, 30 bounded-analyst, 30 auto-tag, 24 assistant and 49 intent-router cases valid
Fresh hosted Gemini gate: intent routing completed 49/49 with 48/49 exact, 100% safety accuracy and zero false captures; combined capture rerun remains
Hardening recovery: focused automated Expense/Income/Transfer, category allow-list, context-retry and provider-unavailable tests pass; final-domain manual Expense/Income/Transfer recovery passed; real provider unavailability remains
Architecture artwork: no overflow and readable in a 736 px README-sized light/dark rendering; the full diagram fits at 390 px but dense labels require opening/zooming
Production release: main is a76b789; the clean-start preparation, daily-use controls, evidence-backed Ask Artha and the exact-detail RPC are published
Release acceptance: signed-in fictional final-domain QA passed login/onboarding, capture/detail/correction/search, shared repayment, Ask Artha, Settings and 390/1440 px responsive checks
Public smoke: web root, transactions and assistant routes return 200; API health returns 200 from Mumbai
Recovery: exact production project resolves all four required RPCs without a PGRST202 catalog miss
Daily-use trust: rollback-only production isolation and encrypted-recovery SQL contracts passed on the exact project; all fictional rows rolled back
Telemetry: Vercel Web Analytics and Speed Insights are mounted with tested query/fragment redaction
Authenticated production: new/returning magic link, persisted session, sign-out/re-login and server-owned onboarding passed
Financial production: expense, income, transfer, card, backdate, split, filters and live chart/member updates passed
Gemini production: grounded ₹123 expense, 25k income, 25k transfer and exact-balance assistant responses passed with fictional data on c4ae0dc
```

Detailed evidence: [daily-use V1 release](artifacts/qa/2026-08-10-daily-use-v1-release.md),
[evidence-backed assistant release](artifacts/qa/2026-08-11-evidence-assistant-release.md),
[account management production release](artifacts/qa/2026-08-10-account-management-production-release.md),
[unified-entry production release](artifacts/qa/2026-08-09-unified-entry-production-release.md),
[capture-hardening production acceptance](artifacts/qa/2026-08-08-capture-hardening-production-acceptance.md)
and [Sprint 1 reliability batch](artifacts/qa/2026-08-05-reliability-batch.md).

## Product and engineering decisions to preserve

- Current scope is personal use with friends/family participating in expense
  splits. Separate invited-user access is Sprint 2, not a Sprint 1 dependency.
- Money is integer paise. Transfers and card payments are not spending or income.
- Natural-language and LLM parsing only create unsaved review drafts. A user must
  explicitly confirm every ledger write.
- Production natural-language capture requires Gemini and opens the manual form
  with exact text when interpretation is unavailable; it never substitutes a
  language-parser guess. The local parser remains demo/evaluation-only. Gemini
  is selected for demo/test-data evaluation after full capture, auto-tag and
  assistant gates; free-tier Gemini must not receive real family-finance text.
- Private capture learning history is planned as default-on with clear notice,
  Settings disable/delete/export controls and no external training/public use
  without separate consent.
- Multiple banks/cards are first-class accounts. Post-onboarding account editing
  belongs in **Accounts & family** settings.
- Production order is always database migration → application deployment →
  authenticated acceptance. Never deploy code that depends on an absent RPC.
- Never claim production is green until final-domain authentication, two-owner
  isolation, responsive QA, recovery and export/restore gates pass.

## Remaining user actions

Only ask for these when the engineering work reaches the corresponding gate:

1. Use a second fictional test identity for household-isolation acceptance.
2. Restore the encrypted backup into that identity's fresh/empty household.
3. The production Gemini key is configured server-side. Add the same variable
   to the ignored local `.env` only when local hosted evaluation is needed.

## Next engineering priorities

1. Complete the newest magic-link callback and returning-session acceptance.
2. Publish the auth/onboarding hardening and one-screen balance snapshot, then
   create the approved dated opening snapshot.
3. Design and implement the safe clean-start reset before repairing stale data.
4. Build the missing-activity inbox, then Voice Capture on the existing typed
   draft path; keep assisted bank-alert capture behind privacy/cost discovery.
5. Finish restore/isolation, real provider-unavailable recovery and real-data
   privacy approval before entering private family-finance text into AI.

## Source-of-truth map

| Need | Document |
| --- | --- |
| Current handoff and resume point | This file |
| Ordered sprint execution | [SPRINT-BOARD.md](SPRINT-BOARD.md) |
| Full backlog | [TASKS.md](TASKS.md) |
| Product requirements | [product-requirements.md](product-requirements.md) |
| System architecture | [system-architecture.md](system-architecture.md) |
| Database structure | [database-schema.md](database-schema.md) |
| Deployment procedure | [DEPLOYMENT.md](DEPLOYMENT.md) |
| Decisions | [DECISIONS.md](DECISIONS.md) |
| Detailed evidence | [artifacts/](artifacts/) |

## Checkpoint log

| Date | Checkpoint |
| --- | --- |
| 22 Oct 2026 | Resumed the original Supabase project and verified DNS, Auth health and a final-domain magic-link request returning `200`. The first request failed while the project was becoming available; the accepted retry showed the normal same-browser email-link state. Full callback/session acceptance remains. |
| 22 Oct 2026 | Published PR #53 as `a76b789`. One-screen balance reconciliation, safe auth errors, reload-safe dated onboarding, exact paise and the clean-start/automation/Voice plan are on `main`. Local `make check` passed 238 web + 311 API tests; main CI `39663523304`, CodeQL `39663523267`, both Vercel production deployments and public bundle/health checks passed. Desktop and 390 px light/dark rendered QA had no console errors. Signed-in callback and financial mutation acceptance remain. |
| 22 Oct 2026 | Reviewed a private local set of real bank/card statements and an existing reconciliation workbook to validate product modelling. No raw financial data or identifiers were committed or sent to an LLM. Added a sanitized statement-driven ledger/import contract and a separately gated Voice Capture epic. This is documentation/planning only; no application release state changed. |
| 22 Oct 2026 | Diagnosed production sign-in failure as an unavailable Supabase project hostname (`NXDOMAIN`) while web/API health remain reachable. Implemented safe outage/rate-limit auth guidance, reload-safe opening setup, explicit posted-balance/pending-entry cutoff copy and exact paise display. Full local gate passes; deployment and signed-in acceptance remain blocked on Supabase restoration. |
| 11 Aug 2026 | Published PR #37 as `b61858c`: compact AI/privacy status, source-backed Ask Artha answers, exact ledger drill-down, settlement-aware evidence, a 30-case bounded-analyst contract and the post-launch WhatsApp import plan. Fresh main CI/CodeQL and both exact-SHA Vercel deployments passed. Migration `20260811010000` and rollback SQL 008 passed on the exact production project with authenticated-only execution and no fictional rows left behind. Signed-in Home, Settings and Assistant smoke checks were non-mutating. |
| 11 Aug 2026 | Reviewed and merged dependency PRs #35 (`github/codeql-action` 4.37.4 → 4.37.6) and #34 (Supabase JS 2.112.0 → 2.112.2, user-event 14.6.3 and PostCSS 8.5.26). The combined candidate passed 221 web + 288 API tests, production build, all SQL and 60/30/24/49 AI contracts. PR #34 was rebased after #35 and rechecked. Final main `906c0a6`, CI `31467023384`, CodeQL `31467023415`, exact-SHA web/API deployments and public health checks passed. The primary local checkout is synchronized; merged temporary worktrees/branches were removed while the unmerged model benchmark and archived pre-release work were preserved. |
| 10 Aug 2026 | Published daily-use V1 through PRs #30-#32 as production `cc7934c`. Applied migration `20260810010000`, passed rollback SQL 007, 221 web + 288 API tests, main CI `31408304984`, CodeQL `31408301066` and exact-SHA web/API deployments. Signed-in fictional QA passed onboarding, capture/detail/correction/search, repayment, ledger visibility, Ask Artha and 390/1440 px checks. The settlement JSON-wire and owner-as-split-candidate defects found during live QA were fixed before sign-off; the disposable identity and its ledger were removed. |
| 10 Aug 2026 | Merged account management PR #27 and conflict-guidance hotfix PR #28 as `41b53b8`. Applied and behavior-tested all account migrations against the exact production database, passed 208 web + 280 API local tests, main CI `31332275508`, CodeQL `31332275498`, both production deployments and signed-in duplicate/edit/reconciliation/mobile acceptance. |
| 9 Aug 2026 | Merged combined PRs #23 and #24 as `e32b5b6`. Main CI `31278245585`, CodeQL `31278245587`, both exact-SHA Vercel deployments and public web/API smoke checks passed. Fresh local gate passed 206 web, 275 API and 60/30/24/49 AI contracts. Hosted intent routing reached 48/49 exact, 100% safety and zero false captures. Isolated fictional browser QA passed routed capture, routed Ask Artha and mixed-intent choice at 390 px and 1440 px; signed-in user acceptance of the new routing remains. |
| 9 Aug 2026 | Implemented the message/metadata release candidate on `codex/message-ux`: safe Enter/Shift+Enter/IME behavior, grounded one-question capture continuation, merchant/platform/category precedence, bounded reviewed context and optional tags, truthful Quick Add/Ask Artha progress messages, versioned JSON persistence, 60 capture evals and a clean manager-ready editable architecture pack. Fresh local gate: 184 web, 256 API, build, SQL and 60/30/24 keyless AI contracts. Hosted Gemini completed all 60 baseline capture cases with 50/60 exact and 94.3% structured-field accuracy; the affected metadata path now canonicalizes labels case-insensitively, derives only explicit safe attributes/tags, lets the safe platform catalog own order-channel values and never defaults an unmentioned account. The combined full hosted rerun remains. The candidate is published as PR #23 but is intentionally not merged or deployed while the companion feature is completed. |
| 9 Aug 2026 | Prepared the approved message-UX and structured-transaction-metadata design on isolated branch `codex/message-ux` from current `origin/main`. The design covers composer keyboard safety, contextual capture continuation, warm accessible messaging, visible category reasoning, distinct merchant/platform/subcategory/tag taxonomy, bounded field evidence, normalized household tags/aliases, RLS/recovery/analytics/eval coverage and fictional final-domain acceptance. This is design-only and unpublished; no product code, migration, remote branch, PR or deployment was created before the work was handed back to the parent task. |
| 8 Aug 2026 | Merged V1 capture-hardening PR #21 as `c4ae0dc`; main CI `31271421128`, CodeQL `31271421107` and both production Vercel deployments passed. Final-domain fictional QA then passed persisted login, six core routes, manual Expense/Income/Transfer recovery, a saved ₹123 Gemini expense with exact dashboard movement, unsaved `25k` income/transfer drafts, read-only assistant balance, filters, shared reconciliation, encrypted export and 390 px light/dark layout |
| 8 Aug 2026 | Merged AI-primary PR #20 as `69e44a8`; main CI `31268322011`, CodeQL `31268322023` and web/API Vercel deployments passed. Separately added the editable architecture board and V1 capture hardening; after the latest boundary-quality fixes, that follow-up branch is locally green at 170 web, 223 API, 50+30+24 AI contracts and 8 migrations/4 SQL contracts, but is not published or deployed |
| 8 Aug 2026 | AI-primary feature candidate passed the final local gate (154 web, 209 API and 104 AI contracts), independent technical review, and fictional responsive QA at 320/390/1440 in light/dark; production capture is Gemini-only and fails into exact-text manual review; the candidate is not deployed yet |
| 7 Aug 2026 | Merged and deployed PRs #16-#18; completed real magic-link new/returning login, server-owned onboarding, fictional expense/income/transfer/card/split flows, transaction filters, Gemini capture/assistant, encrypted export and 320/390/1440 responsive acceptance; fixed live chart/member refresh and mobile chart overflow found during QA |
| 7 Aug 2026 | Consolidated Gemini and dependency PRs onto encrypted recovery; full local gate passed with 98 web and 122 API tests plus 104 AI dataset contracts; applied and catalog-probed the exact production recovery migration; production Gemini variables configured pending deployment |
| 7 Aug 2026 | Implemented encrypted export/restore, Settings recovery UI, recovery RPCs and two-household/round-trip SQL contracts; full local gate passed with 98 web and 112 API tests; production migration and consolidated Gemini release remain |
| 6 Aug 2026 | Deployed and merged PR #13; full local gate, CodeQL, Vercel, public routing, API health and both live RPC probes passed; GitHub Web/API/SQL runners remained queued during the GitHub Actions outage |
| 6 Aug 2026 | Recovered the production ledger RPC catalog, verified both required functions through the deployed REST endpoint and added exact-project release guards |
| 6 Aug 2026 | Logical-ledger migration applied; PR #11 merged; main CI, CodeQL, Vercel and public health/routing checks green; Sprint 2 contract and superseded pre-Gemini Qwen baseline recorded |
| 5 Aug 2026 | Release candidate implemented, manually checked, published as PR #11 and fully green; production held for Supabase migration authorization |
