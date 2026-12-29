---
status: all-done
type: bug
rank: 364
severity: low
date_reported: 2026-11-28
created_date: 2026-11-28
drafted_by: opus
exec_model: sonnet
exec_effort: medium
tags: [offline, metered-services, hidden-tab]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix]
completed_at: 2026-12-29
---

# P1741: Hidden tabs still send connection checks and reconnect re-reads

## Summary

A hidden tab sends the offline strip's connection checks, and can start a page re-read, which breaks the rule
that a hidden tab makes no metered requests. Found in a Gemini review on 2026-11-27, during the P1711 session.
The code was read to confirm it. It was not reproduced in a browser. Follows on from P1540, which added the checks.

## Root Cause

In `src/app/contexts/offline-status-context.tsx`, only the 20-second repeat check tests
`document.visibilityState`. Two other paths send a check without testing it:
- the confirmation check after a failed request, which runs as soon as the app is marked unreachable;
- the browser's `online` event listener.

The reconnect tick (`setReconnectTick`) also fires regardless of visibility. Pages that read
`reconnectTick` may then re-read while hidden. Whether each reader checks visibility itself was not verified
(UNVERIFIED). The readers include `point-detail-page.tsx`, `story-detail-page.tsx`, `letter-reading-page.tsx`,
`use-offline-read-state.ts` and `home-side-rail.tsx`.

## Invariants

- A hidden tab sends no request (`docs/technical/metered-services.md`, rule 3).
- P1540: one failed request is a hint, not a verdict, and the strip goes offline only once a health check also
  fails. Any response from the health check counts as reachable.

## Reproduction Steps

1. Open any page signed in and confirm the app is online.
2. Hide the tab (switch to another tab).
3. Make a request fail. For example, turn the network off and on, or block the API host in DevTools.
4. Observe in the Network panel: a request to `/auth/v1/health` goes out from the hidden tab. On recovery, pages
   reading the reconnect tick may re-read.

**Reproduction rate:** expected 100% from the code. Not yet run.

## Expected Behavior

While the tab is hidden: no health check and no reconnect re-read. When the tab is shown again, one check runs
right away, and any re-read follows it.

## Actual Behavior

A hidden tab sends health checks after a failed request or an `online` event. The reconnect tick fires while
hidden. When a hidden tab is shown again, nothing checks the connection until the next repeat check, up to 20 s
later.

## Affected Files

- `src/app/contexts/offline-status-context.tsx`: the confirmation check effect (about line 163), the `online`
  listener (about line 216) and the reconnect tick effect (about line 189).
- The readers of `reconnectTick` listed under Root Cause (suspected).

## Severity

**Low.** It costs a few requests per connection drop for each hidden tab and has no visible symptom.

## Fix Approach

Guard both check call sites with a visibility test. Add a `visibilitychange` listener that runs one check when
the tab is shown while the app is marked unreachable. This also fixes the up-to-20 s delay after the tab is shown.
Hold the reconnect tick while hidden and fire it when the tab is shown, or confirm that every reader already does.

## Acceptance Criteria

- [x] With the tab hidden and a request failing, no health check goes out until the tab is shown.
- [x] Showing the tab again while unreachable runs one check right away, not up to 20 s later.
- [x] No page re-read fires while the tab is hidden. One fires after it is shown, if the app reconnected.
- [x] A visible tab behaves as it does today (strip, confirmation, reconnect).

## Fix (2026-12-30)

In `offline-status-context.tsx`: the check after a failed request and the check on the browser's `online` event wait until the tab is shown, where one check runs at once if requests are still failing; the 20 s repeat stops while hidden and counts from that check. `reconnectTick` is held while the tab is hidden and handed out once on show, unless the connection dropped again by then; this covers every page that reads it, so none needed its own check. `use-tab-shown.ts` is the small hook behind it.

- **Accepted:** an outage that starts while the tab is hidden is confirmed only when it is shown, so the floating call window's transcript mark does not turn "offline" for it. The browser's own `offline` event still does that at once.

## Evidence

- `src/tests/p1741-hidden-tab-connection-checks.test.tsx`, with every request counted: 5 of the first 7 failed before the fix, all 10 pass now. The others pin what must not change (a visible tab, a tab where nothing failed, the wait between re-reads while the connection flaps).
- Every test that touches the offline strip, the check or the reconnect re-read: 1181 pass, 2 skipped as on main.
- Not run in a real browser: nothing on screen changes, and the requests are counted in the tests above.
