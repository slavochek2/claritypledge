---
status: qa
type: bug
disclosure: public
rank: 1
workstream: events
severity: high
tags: [calls, p1746, regression]
created_date: '2026-12-02'
date_reported: '2026-12-02'
delivery_stage: fix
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

No new metered request. The fix restores the pass path P1711 already budgets (one `call-pass` request and one engine
room request per person per join, with minutes bounded by the P1711 sweep and the month line); P1746 had turned those
joins into refusals, which cost a refused request each and a hang-up. Net traffic per call returns to P1711's figure, so
today's scale and 10x are as in P1711's Cost Budget. Tests (rule 6): the evidence runs below created and deleted 2 test
users per e2e run and ran 3 integration calls, inside TEST's free quota.

## Risks / Non-Goals

- ACCEPT: TEST's `chat_call_sweep_call` is still an earlier P1746 draft (the committed version is on prod). Out of scope
  here; re-applying the committed P1746 body on TEST closes it.
- DEFER: there is no e2e coverage of `online_cp` meeting rooms; the p1711 integration specs caught this one. The
  event host-seat boundary (`v_n >= v_cap - 1` while the host is away) has no automated test: reaching it needs ~90
  people with passes. Equivalence with P1746 was checked by diff, case by case (Opus review), not by a run.
- MITIGATE (release order): P1750 (calls go live, `founder_only` off) must not reach prod before this fix, or every
  direct call breaks for everyone on prod. P1750 does not redefine `chat_call_issue_pass`.
- DEFER: call-pass maps every 55000 to `refused`, so an internal PL/pgSQL fault reads as "you cannot join"; that is why
  this outage looked like an access refusal. Filed to the inbox (own error code for the switched-off refusal).

## Acceptance Criteria

- [x] A direct call connects: `e2e/p1711-chat-calls.spec.ts` "smoke|accepts" passes on TEST (failed before the fix with two 403s from call-pass). Evidence 2026-12-02: 2 passed, exit 0.
- [x] The second member joins a running non-event group call and the dm pass after Accept: `e2e/integration/p1711-room-calls.spec.ts` tests 2, 3 and 12 pass (tests 2 and 3 failed before, 12 could not run).
- [x] Event meetings still reserve the host seat: host and an RSVP'd attendee both receive passes (rolled-back transaction on TEST).

## Done-When

- [x] Migration applied to TEST and listed in `deploy-manifest.json` `test.migrations`.

Prod: the migration reaches prod through `/push` after `/ship p1760` (founder's OK); until then direct calls on prod stay refused.
