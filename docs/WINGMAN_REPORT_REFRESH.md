# Wingman standard report refresh

The existing Forge budget Worker checks production every three minutes. The scheduled handler gets a one-use ticket from a dedicated instance of the existing Durable Object and posts to the fixed Forge refresh route. The ticket expires after a minute. The route accepts no report parameters and returns only a state. Keep deploying the budget Worker before Pages.

The report service compares the saved summary against both raw KV inputs, `flags` (or legacy `pie_flags`) and `pie_brief`. It checks the brief's flag count, IDs and severities when available and rereads the inputs before saving. A same-day update to either input invalidates the old report. A changed article enters this report when the pipeline includes it in the brief or flags. The separate article index remains searchable.

The scheduler renews a matching report after 42 hours to leave six hours before KV expiry. A report question from an authenticated Wingman client can also request a missing or obsolete report. The shared lease expires after two minutes, with a 90-second propagation allowance after success and increasing retry delays after failures. Each revision can retry independently. Existing model limits, citation checks and the no-development path apply. Only the standard summary and its provenance are retained. Custom and specialty reports remain separate.

## Production checks

Use authenticated POST requests to `/api/wingman/report` with the existing owner header. Keep credentials and summaries out of public logs.

- An empty JSON object reads the current summary without generating one. A missing report returns 404 and a mismatched one returns 409.
- The body `{"check_status":true}` reads the last successful scheduled check and its timestamp. A stale timestamp warrants inspection of the budget Worker scheduled events.
- Wingman sends `{"refresh":true}` on report questions. A 202 means a generation is pending. The client waits up to 90 seconds. During a feed mismatch or provider failure it withholds obsolete evidence.
- To verify background operation after publication, check the read-only response for a new report ID and a scheduled trigger before sending chat requests. A subsequent unchanged check should retain that ID.

Ask Wingman to “Show me the latest intelligence report” to read the saved executive summary directly. This uses the same authorized freshness check and needs no second model call. A shared chat budget error or an uncited unavailable response can also show the saved summary. Wingman labels this display separately, renders the text literally and excludes it from subsequent model history.

## Model accounting and failover

The owner budget resets at midnight UTC. All providers share ceilings of 500,000 tokens per day, 200 requests per day and 20 requests per minute. The service reserves input bytes plus maximum output tokens before contacting a provider. Successful responses with valid usage replace that estimate with the provider's token count. Missing usage, provider failures and unsettled requests retain the estimate. Upgrading preserves all charges already recorded for the current UTC day. Token counts are a usage control. Financial cost depends on model, input and output mix, and provider billing terms.

General chat, Groq, and automatic report refresh each have 50,000 tokens and 10 daily calls protected within the total. Each group can also use common capacity. The server assigns the group. Only the automatic standard report path can use refresh capacity. A Codex capacity denial can trigger a shared Groq request when the budget service explicitly confirms room. The Groq proxy reserves its own usage before sending. Global limits, refusals, malformed input and authentication failures stop the request.

An authenticated POST to `/api/wingman/budget` returns counters and the UTC reset time. The total includes any conservative charges. Measured tokens reflect only successful settlements. This endpoint never resets the counter or exposes prompts or reservation identifiers.

Report questions prioritize the authenticated executive summary in both model prompts. For an uncited report response, Groq can make one additional metered attempt using the same evidence and question. An explicit request to display the report still opens the saved summary directly.
