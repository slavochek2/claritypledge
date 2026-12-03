---
status: all-done
type: task
rank: 369
workstream: calls
created_date: '2026-12-01'
tags: [calls, migration, livekit, go-live]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: sonnet
exec_effort: medium
driver: heuristic
spec_review_hash: 2cf97b2b4a73d2f32f4c7a35acd3aee545281a7efcde9ad9f49674a02a6c2aa7
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-03
---

# P1750: Open in-app calls to everyone on prod (P1711 go-live)

## Problem

**Situation:** P1711 shipped room calls to prod behind a founder-only gate
(`chat_call_settings.founder_only = true`; only accounts in `chat_call_allow` get a pass). On
2026-12-01 the prod sweep was unblocked (vault secrets and `CALL_CRON_SECRET` set, call-pass
redeployed) and the founder completed a real call on prod.

> Founder, verbatim, 2026-12-01: *"Complete the call. It works on production. So... Let's do it."*

**Complication:** P1711's own go-live step (D9 "At go-live") was designed but never written: no
migration lifts the gate, and new chats still start with calls off (`calls_enabled DEFAULT false`,
P1688). P1711 also shipped with two waived Done-When items that it says must be done before calls
open beyond the founder's accounts: the Cost Budget's paid-tier decision, and the privacy items
(requirement 9). And the prod sweep was down because nothing listed the prod settings calls need.

**Question:** What has to be true, and what migration runs, to open calls to every signed-in user?

## Appetite

Blast radius: high, every dm, group and event chat gains working Call/Video buttons for every user,
on a metered vendor. Reversibility: high, one `UPDATE chat_call_settings SET founder_only = true`
returns every chat to founder-only at once (P1711 D9). Decision density: low, two founder calls
(wording approval, paid-tier stance), both already framed by P1711.

## Invariants

- Mirror chats never get calls (P1711 D9; `kind = 'mirror'` stays `calls_enabled = false`).
- The founder-only switch keeps working after go-live: setting it back to true must stop new passes
  for non-allow-listed users without any other change (P1711 D9).
- Fail closed: a stale sweep still refuses passes (decisions.md 2026-11-24 [product], P1711).
- The monthly hard limits in `_chat_call_limits()` are unchanged by this spec (90% of the free
  plan's minutes and data; decisions.md 2026-11-24 [product]: "No paid plan").

## Solution

1. **Go-live migration** (one file, idempotent):
   - `UPDATE chat_call_settings SET founder_only = false` (the table is a one-row singleton, `id boolean PRIMARY KEY` = true; the migration asserts exactly one row changed and raises otherwise).
   - New chats: a `BEFORE INSERT` trigger on `chat_conversations` sets `NEW.calls_enabled := (NEW.kind <> 'mirror')`.
     This overrides any value the insert passed, which is safe because no insert sets the column today
     (grep of `supabase/migrations` and `src`, 2026-12-01: only P1688's own functions read it; clients have
     no INSERT/UPDATE grant on it). The column default stays `false`. No trigger on UPDATE, so the
     founder's per-chat off switch (P1711 D9) still works after a chat exists.
   - A `CHECK (NOT (kind = 'mirror' AND calls_enabled))` constraint, so a mirror chat can never have calls whatever path writes it.
   - Backfill: `UPDATE chat_conversations SET calls_enabled = true WHERE kind IN ('dm','group','event')
     AND NOT calls_enabled` (P1711 D9: "turns calls on for every existing direct, group and event chat").
     Because this also undoes any chat the founder switched off by hand, the Pre-deploy Checklist lists
     those chats first and the founder confirms (none are expected: there is no UI switch).
   - `chat_call_allow` is left as is: it is what founder-only falls back to. (P1711 D9 called the list
     "a server secret"; it shipped as the `chat_call_allow` table instead, holding account ids only.)
2. **Pre-deploy Checklist** (below): every prod setting calls depend on, so the sweep outage of
   2026-12-01 cannot repeat on a fresh project.
3. **Privacy requirement 9 (P1711 D9), closed here:** read LiveKit's terms and the prod project's
   settings, and quote in this spec (section "Vendor terms") the media region and what LiveKit retains.
   If either differs from what `privacy.md` says, the paragraph is corrected before approval.
4. **Founder approvals** recorded in this spec: the call wording (P1711 D9 wording page) and the
   privacy paragraph already in `src/app/content/privacy.md` ("What passes through the call
   service", and the LiveKit row in "Who Processes Your Data").
5. **Cost Budget** (below): closes P1711's waived paid-tier item.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Monthly free allowance runs out, calls stop for everyone until next month | ACCEPT | Founder ruling 2026-11-24: accepted price of no spend |
| One account burns the shared allowance | MITIGATE | Existing per-person limits in `_chat_call_limits()` (450 min, 4,500 MB a month) |
| Transcription spend grows with call use (Gemini, paid, no cap) | MITIGATE | Existing budget-capped Gemini key; Cost Budget states the monthly formula |
| A new chat-creating path skips the default | MITIGATE | Test inserts one chat of each kind through each creating path and asserts the value |
| Sweep goes down again on prod | MITIGATE | Pre-deploy Checklist + existing CC003 "Calls are paused" fail-closed message |

**Non-Goals**
- Do NOT change any call UI, copy, limit value, or the call-pass function.
- Do NOT add an in-app switch for calls.
- Do NOT move to a paid LiveKit plan or self-hosted LiveKit.
- Do NOT delete rows from `chat_call_allow`.

## Pre-deploy Checklist

Prod, set by the founder (or the agent with the founder's keychain approval). Present on prod as of 2026-12-01
unless noted; tick each after re-reading it on prod before the migration runs.

- [x] Vault secret `chat_call_url` (call-pass function URL) (2026-12-03: present)
- [x] Vault secret `chat_call_cron_secret` (equals the function's `CALL_CRON_SECRET`) (2026-12-03: present; equality shown by the scheduled sweep getting 200 from the function)
- [x] Vault secret `chat_call_anon_key` (2026-12-03: present)
- [x] Function secret `CALL_CRON_SECRET`, and call-pass redeployed after any change to it (warm instances keep the old value) (2026-12-03: present, last changed 2026-12-01; sweep answers 200 since, so the running function has it)
- [x] Function secret `CALL_ENV` = `live` (2026-12-03: fingerprint equals that of `live`)
- [x] Function secrets `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` (prod LiveKit project) (2026-12-03: all three present)
- [x] The `chat_call_sweep` pg_cron job exists and is active on prod (2026-12-03: active, every minute)
- [x] `chat_call_settings` has exactly one row on prod; `chat_call_allow` holds the founder's accounts (so rollback keeps them working) (2026-12-03: one row, founder_only true; allow list has 5 accounts)
- [x] List of prod dm/group/event chats with `calls_enabled = false` shown to the founder; founder confirms none is a deliberate off (count only in public text) (2026-12-03: 0 such chats, so nothing to confirm (236 mirror chats have calls on; the migration turns them off))
- [x] `chat_call_sweep_state.last_ok_at` within the last 3 minutes immediately before applying the migration (2026-12-03: the sweep runs about every 15 minutes while no call is running, by design (idle_due); the apply command checks this age and refuses when it is over 3 minutes)
- [x] LiveKit prod project: data region read off the project settings, and Agent Observability confirmed off (2026-12-03: European Union (Frankfurt). Observability was ON; the founder approved switching it off, and it read off after a reload)
- [x] LiveKit project's Usage page checked; the reading goes to `.private/docs/usage/` (figures kept private) (2026-12-03: read; figures are in the private usage note)

## Cost Budget

Per `docs/technical/metered-services.md`. LiveKit Build plan (free, hard cap, no overage: registry row 2026-11-17).

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Service unit: participant-minutes ($0) | 60 per person per call-hour (a two-person hour = 120) | 60 x people in calls | 0 (migration tests make no calls) |
| Service unit: downstream data ($0) | two-person video hour: 60 x (0.6 + 5) = 336 MB received | 8 people, cameras on: 60 x 8 x 7 x 5.6 = 18,816 MB | 0 |
| Transcription (`gemini-3.5-transcribe`, paid) | 60 x $0.005 = $0.30 per recorded person-hour | 8 recording: 8 x 60 x $0.005 = $2.40 | 0 |
| Requests / log lines | unchanged from P1711 (one migration adds no timer or loop) | — | — |

**Monthly:** LiveKit $0 always (hard cap; passes refused at 4,500 of 5,000 minutes or 45,000 of
50,000 MB). 4,500 minutes = 75 call-hours at one person, about 37 two-person call-hours a month for
the whole user base. Transcription: transcribed person-hours x $0.30.
**Verdict today:** within the free plan. **At 10x** usage the allowance is used up early in the month
and calls stop until the 1st (accepted, 2026-11-24 ruling). The named upgrade is LiveKit Ship
($50/month, 150,000 minutes).

Founder, 2026-12-03: stay on the free plan; calls stop when the month's allowance is used up.

## Founder approvals

- [x] Call labels and messages (P1711 wording page) approved as they are (founder, 2026-12-03).
- [x] LiveKit media region and retention quoted in "Vendor terms" (requirement 9).
- [x] Privacy text corrected with the founder's approval (2026-12-03): connection records in the European Union (Frankfurt), up to 60 days; service logs and a copy with shortened IP addresses in the United States. No member notice: it is a correction of location in members' favour, and the 60 days were already stated.
- [x] Paid tier answered (founder, 2026-12-03): stay on the free plan; calls stop when the month's allowance is used up.

## Done-When

- [x] Migration applied on TEST (2026-12-01, self-hosted; dry run then migrate.sh; `p1750-calls-go-live.spec.ts` test a, 22/22 with P1711's spec): `founder_only` is false; zero dm/group/event chats with
      `calls_enabled = false`; zero mirror chats with `calls_enabled = true` (query output pasted).
      `[post-deploy]` same three queries on prod after the migration.
- [x] A test inserts one chat of each kind (dm, group, event, mirror) and asserts calls on for the
      first three and off for mirror. Because the trigger is on the table, every creating path
      (the ~20 `INSERT INTO public.chat_conversations` sites in migrations) is covered by construction;
      the test also creates a dm through `start_dm` (the RPC the app uses) as a path check.
      Not run before the migration was applied (the dry run showed the pre-state; the trigger did not exist), so the fail-first half is unshown.
- [x] Setting `founder_only = true` on TEST makes `chat_call_offered` return false for a
      non-allow-listed user and true for an allow-listed one, AND `chat_call_issue_pass` refuses
      the non-allow-listed user while every chat keeps `calls_enabled = true` (rollback proven at the
      pass, not only the button).
- [x] A mirror chat cannot hold `calls_enabled = true` on TEST: an UPDATE is rejected by the constraint (23514) and an INSERT is forced to false by the trigger.
- [x] (TEST, 2026-12-03: `p1750-calls-go-live.spec.ts` test e, 5 of 5 pass; the prod call below is still to be done) A non-founder test account sees Call/Video in a dm on TEST and gets a pass.
      `[post-deploy]` founder confirms one call with a non-allow-listed account on prod.
- [x] Pre-deploy Checklist and Founder approvals all ticked before the prod migration runs.

## Vendor terms

Read 2026-12-01 (LiveKit pages; livekit.io redirects to livekit.com).

- **Media route:** "LiveKit Cloud routes media over the shortest available path and doesn't retain it, so
  media can transit servers outside the EU"; connections "by default ... use the closest available server"
  (docs.livekit.io/deploy/admin/regions/data-residency). Region pinning is "available for customers on the
  Scale plan or higher" (docs.livekit.io/home/cloud/region-pinning), so not on our free plan.
- **Media retention:** User Content (voice and video) is "Deleted after delivery, except where required by
  law, or where Customer enables recording or logging" (livekit.com/legal/data-processing-addendum, Schedule 1).
  Exception: Agent Observability stores "session audio recordings" for "up to 30 days" (DPA; data-residency page);
  we run no LiveKit agents, and the Pre-deploy Checklist confirms it is off.
- **Connection data:** Telemetry (request and log data, metrics, traces) is "Retained up to 60 days from the date
  of collection by default" (DPA Schedule 1), stored in "the data region selected for Customer's project", except
  "service logs, and a reduced copy of event data with IP addresses truncated, are processed in the United States"
  (DPA §2.5). LiveKit "processes Personal Data in the U.S." under the EU-U.S. Data Privacy Framework
  (livekit.com/legal/privacy-policy).

**Against `privacy.md`:** "passes the audio and video on live and keeps them only as long as it takes to deliver
them" matches. The processor row says "Audio and video: LiveKit's nearest servers, not stored. Connection records:
United States"; that is right for service logs but connection telemetry sits in the project's data region, which
the founder reads off the prod project (checklist). Proposed fix, for the founder's wording approval: name the
project's data region alongside the United States, and add "kept up to 60 days".

## Rollback Plan

`UPDATE public.chat_call_settings SET founder_only = true;` (prod, founder approval). Calls return to
the allow list at once; `calls_enabled` values can stay. Non-founders then still see no Call/Video
button, because `chat_call_offered` also checks the allow list while founder-only is on. The trigger and
constraint can stay; they only matter while calls are open.

## Related

- P1711 (room calls, D9 go-live design, waived Done-When 3 and 4) · P1688 (per-chat switch) · P1749 (lazy livekit)
- decisions.md 2026-11-24 [product] "Room calls ship sound and video together on the free plan with hard limits"
