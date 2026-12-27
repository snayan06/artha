# Documentation artifacts

This directory is the single home for generated or captured project evidence.
The maintained source documentation remains in `docs/`; exports, screenshots,
reports and snapshots belong here.

## Structure

| Directory | Store here |
| --- | --- |
| [`ui/`](ui/) | Sanitized mobile/desktop screenshots, mockups and interaction recordings |
| [`architecture/`](architecture/) | Rendered diagrams, schema exports and API snapshots |
| [`product/`](product/) | Product reviews, usability audits and implementation contracts |
| [`qa/`](qa/) | Test summaries, responsive checks and release-verification reports |

## Naming

Use lowercase kebab-case and include the milestone or date when useful:

- `v1-mobile-home-dark.png`
- `v1-database-erd.svg`
- `2026-08-04-release-verification.md`

## Safety rules

- Use fictional names, accounts, merchants and balances only.
- Never commit credentials, tokens, production exports or real financial data.
- Prefer text or SVG for diagrams so changes remain reviewable.
- Keep source-of-truth decisions and requirements in the parent `docs/` folder.
- Link every material artifact from this index or its directory index.

## Current artifacts

- [Review a purchase list together, resolve possible repeats, and find the receipts by date](qa/purchase-list-review.md)

- [Money Chat practice scenarios: purchases, reports, screenshots and duplicate review](qa/2026-12-08-money-chat-practice.md)
- [Checking a day’s expense list against the ledger](qa/2026-12-14-expense-list.md)

- [Monthly money review: scope, exclusions and acceptance](product/monthly-money-review.md)

- [Feature usage: pilot signals, privacy boundary and operator report](product/feature-usage.md)

- [Money Chat: expense-diary product brief](product/2026-11-30-money-chat-pilot.md) · [interactive walkthrough](ui/money-chat-pilot/README.md) · [UI shortlist](product/2026-11-30-money-chat-options.md) · [agent and cost contract](architecture/2026-11-30-money-chat-agent-contract.md).

- [Natural-language transfer review](ui/v1-natural-language-transfer.md)
- [Magic-link recovery states](ui/v1-auth-recovery.md)
- [Encrypted export and restore UI](ui/v1-encrypted-recovery.md)
- [Encrypted recovery architecture](architecture/v1-encrypted-ledger-recovery.md)
- [Recovery and isolation acceptance](qa/2026-08-06-encrypted-recovery.md)
- [Consolidated Gemini, recovery and telemetry release](qa/2026-08-07-consolidated-gemini-recovery-release.md)
- [Authenticated production acceptance](qa/2026-08-07-authenticated-production-acceptance.md)
- [Capture-hardening production acceptance](qa/2026-08-08-capture-hardening-production-acceptance.md)
- [Message UX and structured metadata release evidence](qa/2026-08-09-message-metadata-release.md)
- [Account management production release](qa/2026-08-10-account-management-production-release.md)
- [Evidence-backed assistant production release](qa/2026-08-11-evidence-assistant-release.md)
- [Account activity filter](ui/v1-account-activity-filter.md)
- [Atomic transfer contract](architecture/v1-atomic-transfer.md)
- [LLM usage and safety map](architecture/v1-llm-usage-map.md)
- [Artha Analyst bounded-agent and evaluation plan](architecture/2026-08-11-artha-analyst-agent-plan.md)
- [Private WhatsApp history import plan](product/2026-08-11-private-whatsapp-history-import-plan.md)
- [Real-statement product validation and Voice Capture gate](product/2026-10-22-real-statement-product-validation.md)
- [Daily-use test-drive plan](product/2026-10-22-daily-use-test-drive-plan.md)
- [Clean start, assisted capture and Voice Capture sprint](product/2026-10-22-clean-start-automation-voice-sprint.md)
- [Sprint 2 Accounts & family product contract](architecture/sprint-2-accounts-family-contract.md)
- [Accounts & family implementation architecture](architecture/v2-accounts-family-management.md)
- [Transfer and parser test gate](qa/2026-08-04-transfer-parser-gate.md)
- [First-request reliability diagnosis](qa/2026-08-04-first-request-reliability.md)
- [Sprint 1 manual QA pass](qa/2026-08-05-sprint-1-manual-pass.md)
- [Sprint 1 deployment verification](qa/2026-08-05-sprint-1-deployment.md)
- [Security headers and offline state](qa/2026-08-05-security-network.md)
- [Sprint 1 reliability batch](qa/2026-08-05-reliability-batch.md)
- [Production release acceptance](qa/2026-08-06-production-release-acceptance.md)
- [Web Interface Guidelines audit](qa/2026-08-06-web-interface-guidelines-audit.md)
- [V1 QA scenario matrix](qa/v1-scenario-matrix.md)
- [Card-bill screenshots: bank captions, wallet splits and interrupted drafts](qa/card-bill-screenshots.md)
- [V1 public-release verification](qa/v1-public-release.md)
- [Production staging verification](qa/production-staging-verification.md)
- [Personal Supabase launch verification](qa/2026-08-04-personal-supabase.md)
- [Personal Vercel launch verification](qa/2026-08-04-personal-vercel.md)
- [UI artifact guide](ui/README.md)
- [Architecture artifact guide](architecture/README.md)
- [Product artifact guide](product/README.md)
