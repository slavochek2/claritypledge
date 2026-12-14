---
status: week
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
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1847: A one-on-one call waits, or ends for both, when a person's window is hidden after the answer

## Summary

A one-on-one call sometimes cannot be accepted or started, and the caller can connect 12 to 16 seconds after the answer.

> Founder report: on accepting, something like "cannot accept the call right now" (exact words not remembered).

The closest text in the app is "The call cannot start right now." (join failure `unavailable`).

## Root Cause

Under investigation; `/reproduce` records the verdict. Three candidates:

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
| `c02fb005` | 0.9 | 0.9 |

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

**Reproduction rate:** to be measured by `/reproduce`.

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

## Acceptance Criteria

- [ ] The proven cause has a test that failed before the fix and passes after it
- [ ] On TEST, calls connect promptly in both directions between two accounts with both windows visible
- [ ] On TEST, calls connect promptly with the caller's window hidden or covered (what was really hidden and what was simulated is stated)
- [ ] A hidden tab still makes no background reads
- [ ] Cancel, decline, no answer, hang-up and sign-out during a ring still work
- [ ] A join that fails is recorded with its reason and timing, and with no name, chat id or content
- [ ] Existing call tests pass
