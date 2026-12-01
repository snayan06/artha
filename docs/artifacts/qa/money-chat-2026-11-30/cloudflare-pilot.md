# Money Chat: signed-in Cloudflare pilot

**1 December 2026 · Ready for practice and personal testing.** The live web and API addresses both served `e3504e38` ([release PR #69](https://github.com/snayan06/artha/pull/69)). The signed-in Cloudflare billing dashboard showed Workers Free. No billing plan changed. Access is limited to the two authorized owners; each browser needs its own opt-in.

| Check on the deployed app | Observed result |
| --- | --- |
| Sign in with the practice username and password | Opened Money Chat without an email link. No personal login or ledger was used for QA. |
| Type a ₹217 bus ticket from Practice bank | Produced an unsaved expense draft for 21,700 paise with the correct account. The pending draft was excluded from spending. |
| Confirm, then ask what was spent this month | The dashboard included the single confirmed entry. The answer was ₹217 with one supporting entry; that entry opened the matching receipt. |
| Preview a generated ticket image | The assistant suggested “Paid ₹217 for transport”. The image preview did not post a transaction. |
| Change or omit authorized access | A stale provider selection was rejected. A signed-in non-enabled owner could not access hosted chat or image preview. |
| Use the browser at phone and laptop widths | Enter submitted the phone question. The receipt opened; the dashboard rendered at 390 and 1440 pixels without horizontal overflow, framework overlays or browser errors. |

The release passed `make check` (297 web tests, 438 API tests, plus SQL, build and evaluation checks) and all required pull-request checks. Live samples used fictitious data. This does not establish universal categorization accuracy or uninterrupted free-provider availability.

**After this run:** the owner chose to use the username ledger for everyday tracking. The observations above are historical evidence, not a reusable fixture. Do not seed, reset, restore into or run write tests against that login or the owner's email login. Use the disposable, matched accounts required by `scripts/check_hosted_money_chat.py` for new hosted write tests. Earlier sample entries remain as recorded unless the owner chooses to change them.

**Scope of this run:** no historical transactions were imported, no personal balance was changed and no screenshots of private finances were used.
