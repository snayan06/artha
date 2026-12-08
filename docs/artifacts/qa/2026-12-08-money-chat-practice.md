# Money Chat: what a person can type, attach and ask

Tested 8 December 2026. These are fictional examples exercised with disposable practice accounts. No personal message, receipt, balance, password or account identifier is a fixture.

## Daily use

| Try this | Expected behavior | Evidence |
| --- | --- | --- |
| “31 chaat Cedar cc”, or “Bakery 18.25 + 21.50 Cedar cc” | One expense draft; the latter is ₹39.75. A card purchase is spending, not a bill repayment. | Real model, exact amount and account checked |
| “44 dosa cc”, then “Cedar” | The first message asks for a card. A bare saved name updates that same draft, without posting. If several payments could be meant, choose one. | Real browser, ambiguity regression |
| Paste a date and several purchases, one line missing its amount | Keep the verified lines. Preserve the unresolved line and shared date; edit or skip it. Don't invent a price. Review each purchase separately. | Real model and browser-component tests; two- and eight-purchase boundary tests |
| “Received salary 18000 in Birch” vs. “What income did I receive?” | The first is an income draft; the second is a read-only report. | Real model, with intermittent failures described below |
| “Self transfer 2k Birch → QA sandbox bank”; “Paid Cedar credit card bill 140 from Birch” | Review the accounts in order. Neither is new spending. No actual payment is initiated. | Real model; both account IDs and the amount checked |
| Send a payment screenshot with a short card caption | Verify the receipt. If only the card is unverified, discard that caption and ask the user to check the account. A conflicting amount, direction, date or status must still stop the draft. | Actual browser upload and live image model; regression cases for contradictions |
| Send the same purchase as text, then as an image | On **Save**, show the posted purchase with the same full amount, account and India date. **Same payment** keeps one; **Separate payment** allows two. | Real cross-channel browser flow; zero new confirmations on “Same payment”. Separate-payment path tested in code |
| Send a completed card-bill receipt, or an unpaid statement | Completed bill payment is a repayment; unresolved funding details must be reviewed. A statement alone does not become a payment. | Three generated images sent to the real service: successful purchase, repayment, outstanding statement |
| “How much did I spend on food?”, then “What about last month?” | Report recorded spending; preserve the category when only the month changes. Do not turn an unsupported request into a zero total. | Hosted-model scenarios, mocked adverse planner suggestions |
| “Show my recorded refunds”; “When will my pending refund arrive?” | The first queries posted refund credits. The second explains that Artha cannot see a bank's pending refund status. | Model and direct, model-independent refund report |
| Compare months, check a bank balance, ask “What is available credit?” | Compare recorded spending; direct personal-balance questions to tracked accounts; explain the term when the user asks for a definition. | Real model |

## Where these checks ran

- **Current hosted app:** two isolated synthetic logins, save-and-sign-in-again, cross-owner isolation, one explicitly confirmed fictional payment, safe retry of the same confirmation, receipt and matching ledger totals.
- **Candidate app + real services:** the changed web and API ran locally against hosted Auth, Postgres and Cloudflare Workers AI, enabled only for the dedicated test owner in that API process. The hosted privacy setting was not changed. Real Chrome at 390 × 844 and 1440 × 900 exercised draft → account reply → save → duplicate → keep existing → reload, with no horizontal overflow or JavaScript exceptions. [Phone screenshot](2026-12-08-duplicate-mobile.png) · [Laptop screenshot](2026-12-08-duplicate-laptop.png).
- **Permission check on the new match endpoint:** a different signed-in test owner received 404 for the first owner's message. The in-app monthly review and provider-independent refund report returned successfully.
- **Automated:** `make check` passed: 495 web and 754 API tests, plus types, build and fixture validation. Offline eval inventory validation is not a call to a hosted model.

## Reliability and release boundary

**Final run: 19/19 passed in a single sequential sweep**, including a spending → last month follow-up retaining Food & Dining. The first 18-case sweep passed 17 on the first attempt. The recorded-refunds question returned no verified result; it passed on a targeted replay. That replay passed 4/5, with a salary entry that had previously passed now returning no verified result. These failures did not post anything. They do not prove a provider outage or a specific quota limit. One passing sweep is not an uptime guarantee.

This is a Money Chat **expense** duplicate warning, not a universal duplicate detector. Different days, payment accounts, transfers, and two simultaneous new messages are not guaranteed matches. Confirming the *same* diary message remains idempotent. Bank connectivity, refund tracking with a merchant, future forecasts, and autonomous financial transactions are not part of this pilot. Physical phone and deployed-candidate acceptance are separate from the browser-width checks.

## Repeat the real-model check

Use [the scenario runner](../../../scripts/check_practice_questions.py) with a matched synthetic owner pair, not human credentials. On that fixture only, provide the three accounts named at the top of the runner. It signs in normally, checks the household, evaluates the returned draft/report fields and makes no diary or ledger writes.

```sh
apps/api/.venv/bin/python scripts/check_practice_questions.py --run --local --config /absolute/private/qa.json
```

Omit `--local` only for a hosted release where this test account is approved for the configured provider. Use `--case 'food follow-up'` to replay one scenario. For write acceptance, use the separate [two-owner smoke](../../../scripts/check_hosted_money_chat.py) with a fresh isolated pair; it intentionally leaves a fictional receipt in the fixture.

## Production verification

[PR #87](https://github.com/snayan06/artha/pull/87) merged as `23ed800e8cb9a91eb7139284776623caa4482821`.
Both Vercel production deployments for that exact commit succeeded: [web](https://vercel.com/snayan06s-projects/artha-web/5eGFqaHeY5YqFXBucZXuuMDMGtaB) and [API](https://vercel.com/snayan06s-projects/artha-api/C68ci2Jz8KHAgMpNQnqqEoY677ir).

- On the production aliases, two isolated synthetic owners signed in normally. The second owner could not query a match for the first owner's message (404).
- At 390 × 844 and 1440 × 900, a seeded review draft asked for an account; typing the saved card name updated the same draft. Saving displayed the matching **posted** expense. Choosing **Same payment** cancelled only the duplicate draft. After a reload, ledger count and total were unchanged, with no confirm request, browser error, or horizontal overflow. A recorded-refunds report also returned from the live API.
- The two disposable production owners were not enabled for free-form AI. No access configuration was changed. The 19/19 hosted-model result above is from pre-deployment practice, not a second live production model run. Responsive Chrome checks are not a physical Android or iPhone test.
- Security disposition: [Dependabot #62](https://github.com/snayan06/artha/security/dependabot/62), GHSA-ghv9-86vm-4v8m, affects Windows batch-file spawning in `cross-spawn` 7.0.6. The unchanged [web lockfile](../../../apps/web/package-lock.json) at PR head `ce50341` (SHA-256 `796b1879d845804c6842f312568662c7c1eb8c2391172fb757ee19a7f93f68ee`) pins it only for development, through ESLint and foreground-child. No browser-source import; CI runs on Ubuntu and [Vercel builds on Linux](https://vercel.com/docs/builds/build-image). Not a release blocker for this deployment. The alert remains open for a development-tool upgrade to at least 7.1.0; it has not been dismissed or patched.
