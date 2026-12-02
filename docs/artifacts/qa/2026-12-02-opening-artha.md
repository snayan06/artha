# Opening Artha on a phone

**Incident evidence (2 December 2026, India time).** Noon to 1 pm: the web host recorded 35 requests (28 HTTP 200, seven 304), and the API host recorded 72, all HTTP 200. The preceding half-hour had two 404s for the bare API root, not the setup routes. These project-wide records do not identify the owner's request, client-only stalls, or stream delivery. The cause of the original device incident is unconfirmed.

**Controlled reproduction:** On the previous deployment, a signed-in 390 px browser received two simulated 503s when opening setup. Clearing the fault, reconnecting and returning to the tab left the full-page failure on screen until a person tapped Retry connection. On recovery the app must show the same owner's chat, not login or a new ledger.

**Release scenarios:** transient setup recovery with the tab open, network restoration after being offline, foreground return, no automatic retry following access denial, stalled session lookup and later success, and missing legacy report while opening Money Chat. A recovery request only reads data; it cannot post money. Message timeline timestamps use the server's creation instant and India time, not the date described by the purchase or the phone's clock zone. A date-only source must not acquire an invented time.

**Phone checks still needing a person:** install the real Android home-screen icon, reopen after sleep, paste a code delivered to a real inbox, then look at a known chat entry and an earlier-dated purchase. Don't sign out of a working personal session solely to test; use a separate browser for the sign-in check.
