# Metered services — the cost budget every design states

**Spec:** [P1531](../../features/done/2026-06-10/p1531_metered_service_cost_gate.md)

We pay, or will pay, per request, byte, log line, instance-second or token. The same mistake
(a design that creates traffic nobody counted) has been found five times, each time on a bill or a
quota page. This doc is the **one owner** of the rules that stop it. Every firing point links here and
never restates the rules ([Reference Over Duplication](../../CLAUDE.md)).

**Usage, spend and quota figures for our own accounts are never written here** (public file). They
live in `.private/docs/usage/`. The limits and list prices below are the vendors' public plan terms.

## When this applies

A design touches a metered service when it does any of these:

- calls Supabase (REST, auth admin, storage, realtime, edge functions) from a timer, a loop, a retry or
  reconnect path, a script, a test helper, or per user or per row;
- adds or changes a Cloud Scheduler job, a Cloud Run service, or a ping against one;
- calls Gemini or transcription, or issues a key for either;
- creates, deletes or lists test users, or otherwise changes what an e2e run does to the shared
  Supabase organisation;
- adds a migration with a trigger, a function called per row or per request, a cron job, or a backfill;
- calls any other paid or quota-limited API or vendor. The registry gets a row for it in the same
  change (see below).

A copy change, a CSS change or a pure-local refactor does not. When none of the bullets above applies the
Cost Budget section is absent, and its absence is not a finding.

## Registry

Limits are copied from the vendor page on the date shown, never from memory. Re-read the page before
relying on a row for a decision, and whenever a row is older than six months.

| Service | Billing unit and limit | Read on | Source | Where usage is read | Guard |
|---|---|---|---|---|---|
| Supabase, Free plan (per organisation; since P1538 test has its own organisation, separate from prod's) | Egress 5 GB; cached egress 5 GB; database 500 MB per project; 50,000 MAU; storage 1 GB; 500,000 edge function invocations; 2 million realtime messages; 200 peak realtime connections; API and database logs kept 1 day | 2026-10-21 | [supabase.com/pricing](https://supabase.com/pricing) | Dashboard usage page; the /day free-plan reader (P1525); private readings in `.private/docs/usage/` | `e2e/p1522-idle-request-budget.spec.ts`; `scripts/measure-idle-requests.mjs` |
| Supabase, Pro plan (the upgrade) | From $25/month; 250 GB egress then $0.09 per GB; 250 GB cached egress then $0.03 per GB | 2026-10-21 | [supabase.com/pricing](https://supabase.com/pricing) | same | same |
| Supabase log ingestion | The pricing page as fetched states no ingestion figure, only the 1-day retention. Take the number from the dashboard usage page, not from memory | 2026-10-21 | n/a | Dashboard usage page; `.private/docs/usage/` | none yet (P1530) |
| Stripe (P1822 plans) | Per successful charge (Stripe's card fee); API calls, webhooks and Checkout Sessions are not billed | not yet read | [stripe.com/pricing](https://stripe.com/pricing) | Stripe dashboard | Daily `plan_reconcile` reads every subscription once (API calls, unbilled); `stripe-checkout` refuses a second subscription |
| Cloud Run | Request-based billing: "Cloud Run instances are only charged when they process requests, when they start, and when they shut down." Instance-based billing: charged "for the entire lifecycle of instances, even when there are no incoming requests." Idle window: "An instance will never stay idle for more than 15 minutes after processing a request" unless minimum instances keep it active | 2026-10-21 | [billing settings](https://docs.cloud.google.com/run/docs/configuring/billing-settings) | GCP billing report; `/slava:maintain:gcp-spend` | `scripts/scheduler-warm-check.py` (daily; flags a scheduled target pinged inside the idle window) |
| Cloud Run unit prices | Tier 1: $0.000024 per vCPU-second and $0.0000025 per GiB-second (CPU only during requests); free tier 180,000 vCPU-seconds, 360,000 GiB-seconds and 2 million requests per month; $0.40 per million requests beyond. **Provenance: a search summary of the official page; the page itself came back truncated to the fetcher. Verify on the page before using these in a budget** | 2026-10-21 | [cloud.google.com/run/pricing](https://cloud.google.com/run/pricing) | GCP billing report | as above |
| Cloud Scheduler | $0.10 per job per 31 days, prorated daily; 3 free jobs per billing account (not per project); executions are not billed. **Same provenance caveat as the Cloud Run unit prices** | 2026-10-21 | [cloud.google.com/scheduler/pricing](https://cloud.google.com/scheduler/pricing) | GCP billing report | `scripts/scheduler-warm-check.py` |
| Google Cloud Storage | Standard storage $0.020 per GiB-month in us-central1, first 5 GiB a month free; Class A operations (writes, deletes) $0.05 per 10,000 after 5,000 free; Class B (reads) $0.004 per 10,000 after 50,000 free; internet egress (worldwide, excluding Asia and Australia) free for the first 100 GiB a month, then $0.12 per GiB to 1 TiB, $0.11 after. **Provenance: Cloud Billing Catalog API, service 95FF-2EF5-5EA1, read 2026-12-09 (P1813); the public page renders its tables with JavaScript and cannot be fetched.** | 2026-12-09 | [cloud.google.com/storage/pricing](https://cloud.google.com/storage/pricing) | GCP billing report; `/slava:maintain:gcp-spend` | Bucket lifecycle rules (e.g. P1576 chat voice: 31 days) |
| Compute Engine (P1557 self-hosted TEST database, asia-southeast1) | E2 core $0.02690931 per vCPU-hour and E2 RAM $0.00360594 per GiB-hour; balanced persistent disk $0.11 per GiB-month; external IPv4 on a running VM $0.005 per hour (a reserved address not in use: $0.011 per hour); Cloud NAT per the network pricing page. Internet egress from asia-southeast1 (read from the same catalog 2026-11-28): premium tier, first TiB, $0.12 per GiB to Europe, the Americas other than South America, and most of Asia, $0.14 India, $0.15 Africa and Middle East, $0.19 Australia, Indonesia, South Korea and South America, $0.23 China; standard tier, the first 200 GiB a month free, then $0.11. E2 gets no sustained-use discount. Compute API calls are free of charge (P1584's hourly `getGuestAttributes` read). **Provenance: Cloud Billing Catalog API (service 6F81-5844-456A), not the page, which came back truncated** | 2026-10-26 | [vm-instance-pricing](https://cloud.google.com/compute/vm-instance-pricing) | GCP billing report; `/slava:maintain:gcp-spend` | Paid from credits; runway kept in `.private/docs/usage/` |
| Gemini API | Per 1M tokens, paid tier. `gemini-3.8-flash` and `gemini-3.6-flash`: $0.75 input and $3.75 output through 2026-12-31, then $1.50 and $7.50; cached input for the mirror agent is charged at $0.15 per 1M from 2027-01-01 (P1619 ledger rate, taken from the spec, not re-read on the pricing page; the reservation never assumes a cache hit). `gemini-4-argon`: $2.00 input and $10.00 output through 2026-11-30, then $4.00 and $20.00. `gemini-3.5-flash-lite`: $0.30 input (audio $0.30) and $2.50 output. `gemini-3.1-flash-lite`: $0.25 input (audio $0.50) and $1.50 output. `gemini-3.1-pro-preview`: $2.00 and $12.00 up to 200k-token prompts. `gemini-4-carbon` (the `/finish` and spec-review Gemini model): $2.00 input and $10.00 output through 2026-11-30, then $4.00 and $20.00 from 2026-12-01; not on the free tier (read on the page 2026-11-25, P1726). `gemini-3.5-transcribe`: $2.00 audio input and $12.00 output (the pricing page's estimate is $0.003/min audio + $0.002/min text, at 25 audio tokens/s; a test call on 2026-10-27 matched that rate). Free tier is listed for the flash and flash-lite models, not for the pro preview | 2026-10-27 | [ai.google.dev pricing](https://ai.google.dev/gemini-api/docs/pricing) | Per-key spend via `/slava:util:ai-keys` | Budget-capped keys (`/slava:util:ai-keys`) ClarityPledge Support (P1555): its own key, which carries its own spend cap at the provider, and `_support_limits()`: at most $0.0394 reserved per answer, 30 answers and $1.20 per person a day, $3.00 a day in total; every page load of a signed-in member makes one `support_my_access` call (kept until the page reloads). |
| OpenRouter (extra reviewer in /finish, `glm` slot, P1630) | Per token, prepaid credits; price varies by serving host. Model since 2026-12-24: DeepSeek V4.1 Flash (`deepseek/deepseek-v4.1-flash-1214`). `ask-model` uses zero-retention hosts only: $0.02 to $0.90 per 1M input, $0.10 to $3.65 per 1M output. Worst case for one review, at the dearest of those hosts with 30k tokens in and the full 131,072-token output cap: about $0.51. Until 2026-12-24 it was `z-ai/glm-5.3`: $0.07 to $2.80 input and $1.40 to $8.80 output across all hosts; P1630's budget took $0.08 and $3.60 as typical and $2.10 and $6.60 as the dearest zero-retention host | 2026-12-24 | [openrouter.ai/deepseek/deepseek-v4.1-flash-1214](https://openrouter.ai/deepseek/deepseek-v4.1-flash-1214) (endpoint listing) | `total_usage` on OpenRouter's /credits endpoint; private readings in `.private/docs/usage/` | Prepaid balance, no pre-check: with it empty the request fails, `ask-model` exits non-zero, and the reviewer is reported missing without blocking |
| Sentry (prod error reporting; `logDbError`, `Sentry.ErrorBoundary`, replay on error) | Developer plan (current): free, 5,000 errors and 50 session replays a month, no spend setting; the page states no overage price or over-quota behaviour, and the org's own usage page counts events past the quota as "Over Quota" (dropped). Team (the upgrade): $29 a month on monthly terms ($26 a month on annual terms), 50,000 errors, 50 replays, additional events "see pricing" | 2026-11-25 | [sentry.io/pricing](https://sentry.io/pricing/) | The org's Settings, Subscription page (usage per category, accepted and dropped); private readings in `.private/docs/usage/` | `beforeSend` filters (`src/lib/sentry-filters.ts`); no volume guard (P1730 added the registry row) |
| Mixpanel | Free: 1M events per month, 10K session replays per month, Query API access not available; querying pauses above 1M. Growth: first 1M events free, then $0.00028 per event on a 1M plan; 20K sessions included; no replay overage price stated | 2026-11-05 | [mixpanel.com/pricing](https://mixpanel.com/pricing/), [docs](https://docs.mixpanel.com/docs/pricing) | Mixpanel usage page; `Run-Query` on `$all_events`. Plan in use not yet checked | P1628 tags automation and stores no smoke replays |
| Microsoft Azure Translator (P1945 Translate button; free tier F0) | 2 million characters a month at no charge, then refused until the next month (documented as 403 with code 403001), never billed; at most 50,000 characters per text and 2 million an hour. The paid tier's price has not been read: read it before upgrading | 2026-12-28 | [service limits](https://learn.microsoft.com/en-us/azure/ai-services/translator/service-limits), [data, privacy and security](https://learn.microsoft.com/en-us/azure/foundry/responsible-ai/translator/data-privacy-security) ("Translator doesn't persist customer data submitted for translation.", page dated 2026-12-16) | `translation_usage` sums the characters per day | Ours: at most 10,000 characters a text. `take_translation_allowance()`: 20,000 characters per person and day, 10,000 per signed-out address and 20,000 for all signed-out readers together, 1.9 million a month for everyone. Translations of public stories and points are used for 30 days, so a second reader costs nothing |
| Mailgun (event emails: confirmation, reminder, starting soon, cancellation, update, removal) | Free: 100 emails per day ("a daily sending cap"). Basic: from $15/month, 10,000 emails/month included, then from $1.80 per 1,000. Foundation: $35/month after a free month, 50,000 included, then from $1.30 per 1,000. Scale: $90/month after a free month, 100,000 included, then from $1.10 per 1,000. The page does not say whether cancelling a scheduled message or API calls are billed; only extra emails and validations are named as billed | 2026-11-17 | [mailgun.com/pricing](https://www.mailgun.com/pricing/) | Mailgun dashboard sending stats; `email_send_log` counts by `email_type`. Plan in use not yet checked | `email_send_log` per send; P1700 removal email is at most one per removal (claim on `event_removals.notified_at`) P1555 "Ask the team": 3 sends per person and 30 in total a day (`_support_limits()`), one email per send. |
| LiveKit Cloud, Build plan (the call engine, P1688; free) | Per month: 5,000 WebRTC participant-minutes (one per connected person per minute, page visible or hidden); 100 concurrent connections (the quotas page words it "100 participants": connected agents and end-users across all rooms); 50 GB downstream data transfer. A hard cap, not an overage: "After you exceed it, new requests fail rather than incurring overage charges." One allowance for the whole account: "Free projects also share allowances and limits across all of a user's free projects." | 2026-11-17 | [livekit.com/pricing](https://livekit.com/pricing), [quotas and limits](https://docs.livekit.io/deploy/admin/quotas-and-limits/) | The project's Billing page in the LiveKit Cloud dashboard (`cloud.livekit.io/projects/p_/billing` — monthly usage table; `/settings/quotas` shows static concurrency limits only); the `/day` LiveKit reader (`cp.livekit`, P1747); private readings in `.private/docs/usage/` | Daily `/day` check `cp.livekit` (P1747; warns at 80% `low`, 100% `high`, shown in Monitoring); the per-chat call switch is off by default and only the database owner can turn it on; the development call page leaves after 30 minutes and after 2 minutes hidden (`src/lib/calls/`); since P1882 the test project is used only by the check before a call release (`npm run test:e2e:engine-cloud`, about 6 participant-minutes, by name only), because TEST's calls run on our own server (next row). Account-wide pass-refusal guard designed in P1711 (90% of minutes or data, per-person limits) was waived for the founder-only release and is tracked in P1750 / INBOX-433 before calls open beyond the founder |
| Our own LiveKit server (P1882; TEST calls only, on the self-hosted TEST machine) | No licence, minute or participant fee (open source, Apache 2.0). What it adds is the machine's internet egress at the Compute Engine row's price: up to 5.6 MB per received stream-minute with the camera on (P1750) | 2026-12-18 | [github.com/livekit/livekit](https://github.com/livekit/livekit) | GCP billing report; `/slava:maintain:gcp-spend` | Container limits (2 CPU, 2 GB) keep the database first; TEST keeps its own copy of the monthly call stop, and the hourly check warns at 80% |
| LiveKit Cloud, Ship plan (the upgrade) | From $50/month; 150,000 WebRTC participant-minutes then $0.0005 per minute; 1,000 concurrent connections; 250 GB downstream then $0.12 per GB. No hard cap on this plan: use beyond the included allowance is charged at these published rates (the vendor's quotas page) | 2026-11-17 | same | same | Daily `/day` check `cp.livekit` (P1747; reports overage past included allowance without treating it as a cut-off); paid-tier decision before calls open to anyone (P1750) |
| Firebase Cloud Messaging (P1738 push rings; so far only the throwaway proof project) | Price: the Spark (no-cost) plan column lists "Cloud Messaging (FCM)" as "No-cost"; the Blaze column states no FCM price. Send quota: "The default quota of 600k messages per minute" per project, counted in messages, not requests, over minutes not aligned to the clock; past it Firebase answers `429 RESOURCE_EXHAUSTED` until the next minute. Per Android device: "up to 240 messages per minute and 5,000 messages per hour"; collapsible messages: a burst of 20 per app per device, refilled 1 every 3 minutes. Neither page states a limit on token fetches or validate-only requests; a project's own limits for them are in its Google Cloud quotas (Service Usage API) | 2026-11-27 | [firebase.google.com/pricing](https://firebase.google.com/pricing), [throttling and quotas](https://firebase.google.com/docs/cloud-messaging/throttling-and-quotas) | Firebase console, Cloud Messaging reports; a project's plan with `gcloud billing projects describe`. The proof project's plan and quota readings are private (`.private/docs/usage/`); a production project's must be read before Part A | None in the proof: rings are sent one at a time by hand (`android/proof/send-ring.mjs`). Part A: P1711 D9 rate limits |
| Google Play Developer API (app releases, P1925 and P1928; free) | 3,000 queries per minute per bucket; publishing calls share one bucket. Listing releases (`tracks/*/releases`) also has its own limit, which Google does not publish: it answered "Listing releases quota exceeded" on 2026-12-25 after repeated runs | 2026-12-26, Google's quota list for the project (Service Usage API); the listing limit is not in it | [Play API quotas](https://developers.google.com/android-publisher/quotas) | Google Cloud Console quotas page; a refused read prints that error | `scripts/lib/android_release.py`: asks by hand-run command only, never on a timer; a refused read is `unproven`, never retried |
| Browser push services (P1812: Google, Apple, Mozilla, Microsoft) | No price, account or published message quota is involved in sending standard web push with our own VAPID key; a service may answer 429 and we do not retry. **Provenance: the protocol (RFC 8030, RFC 8292) has no billing; vendor pages not read.** | 2026-12-14 | [RFC 8030](https://www.rfc-editor.org/rfc/rfc8030) | `call-push` logs one count line per send | 1 push per person per chat in 10 minutes; `push_enabled` |
| Cloudflare Workers (claritypledge.com since 2027-01-02, P1990) | Free plan: 100,000 Worker requests a day, resets at midnight UTC, then page addresses answer an error (Error 1027) until the reset; 10 ms CPU per request; files in the folders listed in `scripts/cloudflare/worker/direct-paths.ts` do not count. Workers Builds: 3,000 build minutes a month. Workers Paid starts at $5 a month | 2027-01-02 | [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Workers pricing](https://developers.cloudflare.com/workers/platform/pricing/) | Cloudflare dashboard, Workers & Pages, claritypledge, Metrics | None: the daily limit is the stop, nothing is billed on the free plan |
| Vercel (the test host; this site until 2027-01-02) | Hobby: Fast Data Transfer "100 GB / month included", CDN requests "1M / month included"; a Hobby account is "limited to the usage caps and cannot purchase additional usage". Pro: "1TB / month included; then starting at $0.15 per GB" of Fast Data Transfer, CDN requests "10M / month included; then starting at $2 per 1M" | 2026-11-27 | [vercel.com/pricing](https://vercel.com/pricing) | Vercel dashboard, Usage | None: static files, served from its CDN |

Pages were read with a page-to-summary fetch tool. Check a number on the vendor page before a decision
rests on it.

A service not in this table that a design wants to use gets a registry row in the same change, sourced
from its pricing page and dated, before the design ships.

## The cost budget

A design that matches [When this applies](#when-this-applies) carries a `## Cost Budget` section with
this table. Every number shows its arithmetic. A number without arithmetic counts as missing.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | `N calls x M per call = ...` | | |
| Egress (bytes) | | | |
| Log lines | | | |
| Service unit (tokens, audio minutes, instance-seconds) x registry price | | | |

"Per test run" means one full e2e run or one script run, including users created and deleted.
Log lines count the failures a design provokes (rule 5), not only the successes.

Then three lines:

1. **Fits the plan limit today?** Quote the registry row and the arithmetic against it. Limits are
   monthly, budgets are per user, hour and run, so convert: per-user x active users, per-hour x 730, and
   per-run x runs per month. Write the conversion as a formula with named inputs ("active users",
   "runs per month"); the reviewer reads the current values from the registry row's "Where usage is
   read", so the values never enter a public file. The spec records the verdict (fits, or does not fit) and
   never the value behind it. For a row that lists a price and no cap (Gemini, Cloud Run), compare the
   projected monthly cost with the free tier or the spend the founder has accepted. For a row with no
   figure (log ingestion), take it from the dashboard; a limit that cannot be read makes the budget
   incomplete. A design that adds traffic while the organisation is already over that limit is
   over-limit for it; a design that reduces net traffic is not.
2. **Fits at 10x?**
3. **If either answer is no:** name the upgrade and its list price from the registry.

## The six rules

1. **Bulk operations run on the server as one batch:** a SQL function, one statement, or one RPC per
   batch. Never one or more API calls per row or per user. (Extends
   [db-access.md](../../.claude/rules/db-access.md) "Bulk Mutations Use SQL, Not Per-Row PATCH" from an
   agent's ad-hoc changes to code and scripts.)
2. **Polling, timers and schedulers need a written reason** naming why push, realtime or on-demand
   will not do. A scheduled ping states its interval against the target's idle or scale-to-zero window.
3. **A hidden tab makes no requests** (`document.visibilityState === 'hidden'`). Visibility checks are
   local only. **Nine exceptions.** First (founder decision 2026-11-15, P1529 INBOX-338): a recording that keeps
   capturing in a hidden tab uploads what it records: each audio chunk's first try, with the upload
   helper's own bounded retries inside it, while no earlier chunk is waiting to retry. Holding them
   would keep the audio only in the tab, where closing it loses the audio. Once a chunk's try has
   failed, the archive queue (the chunks behind it included) waits until the tab is shown.
   Second (decisions.md 2026-11-24, P1711): a room call keeps its sound and video connection while
   its tab is hidden, and nothing else (the chat's reads still pause). Its minutes are bounded on the
   server: a sweep ends every call at 60 minutes and refuses passes at 90% of the month's allowance.
   Third (founder decision 2026-12-11, P1825): the host of a meeting call with the floating call window open keeps
   the meeting's waiting list current while the main tab is hidden: one read every 4 s (at most 900 per hosted hour),
   plus one meeting-info read when the call goes live, so a knock shows in the floating window. Nothing else.
   Fourth (founder decision 2026-12-14, P1847): the join of a one-on-one call the person just placed or accepted
   goes ahead while the tab is hidden: at most 3 `call-pass` requests for that one join, with backoff. A Rejoin, a
   group call and every background read still wait until the tab is shown.
   Before such a join the app also reads once whether the call is being recorded, and once whether it is transcribed
   (P1799: nobody joins a recorded call without the notice): 2 reads before it
   connects; once connected it reads its recording state as every call does.
   Fifth (founder decision 2026-12-08, P1799): a call recording keeps working while its tab is
   hidden, during the call and after it, until that recording's segments are sent. Covered: uploading
   its segments (sound and picture), signing each segment (again only after a failed try), one clock
   reading a minute while it records (three quick samples, of which the fastest is kept), and one
   finish report per device. A recording lasts at most its call's 180 minutes, so its segments are a
   finite set. Retries are bounded: a failed segment waits 2 s doubling to 60 s, a failed finish
   report 5 s doubling to 5 minutes; a segment left in the browser 14 days is deleted, and the signer
   refuses (and the device deletes its copy) once the recording is deleted, expired or discarded.
   With nothing to send the queue only checks its own storage every 2 s, with no request.
   Sixth (founder decision 2026-12-25, P1920): a person's own press of End call in a one-on-one call, made in the
   floating call window while the main tab is hidden, sends its one `hang_up` at once, so the call ends for the other
   person too. A press is a person at the keyboard, not background traffic. The same holds (founder decision
   2026-12-26) for a press that starts a group, event or meeting call from inside a one-on-one (P1920 D3): its
   hang-up for the one-on-one goes out once the other call's recording check (and, for a recorded call, its question)
   has settled, even if the tab was hidden in between. The single retry after a failed try still
   waits until the tab is shown. While the hang-up is still owed (until its retry settles), a page close or a sign-out
   hands it to their own sender, which sends it once more (P1793's owed-request takeover). At most 3 requests per
   press: the first try, one retry once shown, one takeover. In the Android app a hang-up from a headset or from Android
   itself (P1949) often arrives with the screen locked. It takes only that person out and sends nothing while the other
   person is in the call (founder decision 2026-12-29, P1963); with nobody else in it, its one `hang_up` is sent in the
   same way. It may come with nobody pressing anything: it is allowed as one request per call ended, not as a press.
   This exception covers these presses only: the older hang-ups that also go out
   first try from a hidden tab (an answered join that failed, a switch to another one-on-one) predate it and are
   filed for a decision (INBOX-647).
   Seventh (founder decision 2026-12-27, P1908): someone in a group call who is moved between the main room and a breakout
   room (the rooms close, the host moves them, or their own press just before the tab was hidden) finishes that move while
   the tab is hidden: at most 6 `call-pass` requests per move (2 for a room, 4 for the main room), with backoff and jitter.
   Waiting would leave them in no room, and a call whose people all look elsewhere would end as empty. A first join, a
   refresh and every background read still wait until the tab is shown.
   Eighth (founder decision 2026-12-28, P1908): a person's own press of Leave in a call with open breakout rooms, made while the
   call's tab is hidden (the floating call window, or a headset's hang-up, P1949), sends its one `chat_call_leave` at once, so a host who leaves closes the
   rooms after 30 seconds. One request per press, no retry; if it fails, the sweep sees that they left. A leave nobody pressed (the
   "Are you still there?" countdown) sends nothing. A press is a person at the
   keyboard, not background traffic. A headset's or Android's hang-up may come without a press (P1963); it stays allowed
   here as one request per call left.
   Ninth (founder decision 2026-12-29, P1965): a person's own press of Stay in the floating call window, made while the call's
   tab is hidden, sends its one `chat_call_still_here` at once, so the meeting is kept. One request per press, no automatic
   retry; if it fails the window says so and the person can press again. The "still here" the page sends by itself as someone
   starts to be alone, and after a Stay, still goes from a visible tab only.
4. **Retries are bounded, with backoff and jitter.** Retry and reconnect code carries a request-volume
   assertion (decisions.md 2026-10-01 [process]).
5. **Error-driven control flow is counted:** a design that learns by provoking failures pays a log line,
   usually several, per failure. Count them in the budget.
6. **Tests count as traffic.** The test project spends its own organisation's free quota (separate from
   prod's since P1538; an overrun there restricts TEST), so an e2e design states its per-run cost,
   including users created and deleted.

## Severity (founder decision, 2026-10-21: blocking)

Reviewers apply these. A HIGH finding stops the ship.

| Finding | Severity |
|---|---|
| A design matching [When this applies](#when-this-applies) has no Cost Budget | HIGH |
| A budget number has no arithmetic | HIGH |
| A limit the registry row does not supply and the dashboard cannot be read for, so the budget cannot be checked | HIGH |
| The budget exceeds a registry limit at today's scale, and no upgrade is named and accepted by the founder | HIGH |
| The code or script breaks rule 1, 3 or 4. Counting the cost does not excuse these | HIGH |
| The code or script breaks rule 2, 5 or 6 without the written reason or the count that rule asks for | HIGH |
| Fits today, does not fit at 10x, and no upgrade is named | MEDIUM |
| A rule 2 or rule 6 reason is present but thin | MEDIUM |

## Incidents the rules come from

1. 2026-05-31: a 5-minute scheduler poll kept the GPU transcription service from scaling to zero
   (decisions.md 2026-05-31 "GPU idle-cost leak"). Rule 2.
2. 2026-10-01: a 10-minute ping inside the idle window billed 24 h a day for two weeks
   (decisions.md 2026-10-01 [technical]). Rule 2.
3. 2026-10-01: a retry fix made a request storm with every behaviour test green
   (decisions.md 2026-10-01 [process]). Rule 4.
4. 2026-10: the Supabase organisation went over its free plan on egress, cached egress and log
   ingestion. Rules 3 and 6.
5. 2026-10-21: a cleanup script deleted users one at a time and learned about blockers from errors, so
   each deletion also wrote error logs. Rules 1, 5 and 6.
