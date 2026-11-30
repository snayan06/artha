# Money Chat · prototype acceptance

30 November 2026. **Evidence for the fictional prototype only.** These checks do not prove a real model, bank connection, user identity, or cross-device sync works. Browser state was isolated for each run.

**Current checkpoint: ready for the [basic phone test](../../../MONEY-CHAT-BUILD.md), not personal account setup.** Both entry points (local server and local HTML) completed the same eight Chrome runs: 320, 390, 768 and 1440 CSS pixels × light and dark. No outside requests, network writes or page errors occurred during the tested interactions. No personal data was used.

| Journey checked in Chrome | Expected and observed |
| --- | --- |
| Record salary and check the account | A fresh November sample starts with ₹48,000 income and ₹2,070 spending. A ₹42,000 salary draft changes neither; after confirmation the receiving bank and recorded income each rise by ₹42,000, spending stays unchanged, and reload preserves the receipt. A future salary is not recorded. Existing sample journals are not reseeded. |
| Read a chart without losing context | Income and spending rows link to the exact confirmed entries. October has no sample income and says **Not recorded**. A category shows its highest-spending merchants; their detail rows match that same scope. Clearing advanced filters keeps the month. Current balances remain separate. |
| Send two purchases, confirm separately, reload | Enter returns focus to the composer. Choosing an account on an earlier draft preserves a half-written next note. Confirm is disabled without an account. Only the selected draft becomes a receipt. Submitted drafts survive reload. |
| Edit suggestions and find an entry | Mixed-case duplicate tags normalize to one; a case-insensitive tag query finds the exact saved row. |
| Sample receipt vs balance | Cancelling changes nothing; confirming creates one entry; replaying the same image is stopped. A card snapshot updates outstanding without adding spending. |
| Ask a filtered dashboard | Scope badges include month, category, account and search. Clarification choices resolve in place. With the scripted lunch fixtures and Everyday bank, ₹675 has exactly two source rows: ₹295 + ₹380. |
| Ask about another period, a definition or an unsupported request | Switching scope is explicit; the dashboard filters stay put. Concept cards have no personal evidence. Out-of-scope requests don't generate a plausible-looking number. |
| Continue and return | Filters survive the round trip through Explore; threads reopen; asking and inspecting evidence never writes a ledger entry. |
| Keep the shape of a follow-up | After “Which merchants?”, switching to October retains merchant grouping: Pepper Table ₹630 and Little Dosa ₹190. Asking for categories changes the grouping to Food & dining ₹820. |
| Display and interaction | 320, 390, 768 and 1440 CSS pixels; light/dark coverage, keyboard submission, native dialog dismissal, no horizontal overflow, page errors or third-party network requests during these journeys. |

### Open the evidence

- Fresh dashboard before any test edits: [phone, light](overview-390-light.png) · [phone, dark](overview-390-dark.png) · [laptop](overview-1440-light.png).

- [Phone: daily capture](money-chat-390-home.png) · [dashboard](money-chat-390-dashboard.png) · [answer inside dashboard](money-chat-390-inline-answer.png)
- [Laptop: daily capture](money-chat-1440-home.png) · [dashboard](money-chat-1440-dashboard.png) · [answer inside dashboard](money-chat-1440-inline-answer.png)

The six walkthrough screenshots show different points in the exercise; the filtered dashboard includes the test snack and sample receipt. Those increase fictional food spending from ₹1,210 to ₹1,590. Use the **fresh dashboard** images for the untouched totals.

The walkthrough passed at all four widths both from a local web server and by opening the HTML directly. The existing app's test suites also passed locally (238 web, 311 API); they are regression evidence, not a measurement of model accuracy on this prototype.

### Reproduce

Use [the walkthrough](../../ui/money-chat-pilot/README.md) or run the [browser scenarios](../../../../scripts/tests/money-chat-pilot.cjs) with Node and an available Playwright/Chrome installation. If Playwright is installed outside this repo, set `PLAYWRIGHT_MODULE` to its module path. The suite opens the local HTML by default; set `PILOT_URL` to test the local HTTP version. Set `PILOT_SHOTS` to an existing output folder to regenerate the six walkthrough screenshots. Run `node --test scripts/tests/money-chat-income.cjs` for the [offline income acceptance tests](../../../../scripts/tests/money-chat-income.cjs), also included in `make check`.

**Still to test:** a physical phone with the keyboard open, VoiceOver and a real owner's uncoached timing; a live model selecting tools; authenticated persistence, cross-device recovery, private-data handling, and real provider cost. Those are separate gates, not implied by passing a mock.
