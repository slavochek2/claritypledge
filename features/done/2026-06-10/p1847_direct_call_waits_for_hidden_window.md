---
status: all-done
type: bug
rank: 413
severity: high
workstream: C1
date_reported: '2026-12-14'
created_date: '2026-12-14'
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [calls, hidden-tab, realtime, observability]
disclosure: public
date_resolved: '2026-12-14'
root_cause: The join of an answered one-on-one call waited for a visible window, and was refused once the window was hidden
resolution: That one join goes ahead in a hidden window; every failed join is recorded
pipeline_ran: [create-bug, reproduce, fix, ship]
reproduce_artifact:
  test_file: src/tests/p1847-hidden-window-join.test.tsx
  root_cause: "The join of an answered one-on-one call waits for a visible window, and is refused or aborted when the window is hidden"
  confidence: high
  surfaces_in_scope: [caller-hidden-on-answer, person-called-hidden-after-accept, call-already-answered-when-placed]
  surfaces_deferred: []
  reproduced_at: 2026-12-14
spec_review_hash: 7f96c06b71e0158e3a1b6ccaf325040f745253dd6e2ec470755e6d021bf309ca
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-14
---

# P1847: A one-on-one call waits, or ends for both, when a person's window is hidden after the answer

## Summary

A one-on-one call sometimes cannot be accepted or started, and the caller can connect 12 to 16 seconds after the answer.

> Founder report: on accepting, something like "cannot accept the call right now" (exact words not remembered).

The closest text in the app is "The call cannot start right now." (join failure `unavailable`).

## Root Cause

**Proven: A.** Reproduced on TEST with really hidden windows before the fix: a caller minimised, or behind another tab, got no pass for as long as it was hidden (3 runs of 3); a person who minimised right after Accept got none either. C is ruled out for the measured calls. B was not seen in any of them, so it is not fixed here (filed to the task inbox). The three candidates were:

- **A. The window was hidden or fully covered.** `connectTo` waits for `whenVisible` before it joins. `requestCallPass` answers `unavailable` when the page is, or becomes, hidden, and `useCall.join` does the same before it connects. A failed join of a direct call is then hung up for both people.
- **B. The caller's tab missed the live "answered" event** and learned of it from a later re-read. There is no timed re-read while a ring goes out.
- **C. `call-pass` returned 503.**

### Evidence read from TEST on 2026-12-14 (read-only)

Seconds from the answer to each side's pass (`chat_calls` joined to `chat_call_passes`):

| Call | Person accepting | Caller |
|---|---|---|
| `25f98f8c` | 0.3 | 14.0 |
| `b61a5146` | 0.9 | 15.8 |
| `aba0d599` | 1.3 | 11.7 |
| `c02fb005` (the fast one, for comparison) | 0.9 | 0.9 |

- **For A:** in each slow call, the server's request log shows the caller's pass request in the same second as that tab's burst of "shown again" reads (pending invitations, shared canvases, letter counts, chats, calls). In the fast call there is no such burst.
- **Against B for these calls:** no realtime reconnect is logged between the answer and the caller's pass.
- **Against C:** all 130 `call-pass` requests from 04:55 to 07:20 UTC answered 200. Since the log begins (2026-12-09 11:06 UTC) the only 503 is one from the scheduled sweep, not a person.

### The calls of 2026-12-09, 07:02 to 07:21 UTC

They ended 2 to 10 s after the answer with `hung_up`. Whether those were failed joins or ordinary hang-ups **cannot be established**: a failed join and End call write the same end reason, passes are kept 2 days, the request log begins four hours later, and the sweep (once a minute) saw a connection in only one of them (`7cc79448`, the caller alone, 4 s after the answer).

## Invariants

- A hidden tab makes no background reads (metered-services rule 3). Only the join requests of a call the person just placed or accepted may be excepted.
- A join acts only for the direct call this tab is still in: ended, cancelled or signed out meanwhile means no join.
- The failure record carries a reason and timing only: no names, chat ids or content.

## Reproduction Steps

1. Two accounts that may call each other, each in its own browser window on the same one-on-one chat.
2. The caller presses Call.
3. The other person's window is brought over the caller's, so the caller's window is fully covered (or the caller switches tab or minimises).
4. The other person presses Accept.
5. The caller does not connect until their window is shown again.

Variant: the window of either person becomes hidden after the join has started. The join fails as `unavailable`, shows "The call cannot start right now." and ends the call for both.

**Reproduction rate:** 100% with a hidden window, 0% with both windows showing (TEST, two accounts).

## Expected Behavior

Both people connect promptly after the answer, whether or not their window is showing.

## Actual Behavior

The caller connects only when the window is shown again; a window hidden during the join ends the call for both.

## Affected Files

- `src/app/contexts/use-direct-call-flow.ts`: `connectTo` waits for a visible tab
- `src/lib/calls/call-pass.ts`: a hidden page is refused and aborted
- `src/lib/calls/use-call.ts`: `join` refuses a hidden page before it connects
- `src/app/contexts/call-provider.tsx`: passes the request through

## Severity

**High**: placing a call and switching window is ordinary behaviour, and the result is a call that seems dead or ends for both.

## Fix Approach

Founder decisions, 2026-12-14:

- Fix only a cause reproduced with a failing test.
- If A: a call the person just placed or accepted may make its join requests while its window is hidden. This is a narrow exception to metered rule 3 for that one join.
- If B: a bounded re-read while a ring is going out and the tab is visible.
- In every case: record why a join failed through the existing Sentry or Mixpanel setup, reason and timing only. No new table.
- Reuse existing wording. No layout change.

Related: P1711 (the hidden-tab wait), P1805 ("Too many tries", not part of this), P1799 (rewrites much of `call-provider.tsx`; keep the change there small).

## Scenario Audit

| Window hidden while | Before | Now |
|---|---|---|
| The caller waits for the answer | Waits until shown | Joins at once |
| The person called has just pressed Accept | Join refused, call ended for both | Joins at once |
| Call pressed, and the call was already answered | Waits until shown | Joins at once |
| The pass request is out | Aborted, call ended for both | Finishes |
| A Rejoin, or a group call | Waits, or is refused | Unchanged (outside the decided exception) |

## Cost Budget

One call needs one `call-pass` request per person, hidden or not, so a call that connects costs what it cost before. The exception allows at most 3 requests for one join, with backoff (asserted in `src/tests/p1847-hidden-window-join.test.tsx`). A hidden caller made exactly 1 request in the 10 s after the answer (at most 3, and nothing but `call-pass`, is asserted in `e2e/p1847-hidden-window-call.spec.ts`). The failure record is one Mixpanel event per failed join. Verdict: no new recurring traffic.

## Acceptance Criteria

- [x] The proven cause has a test that failed before the fix and passes after it
- [x] On TEST, calls connect promptly (both people hold a call pass within 5 s of the answer) in both directions between two accounts with both windows visible
- [x] On TEST, calls connect promptly (the same 5 s) with the caller's window hidden, and when the person called hides theirs right after Accept (what was really hidden and what was simulated is stated)
- [x] A window hidden during a ring asks only for that call's pass in the 8 s after the call connects, and reads nothing else
- [x] Cancel, decline, no answer, hang-up and sign-out during a ring still work
- [x] A join that fails is recorded with its reason and timing, and with no name, chat id or content
- [x] Existing call tests pass
- [x] No new wording, layout or database table

## Evidence (TEST, 2026-12-14)

`e2e/p1847-hidden-window-call.spec.ts`, two accounts in separate Chromium windows, 12 of 12 passed. Seconds from the answer to each person's pass:

| Case | Caller | Person called |
|---|---|---|
| Both windows showing, A calls B | 1.1 | 0.9 |
| Both windows showing, B calls A | 0.7 | 0.2 |
| Caller minimised | 0.6 (before the fix: never) | 0.2 |
| Caller behind another tab | 0.6 (before: never) | 0.2 |
| Person called minimises right after Accept | 0.7 | 0.1 (before: never) |
| Video call, caller minimised | 0.4 | 0.3 |

- **Really hidden:** minimised, and behind another tab (`document.visibilityState` was `hidden`, and stayed so until both people were in the call). **Not tried:** a window fully covered by another app's window. Chrome reports that as the same `hidden` state, which is the only thing the code reads. The browser was headless Chromium with stand-in microphones.
- The hidden caller sent one request: its call pass.
- Cancel, decline (caller hidden), no answer, leaving and sign-out during a ring passed in the same run. The older `e2e/p1711-chat-calls.spec.ts`: 14 of its 17 tests passed. Three fail, and fail the same way without this change: the mute button at 320 px, the Attach dialog, and the transcribing person's name at 375 px (all in the task inbox).
- TEST ran the `call-pass` function of the P1799 branch, which differs from main only in one publishing permission.
- `index.html` removes chat ids from page addresses before an event is sent (P1669), so the failure record does not carry one.

## Known Limits

- The failure record cannot tell a refused hidden page from a server that could not, when both give `unavailable` in a hidden window.
- `CallProvider`'s pass-through of the hidden exception is covered by the live test, not by a unit test.
