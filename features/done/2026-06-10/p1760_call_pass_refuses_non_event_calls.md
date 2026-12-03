---
status: all-done
type: bug
disclosure: public
rank: 1
workstream: events
severity: high
tags: [calls, p1746, regression]
created_date: '2026-12-02'
date_reported: '2026-12-02'
pipeline_ran: [create-bug, fix]
drafted_by: opus
exec_model: opus
exec_effort: high
related:
  - p1746
  - p1711
root_cause: >
  P1746 added a call-full check to chat_call_issue_pass that reads v_event.host_id whenever a call is already running.
  v_event is assigned only for an event chat with an event; preparing the IF condition resolves every record field's type,
  which fails for an unassigned record before AND can short-circuit, so any such call that already exists (every direct
  call, the second joiner of a non-event group call, an event chat with no event) raised 55000 'record "v_event" is not assigned yet'. call-pass answers 55000 as `refused` (403) and the client hangs up.
resolution: >
  New migration 20261202163238: the host id is copied to a scalar inside the event-meeting branch, and the call-full
  check reads it only for an event meeting. Otherwise the committed P1746 body unchanged.
completed_at: 2026-12-03
---

# P1760: Calls in chats are refused after P1746 ("You cannot join a call in this chat")

## Problem

Since P1746 shipped, a 1:1 call rings and is answered, then both people see "You cannot join a call in this chat." and
the call hangs up. Online-event meeting calls still work. Found by the founder in UAT on TEST; prod carries the same
function (P1746's migration is applied there), where calls in chats are a founder-only release.

## Appetite

One database function, one migration. Reverting it means re-applying P1746's body, which brings the outage back
(every answered direct call refused again); there is no safe rollback short of a further fix.

## Solution

Read the host id only inside the event-meeting branch (scalar `v_host`), so a call that is not an event meeting never
touches the unassigned record. Migration `supabase/migrations/20261202163238_p1746_fix_call_pass_unassigned_event.sql`.

## Cost Budget

The migration replaces a function called once per join (per request), so the gate applies. Inputs, read from the
registry rows' "Where usage is read" and never written here: **joins/month**, **call minutes/month**, **runs/month**.
Calls on prod are a founder-only release (`chat_call_settings.founder_only`), so the people who can join are the
allow-list.

| Measure | Per user (one join) | Per hour (one 2-person call, P1711's 60-minute cap) | Per test run |
|---|---|---|---|
| Requests | success path 5 (call-pass invocation + auth check + `chat_call_issue_pass` + engine room + name lookup) vs P1746's refusal 3 (invocation + auth + RPC): **+2 per join** | 2 joins x +2 = +4; sweep ticks as P1711 (unchanged by this fix) | As P1711's Cost Budget, per-test-run column, for `e2e/p1711-chat-calls.spec.ts` and `e2e/integration/p1711-room-calls.spec.ts` (fixtures, sign-in, ring, reads, cleanup). This fix adds no test file; the evidence reran those suites, so each run costs exactly P1711's figure |
| Egress (bytes) | one pass response, under 1 KB: 1 x <1 KB | 2 x <1 KB = <2 KB (media egress is P1711's, restored, below) | As P1711's per-test-run figure (same suites) |
| Log lines | one invocation line either way, plus the browser's OPTIONS preflight line as in P1711 (a known refusal returns 403 with no handler error log, `call-pass/handler.ts:215`): **0 change per join** | 2 x 0 = 0 | As P1711's per-test-run figure (same suites) |
| Service unit x price | LiveKit participant-minutes restored: 1 person x call minutes; Build plan $0 within 5,000/month, hard cap | 2 people x 60 min = 120 participant-minutes; $0 on Build | As P1711's per-test-run figure (same suites) |

1. **Fits the plan limit today?** Fits. Supabase Free: (joins/month x 1 call-pass invocation) against 500,000 edge function invocations;
   LiveKit Build: (call minutes/month x 2) against 5,000 participant-minutes, which fails closed (new requests fail,
   no overage). The fix restores the founder-only usage P1711 budgeted; it adds no traffic beyond that.
2. **Fits at 10x?** Supabase: fits (10 x joins/month x 1 invocation, compared with 500,000, at founder-only scale). LiveKit: P1711's
   own budget says 10x does not fit Build; this fix does not change that figure.
3. **Upgrade:** LiveKit Ship, from $50/month (registry), owned by P1750 before calls open beyond the founder. Not
   needed for this fix. TEST (rule 6): no new test file; each rerun of the P1711 suites costs
   what P1711's per-test-run column states.

## Risks / Non-Goals

- ACCEPT: TEST's `chat_call_sweep_call` is still an earlier P1746 draft (the committed version is on prod). Out of scope
  here; re-applying the committed P1746 body on TEST closes it.
- DEFER: there is no e2e coverage of `online_cp` meeting rooms; the p1711 integration specs caught this one. The
  event host-seat boundary (`v_n >= v_cap - 1` while the host is away) has no automated test: reaching it needs ~90
  people with passes. Equivalence with P1746 was checked by diff, case by case (Opus review), not by a run.
- MITIGATE (release order): P1750 (calls go live, `founder_only` off) must not reach prod before this fix, or every
  direct call breaks for everyone on prod. P1750 does not redefine `chat_call_issue_pass`. P1750's own pre-deploy
  checklist should name this as a prerequisite; P1750 is held in another worktree, so the founder is told rather than
  that spec edited from here.
- DEFER: call-pass maps every 55000 to `refused`, so an internal PL/pgSQL fault reads as "you cannot join"; that is why
  this outage looked like an access refusal. Filed to the inbox (own error code for the switched-off refusal).

## Acceptance Criteria

- [x] A direct call connects: `e2e/p1711-chat-calls.spec.ts` "smoke|accepts" passes on TEST (failed before the fix with two 403s from call-pass). Evidence 2026-12-02: 2 passed, exit 0.
- [x] The second member joins a running non-event group call and the dm pass after Accept: `e2e/integration/p1711-room-calls.spec.ts` tests 2, 3 and 12 pass (tests 2 and 3 failed before, 12 could not run).
- [x] Event meeting joins are not refused by the fix: the host and an RSVP'd attendee both receive passes on the same call (rolled-back transaction on TEST). The host-seat boundary itself is not shown by this; see Risks.

## Done-When

- [x] Migration applied to TEST and listed in `deploy-manifest.json` `test.migrations`.

Prod: the migration reaches prod through `/push` after `/ship p1760` (founder's OK); until then direct calls on prod stay refused.
