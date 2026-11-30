# Money Chat: one planner, two ways to run it

Artha owns the tools, arithmetic, permission checks, and confirmation. The
model proposes a typed plan. It cannot execute a tool or write an entry.

| Path | Implementation | What it proves |
| --- | --- | --- |
| Deployed API code | One turn-scoped planner calls [Gemini 4 Hydrogen](https://aistudio.google.com/docs/models/gemini-4-hydrogen) via the [Interactions API](https://aistudio.google.com/docs/interactions-overview), with no automatic retries or alternate provider. | A valid typed proposal can advance a turn. Failed or ambiguous outputs do not become ledger writes. Credentials and data policy are separate from code deployment. |
| Optional local engineering harness | One [ADK](https://adk.dev/) `LlmAgent`, an in-memory runner, no plugins/tools/exporters, and a custom model bridge to that same planner. | The ADK event loop can run the same four server-authored examples without adding ADK to the production package. Offline results test wiring, **not** model quality. |

**Why not the ADK native transport?** In the inspected [2.15.1 request builder](https://github.com/google/adk-python/blob/v2.15.1/src/google/adk/models/interactions_utils.py#L2021-L2040), the native Gemini Interactions path forwards a previous interaction identifier and does not send an explicit `store` setting. Google's default is storage. Artha sends `store: false`, no prior interaction, no tools, and one strictly bounded request per decision. A turn has at most three outgoing attempts; timeouts and quota errors do not trigger a retry or a paid fallback. The application validates the full Pydantic schema even when only Google's supported schema subset is sent. Reconsider native ADK if it can preserve this wire contract in tests.

**Privacy limit:** turning interaction storage off does not waive the [Gemini free-tier data terms](https://aistudio.google.com/docs/terms), make confidential data eligible, or guarantee a project's quota. Do not use personal expenses to benchmark the free tier.

## Repeat the ADK check

From the repo root with Python 3.13:

```sh
uv run --no-project --isolated --with google-adk==2.15.1 --with-editable ./apps/api \
  --python 3.13 python scripts/eval_money_adk.py
```

The default makes **zero real model requests** and needs no credentials. Four fixture
responses exercise the real ADK event loop, real HTTP payload builder (mock transport),
and local output validation. To evaluate one real intent decision, explicitly use
`--scenario transfer --live` with `ARTHA_GEMINI_API_KEY` supplied privately and the
project's tier and quota verified. There is no free-text or file-input option.
