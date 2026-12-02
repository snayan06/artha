# Phone dashboard, capture reliability and home-screen launch

## What changed

- Read the month once, scan spending and income, then tap a category for its entries. Reset the filter without changing month. Current balances are for **all dates**, not the selected month. They start collapsed on a phone and expanded on a laptop. Source and account-management actions remain available.
- Phone tab labels sit beneath their icons in portrait; short landscape screens use the space horizontally. Important controls keep their tap targets instead of shrinking the text to fit more cards.
- An installed web app opens `/money`, allows rotation and uses a mask-safe Artha “A” icon. The app identity is unchanged. Chrome may offer a shortcut instead of installation. This does not add an Android widget or put financial data on the launcher.
- Sending shows a visible status and preserves the message on delivery failure. An expired deadline covers session retrieval, not just the subsequent fetch. Late sign-in completion cannot dispatch an expired write. Retrying the same send reuses its ID. A slow initial history response cannot replace a message already received locally. No new automatic save path.

## Verification

- The local Chrome dashboard fixture covered 320, 360 and 390 px portrait; 740×360 landscape; and 1440×900 desktop, in both themes, plus a densely populated narrow-screen fixture. The first ordinary category row must fit above the bottom navigation in portrait. Check category selection/reset, balances expand/collapse, touch targets, overflow, nav and console errors with `scripts/tests/dashboard-navigation.cjs`.
- Capture checks use synthetic data for delayed identity, cancellation before dispatch, stale history, clear retry and immutable message IDs. Testing live text interpretation uses the preview-only path and does not post an expense.
- Chrome's manifest and installability checks returned no errors in an isolated, non-incognito mobile-emulated profile with the production build. The 192 and 512 px PNGs were decoded and checked; this is not an installation on a physical S25.
- A read-only check on 2 December, India time, found both the public web route and API health route responding at 15:56. Between 15:10 and 15:56 the host logged 29 HTTP 200s and no HTTP 4xx/5xx. This is sampled traffic, not proof that every phone or stream succeeded, nor a diagnosis of an earlier 15–20 minute interval.
- On a physical Galaxy, install from Chrome, open the icon, enter an expense, inspect the draft, and leave without confirming unless it is an actual purchase. Then expand balances, apply and reset a category, and rotate. Real-device keyboard, launcher behavior and TalkBack/VoiceOver remain owner/device acceptance tests.
