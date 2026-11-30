# Try the Money Chat concept

A clickable diary for a **fictional** owner, set on 30 November 2026 in India. **Money chat** is for typing notes; **Dashboard** is for finding entries and asking about them. **Saved conversations** is a secondary destination in the dashboard. The sample includes recorded spending and salary; local calculations use the confirmed entries in this browser. There is no sign-in, live model, bank connection, real image reading or external tracking. Do not enter personal data.

**Testing for the first time?** Use the [five-minute phone test and build checklist](../../../MONEY-CHAT-BUILD.md). It explains what works without an account, what remains to build and what must pass before you use your own money data.

## Open it

Download this whole folder (or clone the repository) and open **index.html** with its scripts and stylesheet beside it. GitHub's file viewer shows code rather than running HTML. For a phone on your trusted Wi-Fi, run the following from the repository root:

```sh
python3 -m http.server 53147 --bind 0.0.0.0 --directory docs/artifacts/ui/money-chat-pilot
```

Open **http://localhost:53147/** on the computer, or the computer's Wi-Fi IP and port 53147 on the phone. The computer must stay awake and the firewall must permit local connections. Stop the server with Ctrl-C. Only this static sample folder should be served. Each browser has its own sample ledger; this is not cross-device sync.

## Three things to try

1. **Capture without stopping.** Type “275 Zepto” followed by “85 bhel”. Choose a card for the first, edit its tags, then confirm. Reopen the page: the first has a receipt and the second is still a draft. Confirm the second using Cash. Search a tag on the dashboard.
2. **Receipt or balance?** Use the paperclip to choose a sample receipt or card statement. A receipt proposes spending; a card balance shows outstanding, limit and available credit. Edit or cancel first. Only confirmation changes the sample ledger; the card balance check does not count as an expense. These are preset examples, not image recognition.
3. **Ask the dashboard.** Open **Filters** and select Food & dining in November. Tap a merchant for its entries. Open **Ask about this view**, try “Which merchants?”, open the supporting entries and ask “What about October?” Try “How am I doing?” for a clarification, or “What is a budget?” for general education. Revisit a saved question from **Saved conversations**, then return to your dashboard. Unsupported questions should say so. For the reference totals in the brief, use a fresh private browser window *before* confirming test expenses.

## What to judge

Can you tell what is saved? Did it ask for anything unnecessary? Does the answer describe the entries you were actually looking at? Would you tap this link tomorrow instead of messaging yourself? The [product brief](../../product/2026-11-30-money-chat-pilot.md) explains how we will decide.

See the [fictional browser acceptance record](../../qa/money-chat-2026-11-30/README.md) for the versions, scenarios and views checked. A simulated width does not establish that this feels good on your phone with the keyboard open. This standalone preview tests the experience independently of the [chat UI choice](../../product/2026-11-30-money-chat-options.md); the [agent design](../../architecture/2026-11-30-money-chat-agent-contract.md) is a proposed next stage, not the engine behind this page.
