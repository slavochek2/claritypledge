---
status: in-progress
type: bug
rank: 465
severity: high
workstream: calls
date_reported: '2026-12-26'
created_date: '2026-12-26'
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [calls, people-panel, profile-link, takeover]
disclosure: public
delivery_stage: reproduce
pipeline_ran: [create-bug, reproduce]
reproduce_artifact:
  test_file: e2e/p1937-reproduce.spec.ts
  root_cause: "Mechanism on prod not reproduced (new tab, hidden call tab, group chat and circle meeting all keep the call on TEST). The name is a target=_blank link, so a second tab of the app is opened during a call; founder decision: open the profile in the same window, where the call screen already minimises to the call bar."
  confidence: medium
  surfaces_in_scope: [call-people-panel]
  surfaces_deferred: []
  reproduced_at: 2026-12-26
---

# P1937: Clicking a name in a call's People panel makes you leave the call

## Summary

In a running call, clicking a person's name in the People panel opens their profile, and the person who clicked leaves the call. People click a row naturally, for example to try to unmute a muted person (P1865 D2: nobody can unmute someone else).

## Root Cause

**The prod mechanism is not reproduced (confidence: medium).** What is known:

- The founder's call was a **circle meeting** (`chat_calls` e33b77c4, 15:26:55-15:35 UTC; 22:28 is UTC+7), not a one-on-one. Its connection log shows the host dropped and rejoined twice and the member once inside two minutes.
- The name in People is a `target="_blank"` link (`CallPeoplePanel.tsx` 45-53), so every click opens a second tab of the app during the call.
- The takeover hypothesis is **killed**: no page load joins or resumes a call (the only automatic join is `MeetingLinkPage`, on `/m/<code>`), and a second tab never produced `taken_over` on TEST.
- On TEST, with the real call engine, none of these dropped the call: a new profile tab in an organisation group chat (headless and headed); the same with the call's tab forced hidden (Playwright keeps a covered tab `visible`, measured, so it is hidden by hand); a circle meeting with the member clicking the host and the host clicking the member.
- A **page reload** of the call's tab does drop the call: seen on TEST when the dev server reloaded every open page as the profile route first loaded (dev-only; a warmed dev server shows no reload, marker-checked). No prod cause of a reload was found: no deploy that day after 02:01 UTC, the service worker's controller change only checks for an update, the update toast is hidden during a call and never reloads by itself, and Sentry has no errors 15:20-15:40 UTC (control: the same query returns the previous day's errors).

**Fix shape (founder decision, 2026-12-26):** the name still opens the profile, but **in the same window**; the call goes on under the call bar, which returns to the call as everywhere else. Moving to another page already minimises the call screen (`useMinimiseOnNavigation`, `CallScreen.tsx`). No second tab is opened, whatever its effect on prod was.

## Reproduction Steps

1. On prod, two signed-in people are in a one-on-one call in a chat (`/chats/c/<id>`). The founder's case: the clicker was in an incognito window, the other person was muted.
2. The clicker opens People (2).
3. The clicker clicks the other person's name (blue link).
4. Observe: the clicker leaves the call.

**Reproduction rate:** seen once by the founder (2026-12-26 22:28). Not yet reproduced on TEST.

## Expected Behavior

The name opens the profile in the same window; the call goes on for both under the call bar, and Return to call brings the call screen back (founder decision, 2026-12-26: "still open - maybe not in tab but in same window with opportunity to go back to the call via top bar as everywhere else").

## Actual Behavior

> "clicking on profile people leave the call.."

## Affected Files

- `src/app/components/calls/CallPeoplePanel.tsx` lines 45-53: the profile link
- `src/app/contexts/use-direct-leave.ts`, about line 88: takeover lets go of the call (suspected)
- Suspected: whatever on a fresh page load joins or resumes a running call (not located yet)

## Severity

**High.** One natural click drops a person from a live meeting.

## Fix Approach

Reproduce first. If the takeover hypothesis holds, the fix is that opening any page in a second tab never joins or takes over a call already live in another tab. Fixing only this link is not enough: any second tab would do the same. Check the same pattern for other in-call links (chat messages, Add people).

## Acceptance Criteria

- [ ] In a running call, clicking a name in People opens the profile in the same window; the clicker stays in the call under the call bar, the other person still has them in the call, and Return to call brings the call screen back
- [ ] Opening any app page in a second tab of the same browser during a call does not end or take over the call in the first tab
- [ ] Regression test passes: `e2e/p1937-reproduce.spec.ts` (circle meeting, both directions, plus a hidden second tab)
- [ ] No console errors during the flow
