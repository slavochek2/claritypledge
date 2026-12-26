---
status: week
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
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1937: Clicking a name in a call's People panel makes you leave the call

## Summary

In a running call, clicking a person's name in the People panel opens their profile, and the person who clicked leaves the call. People click a row naturally, for example to try to unmute a muted person (P1865 D2: nobody can unmute someone else).

## Root Cause

Under investigation. The name is a link with `target="_blank"` (`CallPeoplePanel.tsx` lines 45-53), so the call's own tab should not navigate away.

Hypothesis (UNVERIFIED): the new tab loads the app signed in as the same account and joins the same call with the same identity. The call engine then reports `taken_over`, and the original tab lets go of the call (`use-direct-leave.ts`, the takeover effect at about line 88).

Cheapest disproof: open a profile link in a new tab during a call on TEST, then check whether the original tab's engine failure is `taken_over`, or whether that tab navigated.

## Reproduction Steps

1. On prod, two signed-in people are in a one-on-one call in a chat (`/chats/c/<id>`). The founder's case: the clicker was in an incognito window, the other person was muted.
2. The clicker opens People (2).
3. The clicker clicks the other person's name (blue link).
4. Observe: the clicker leaves the call.

**Reproduction rate:** seen once by the founder (2026-12-26 22:28). Not yet reproduced on TEST.

## Expected Behavior

The call goes on in the call's tab. [FOUNDER DECISION: should the name still open the profile in a new tab, or should the row stop being a link during a call?]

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

- [ ] In a running call, clicking a name in People leaves the clicker in the call, and the other person still hears them
- [ ] Opening any app page in a second tab of the same browser during a call does not end or take over the call in the first tab
- [ ] Regression test passes: `e2e/p1937-*.spec.ts`
- [ ] No console errors during the flow
