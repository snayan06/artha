# What people use in Artha

**Decision this helps:** should we fix capture, improve screenshot reading, or spend time on dashboard discovery? Count a small number of deliberate actions and outcomes, rather than recording every tap or identifying the person behind a transaction.

## Read the pilot report

An operator with privileged SQL access can run the following **read-only** query in the project's Supabase SQL Editor. App sign-ins cannot read these totals. No analytics subscription, extra service or worker is required; this consumes ordinary requests and storage on the existing Supabase project, subject to its [plan quotas](https://supabase.com/pricing).

```sql
select action, sum(occurrences) as last_7_days
from artha_usage.daily_counts
where day_ist between (now() at time zone 'Asia/Kolkata')::date - 6
                  and (now() at time zone 'Asia/Kolkata')::date
group by action order by action;
```

For trends, select `day_ist, action, occurrences` instead and order by day and action. An absent action has no **observed** counts. The first measurement starts with this release; there is no backfill from chat or financial records.

| Question | Counters | Interpretation |
| --- | --- | --- |
| Are people successfully sending messages? | `chat_sent`, `dashboard_question_sent` | Messages acknowledged by the chat, not keystrokes. No content, no topics. |
| Is capture asking for too much help? | `draft_ready`, `batch_ready`, `clarification_shown`, `answer_shown`, `assistant_failed` | Review the mix before and after a change. A batch counts once, not once per line. Failure indicates an unfinished run, not its cause. |
| Do people save what they reviewed? | `entry_saved` | A chat confirmation returned a receipt. Not a financial record, exact purchase count, unique user, or trackable conversion. |
| Is the attachment path working? | `screenshot_sent`, `screenshot_read` | Compare attempted reads to validated responses. A read may still ask for more details. Assertions about image contents cannot be made from counters. |
| Is the dashboard helping people explore? | `dashboard_filters_opened`, `dashboard_entry_opened` | Deliberately opening filters or a transaction, not impressions, DOM text, account identifiers, or selected values. |

## Privacy and reliability

- One row per fixed action and **India calendar day**, with a count. No exact timestamp, event history, per-user ID, household, cohort, session, fingerprint, URLs, content, monetary values, screenshots or filenames in the counter table. No connection from counting to model training.
- Only signed-in clients can invoke a narrowly scoped increment operation. Authentication is checked for access, not saved as a reporting dimension. Regular hosting/authentication request logs are separate from this table; this design does not promise network-level anonymity.
- Settings → **Privacy & AI → Share usage counts from this browser** switches off first-party counts and existing Vercel site/performance events. Global Privacy Control and Do Not Track also switch collection off. This is a browser preference; set it separately on other devices. No attempt is made to associate a preference or past counts with a person.
- If offline, collection is unavailable, or the browser opts out, Artha drops counters without logging, queueing, or retrying them. No analytics dependency may block a ledger action. A small cap on simultaneous count requests protects the normal UI. Very low volumes, retries, and missing data make these directional signals only. Do not infer individual behavior, exact financial completion, funnel drop-off, or distinct user counts.
- On counted activity, buckets older than the most recent 90 India calendar days are pruned. If the app is idle, older aggregates remain until the next increment. No paid retention scheduler. Operator-managed backups and host logs have their own retention.
- Never add arbitrary event properties, document click listeners, amounts, route parameters, recipient names, raw debug payloads, session replay, or joins to ledger/customer tables to this feature. If finer research is needed, ask for a separately consented, time-bounded study.

## Release check

Apply migration `20261207010000_product_usage_counts.sql` before releasing the web. Run the rollback-only SQL contract `supabase/tests/013_product_usage.sql` against a disposable Supabase database. Verify one deliberate action from a designated test identity and compare aggregate counts on a quiet day; do not manufacture ledger activity on real accounts. A fresh deployment may show no counts before first eligible use.
