# Money Chat: deployed release and acceptance

**30 November 2026 · [Sign in to Money Chat](https://artha-web-one.vercel.app/money) · [Connected dashboard](https://artha-web-one.vercel.app/money/dashboard)**

The production release from [PR #62](https://github.com/snayan06/artha/pull/62) is on main (`ea6c913`). Both Vercel projects deployed that revision, and main CI and CodeQL passed. The live frontend points to Supabase project `vggvufukkkirlwxqkjhz`, **artha-production**. All 14 previously deployed migrations matched; the four additive November migrations are recorded there. A fresh dry run reported nothing pending. No seed, reset or import ran.

## What we tested on the live services

| Journey | Evidence |
| --- | --- |
| Sign in and return | Two separate confirmed synthetic users signed in with passwords. Owner A reopened their saved note after a fresh login. Native Chromium sign-in with Enter, reload, and theme checks passed on a 390 × 844 phone viewport and a 1440 × 900 laptop viewport. |
| Record a purchase | A wrote a fictional stationery note, retried it, reviewed its details and confirmed. Repeating confirmation did not duplicate it. The dashboard showed exactly ₹123.45 and opened the matching source receipt. |
| Keep accounts separate | B’s signed-in chat and dashboard did not show A’s purchase. Private chat, dashboard and backup calls rejected anonymous access. No real owner’s account was queried during these exercises. |
| Restore an encrypted backup | A exported a v2 archive. Artha’s Web Crypto implementation rejected a wrong passphrase locally and decrypted the ciphertext correctly with the right one. A could not overwrite their ledger. A fresh synthetic C restored the archive twice with the same request key: one note, one purchase and one correctly relinked receipt. No cloud file was uploaded. |
| Check the interface | In three signed-in Chromium sessions (A mobile/light, A laptop/dark, B mobile/dark), no app errors or horizontal overflow were reported. The separate fictional sample passed eight mobile/desktop and theme combinations. |

The local Mac resolver briefly failed for the API hostname; independent public DNS resolved it, ordinary DNS recovered, and the final browser and recovery checks passed without network overrides.

## Try it yourself

1. Open the signed-in link. Use an existing login or complete onboarding for a new ledger. No provider key is required for manual entry.
2. Try one fictional purchase first. Leaving a note or draft must not change spending.
3. Choose the account, enter the amount/date if needed and confirm. Open **Dashboard**, filter to the purchase, then tap the amount to inspect its source.

The [fictional phone sample](https://artha-web-one.vercel.app/money-chat-preview/index.html) is separate, needs no sign-in, and stores only in that browser. Never put personal records there.

## Remaining work and operating limits

- **Next user acceptance:** physical phone/keyboard, Safari and inbox delivery. The hosted tests used passwords; they do not prove magic-link delivery to any particular mailbox.
- **AI:** Gemini 4 Hydrogen with one Google ADK agent is the fictional-evaluation candidate, not an enabled private-data provider. Verify project quotas, run the evals and review provider terms before sending any real finance data. No AI credentials are needed for the tested path.
- **Optional Drive:** the daily job remains off until its owner completes [one-time setup](../../../DRIVE-BACKUP-SETUP.md) and verifies a real encrypted upload. Local encrypted export/restore does not depend on Drive.
- **Maintenance:** triage remaining dependency advisories independently of functional acceptance. Do not use personal statements as test fixtures.

The [hosted acceptance script](../../../../scripts/check_hosted_money_chat.py) is opt-in, allows only paired reserved synthetic addresses, signs in without admin credentials and refuses to initialize non-fixture ledgers. Use its `--help` for private configuration; never commit credentials or personal data.

**Rollback:** set `VITE_MONEY_CHAT_ENABLED=false` and redeploy the web build to return the signed-in home to the classic dashboard. The direct `/money` and `/dashboard` links remain available. If necessary, revert the web/API deployments; do not downgrade the schema or delete notes.
