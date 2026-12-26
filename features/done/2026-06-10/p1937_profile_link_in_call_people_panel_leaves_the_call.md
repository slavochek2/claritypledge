---
status: all-done
type: bug
rank: 465
severity: high
workstream: calls
date_reported: '2026-12-26'
date_resolved: '2026-12-26'
root_cause: "Not reproduced on TEST; the name was a new-tab link, so every click opened a second tab of the app during a call"
resolution: "The name opens the profile in the same window: the list closes and the call screen gives way to the call bar (founder decision)"
created_date: '2026-12-26'
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [calls, people-panel, profile-link, takeover]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix, ship]
reproduce_artifact:
  test_file: e2e/p1937-reproduce.spec.ts
  root_cause: "Mechanism on prod not reproduced (new tab, hidden call tab, group chat and circle meeting all keep the call on TEST). The name is a target=_blank link, so a second tab of the app is opened during a call; founder decision: open the profile in the same window, where the call screen already minimises to the call bar."
  confidence: medium
  surfaces_in_scope: [call-people-panel]
  surfaces_deferred: []
  reproduced_at: 2026-12-26
completed_at: 2026-12-26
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

The founder's decision, as built (`CallPeoplePanel.tsx`): the name is an in-app link. A plain click closes the People list and minimises the call screen to the call bar, then opens the profile in the same window. The minimise is done by the click, not only by the route change, because after Return to call the same profile is already the page under the call (review round 1: that click did nothing). A Ctrl or Cmd click is left to the browser. A guest's panel never shows a link, read from the call itself as well as from the caller.

Other in-call links: only the People row linked a profile (`grep target="_blank"\|profilePath(` over `components/calls`, `pages/chat/call`, `pages/chat/meeting`). Calendar links lead to outside sites and chat-message links may too, so both keep opening a new tab. A second tab of the app during a call stays covered by the canary's hidden-tab test, which passes: no second tab was found to end a call on TEST.

## Cost Budget

Assumption: the canary runs as part of the full e2e run, at most 30 full runs a month, plus about 10 targeted runs while the area is worked on. The change itself adds no request: a click that opened a new tab (a full page load) now changes route in the same window. That removes one full app boot per click.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests (app) | 0 new; minus 1 page load per name click | 0 | measured on the canary (its browsers' requests to TEST's database server, counted by the spec): 310 per run; plus 2 test users created and deleted by the admin client |
| Egress (bytes) | 0 new | 0 | measured: 70 KB per run (response bodies and headers as the browser reports them) |
| Log lines | 0 provoked | 0 | 0 provoked failures |
| Call minutes | 0 new | 0 | TEST calls run on our own LiveKit server (registry row "Our own LiveKit server", P1882): no minute fee. 2 people x about 1.5 minutes = 3 participant-minutes of audio only (fake devices, cameras off). Machine egress: 2 received streams x 32 kbit/s (Opus voice, an assumption) x 90 s = 5,760 kbit, about 0.7 MB per run, taken as 1 MB below |

1. **Fits the plan limit today?** Yes. Supabase TEST (Free plan row: 5 GB egress, no request cap): (30 + 10) runs x 310 = 12,400 requests and 40 x 70 KB = 2.8 MB a month, 0.06% of the egress. Test users: 2 per run, deleted in the same run, so monthly active users stay far below 50,000. Call minutes: none against LiveKit Cloud (TEST uses our own server); its egress is billed at the Compute Engine row: 40 x 1 MB = 40 MB a month, inside the standard tier's free 200 GiB.
2. **Fits at 10x?** Yes: 124,000 requests and 28 MB of Supabase egress (0.6%), 400 MB of server egress.
3. No upgrade needed.

## Acceptance Criteria

- [x] In a running call, clicking a name in People opens the profile in the same window; the clicker stays in the call under the call bar, the other person still has them in the call, and Return to call brings the call screen back. Evidence: live e2e on TEST against the real call engine, `e2e/p1937-reproduce.spec.ts` 4/4 (circle meeting, member clicks host and host clicks member: no new tab, the clicked person's profile heading shown, call bar present, the other person's list still has the clicker, Return to call shows the call screen with the list closed, clicking the same name again minimises again, no page reload) and `e2e/p1777-call-devices-people-left.spec.ts` 5/5 (group chat, same checks); unit `src/tests/p1777-call-people.test.tsx` (plain click minimises and closes the list, Ctrl/Cmd click left to the browser, a guest gets no link). Screenshots of the profile under the call bar at 1280, 375 and 320.
- [x] Opening any app page in a second tab of the same browser during a call does not end or take over the call in the first tab. Evidence: canary test 4 (a second tab of the app open 15 s with the call's tab hidden): both still in the call, no reload. Limit: the prod drop was never reproduced, so this proves only what TEST shows (see Root Cause).
- [x] Regression test passes: `e2e/p1937-reproduce.spec.ts` (circle meeting, both directions, plus a hidden second tab). Evidence: 4/4 on the fixed branch; before the fix test 2 failed at the URL check (the profile opened in a new tab) and, after round 1's test change, at the same-name-again step.
- [x] No console errors during the flow. Evidence: each canary test and the P1777 profile test assert an empty console-error list after the profile and Return to call (passed). Two TEST 500s were seen once during setup in an earlier run and not since (known limitation below).

## Known Limitations

From review round 2 (recorded, not fixed, per `/finish`'s finish rule):
- The click handler does not check `defaultPrevented`; nothing above the list cancels a click today.
- The P1777 group test's new console check does not use that file's own filter for TEST's `fetch failed` and `favicon` noise, and the canary has no filter either: a passing 500 from TEST (seen once, during setup) would fail them.
- The guest rule is read both from the `profileLinks` prop and from the call's `held` flag (deliberate, two guards).
- Shift, Alt and middle-button clicks carry no unit assertion (Ctrl and Cmd do).
- The link's accessible name ("Open X's profile") leaves out You, guest and microphone off, as the new-tab label did before.
