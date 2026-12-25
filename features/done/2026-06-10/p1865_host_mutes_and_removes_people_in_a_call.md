---
status: all-done
type: story
rank: 426
workstream: live
created_date: '2026-12-16'
tags: [calls, meetings, events, host]
disclosure: public
depends_on: [p1857, p1809]
related: [p1777, p1780, p1802, p1809, p1825, p1857]
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 668627ffd6c5dbb617e58c05dbdbc381d28645a4da01f613a61f7b0fcf7515bc
spec_review_vendors: [gemini]
completed_at: 2026-12-25
---

# P1865: A host can mute people and remove someone from the call

## Problem

**Situation:** In a group call the host can let people in (P1825), but once they are in, the host can do nothing about them. The People list only shows whose microphone is off. The one way to take somebody out is Remove in the meeting chat's Members list: it takes them out of the chat for good, and the call drops them only at the next server check, up to about a minute later. An event call has no such control at all.
**Complication:** One open microphone in a noisy room, or one person who should not be there, spoils the call for everyone.
**Question:** What is the smallest set of host controls that fixes this, working the way people know from Google Meet?

> Founder, 2026-12-16: "we give host extra functionality, like muting people, specific people or all people, you know, in Google Meet."

> "So the host can mute them, but they can unmute themselves."

> "let's keep it simple and reflect what we actually need and what not."

> On removing someone from an event call also cancelling their registration: "should it cancel? not sure.. what if its accidental? or they come back as you say but cant?" The founder then left the open points to the agent.

## Appetite

Blast radius: medium. The server function that lets every person into every call changes, and so does the code behind everyone's own Mute button. Reversibility: medium. The screen is a git revert; the database change is additive (one table, a check added to two functions). Decision density: none left, see Decisions.

## Decisions

| # | Decision | By |
|---|---|---|
| D1 | Three controls: mute one person, mute all, remove from the call. Only the host has them, and the server checks that on every press. | Founder; "only the host" follows Google Meet on personal accounts |
| D2 | A muted person can unmute themselves at any time. The host can never unmute anyone. | Founder |
| D3 | The host is the person who is host today: in a meeting or group made by people (chat kind `circle`), the member the server already treats as host; in an event's call, the event's host. Never whoever merely started the call, and never a restricted account. One-on-one calls and organisation group chats (kind `group`) have no host, so they get no controls. | Agent |
| D4 | **Remove applies to this call only.** It never cancels an event registration and never takes a member out of the meeting's chat. The person cannot come back into this call on their own; the host brings them back with "Let back in". The next call in the same chat starts clean. | Agent, delegated by the founder 2026-12-16, after the founder questioned cancelling the registration |
| D5 | A guest without an account (P1809) is different, because for a guest the call is the meeting (P1809 D10). Removing a guest takes them out of the meeting. They can ask to join again through the link, and the host admits or denies them as for any guest. So a removed guest is not in the "Removed from this call" list. | Agent |
| D6 | Muting and removing each ask once before they happen, as in Meet. | Founder (screenshots) |
| D7 | The wording below follows Meet's. | Agent, delegated |

## Solution

### 1. The People list, for the host

Everyone else's list stays as it is. For the host, each other person's row gets two controls to the right of the name, outside the link that opens the profile:

- **Microphone.** On: a blue microphone button, "Mute {name}". Off: today's crossed-out microphone, not a button.
- **⋮**, holding one item: "Remove from the call".

Above the list, beside its heading, the host sees **"Mute all"** while at least two other people have their microphone on. It is not shown otherwise, and never greyed out. It always means everyone in the call, whatever is typed in the search field.

The host's own row has no new controls. The controls are only in the People list, not on the video tiles.

### 2. Muting

- One person: "Mute {name} for everyone in the call? Only {name} can unmute themselves." Cancel / Mute. Afterwards the host sees "You muted {name}".
- All: "Mute everyone except you? They can unmute themselves." Cancel / Mute all. Afterwards: "You muted everyone". It mutes whoever is in the call at that moment. People who join later are not muted.
- The muted person sees "The host muted you. You can unmute yourself." and their own Mute button shows muted.

**A mute by the host must count as the person's own mute, everywhere.** Read in the code on 2026-12-16, not yet run: the call library does mute the track when the server asks, but our own state (`Session.muted` and the shared signal in `call-mute-signal.ts`) changes only when the person presses the button. So today their button would still say unmuted, and their transcript and studio recording would go on. The build makes a server mute go through the same step as a press: button, own tile, minimised call bar, floating window, transcript pause (P1802) and recording (P1799). It must hold when the mute lands while the person is still joining, or while the microphone is being switched or asked for again: a switch that finishes later must not turn the microphone back on.

### 3. Removing

- "Remove {name} from this call? They can't come back unless you let them back in." Cancel / Remove. In an event call one more sentence: "Their event registration stays."
- For a guest: "Remove {name} from this meeting? They can ask to join again."
- The person drops out within a few seconds and sees today's "You were removed from the call." A member also sees "Only the host can let you back in." and a Rejoin button. While they are still removed, Rejoin, and Join from the chat or the event page, answer with those same two sentences.
- The server also takes people out for other reasons (signed out, the month's calls used, the free plan's limit), and the call library reports all of them the same way. The sentence about the host shows only when the server confirms that the host removed them; the other cases keep today's screens.
- The host sees "You removed {name}".
- While anyone is removed, the host's People list has a last section, **"Removed from this call"**, with each name and **"Let back in"**, not filtered by the search field. Letting someone back in only allows it: the person presses Rejoin or Join themselves.

For everyone else and for the removed person's browser, a removal is an ordinary end of that person's call: their microphone, camera, transcript and recording stop as they do at any other end. Leaving a call does not end a listening round today, so the removal ends any open round the person is in, as removing a member from the chat already does.

### 4. When it does not work

- The request fails: "Couldn't mute {name}. Please try again." or "Couldn't remove {name}. Please try again." One request per press, no automatic retry.
- The person had already muted themselves or left: that counts as done, also within Mute all.
- Mute all reaches only some people: "Couldn't mute everyone. Please try again." The list shows who is still on.
- The person pressing is no longer the host: nothing happens to anyone, and the controls disappear.
- The removal is saved but the call server does not answer: the host sees that the person is removed, and the one-minute server check takes them out.

### 5. Server

- The controls are new request types of the existing `call-pass` function, which already holds the call server's keys, removes people, and mutes a screen share. Muting a microphone is new there: it does not read people's microphone tracks yet. The browser sends the action, the **call** and the person. It names the call, not the chat, so a late press never reaches the next call in the same chat. The function takes who is asking from their sign-in, never from the request body. Today it treats any signed-in request that carries `conversationId` as a request to join and ignores other fields. So an action request never carries `conversationId`: a server not yet updated then refuses it instead of starting a call.
- The database decides whether the person asking is the host (D3) of that running call and may still use its chat, at the moment of the press.
- A new table holds who is removed from which call. Browsers cannot read or write it directly. The host reads the names through a function, once per opening of the People list and after each of their own actions.
- A removal is written **first**, and only then is the person disconnected. Entry to a call (`chat_call_issue_pass`) and the one-minute check (`chat_call_sweep_call`) both refuse a removed person. Entry answers with its own reason, so the screen can say why.
- A guest's removal does what the meeting's existing removal does (`circle_remove`), then disconnects them at once. That function knows the host from the browser's own sign-in, so `call-pass` needs a server-side way into the same steps, not a copy of them.

## Invariants

- Only the host of that call can mute or remove, checked on the server at each press. Hiding the buttons is not the protection.
- Nobody can unmute, or turn on the microphone of, another person. No code path sends the call server an unmute.
- Muted means not transcribed and not recorded, whoever muted (decisions.md 2026-12-09, P1802). The only exception is a tab still running the old version, see Risks.
- Removing somebody from an event call never writes to `event_rsvps` or `event_removals`.
- Both re-created functions start from their latest definition on main at ship time, not from this branch's base (decisions.md 2026-12-12, P1805).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A join token lasts 5 minutes, so somebody who was just joining when they were removed, or a modified browser, can still connect | ACCEPT | The one-minute check takes them out again |
| The host removes the wrong person | MITIGATE | One question first, then Let back in |
| A browser still running the old version is muted by the host | ACCEPT | The others stop hearing them. Until they reload, their own button is wrong and their transcript and recording go on |
| Mute all is slow in a large event call (up to 90 people) | MITIGATE | One request from the browser. The function reads the people once and mutes several at a time |
| P1857 and P1809 change the same screens and the same removal function | MITIGATE | Built after both are on main |
| A removed member can still write in the meeting's chat | ACCEPT | Remove in the Members list exists for that |

**Non-Goals**
- Do NOT build Meet's Host controls panel (switches for who may share, speak, show video or react).
- Do NOT add "End the call for everyone", co-hosts, pin, or "don't watch".
- Do NOT add turning off somebody's camera or screen share.
- Do NOT keep people muted or stop them from unmuting.
- Do NOT change Remove in the Members list or on the event page.
- Do NOT send an email or a push to a removed person.

## Cost Budget

Assumption: 300 group calls a month, 2 host actions and 2 openings of the People list by the host in each.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Edge function requests | 1 per press; 2 presses per call | 300 x 2 = 600 a month; 600 / 730 = 0.8 | 10 presses |
| Database reads by the host's browser | 1 per opening of the People list + 1 after each action: 2 + 2 = 4 per call | 300 x 4 = 1,200 a month; 1,200 / 730 = 1.6 | 20 |
| Database reads by a removed person's browser (`chat_call_removed_me`) | 1 per call that ends for them as removed (a host removal or the one-minute check taking them out); at most 2 per call | 300 x 2 = 600 a month; 600 / 730 = 0.8 | 1 |
| Server test (`test-p1865-host-controls.sh`) | none | 0 | 1 SQL submission to TEST per run, one rolled-back transaction |
| Egress | under 1 KB per answer: 2 + 4 + 2 = 8 KB per call | 300 x 8 KB = 2.4 MB a month | 31 x 1 KB = 31 KB |
| Log lines | 1 per failed press, no retry | failures x 1 | 5 provoked failures = 5 |
| Call minutes (LiveKit) | 0 new; a removal ends minutes | 0 | 3 people x 5 minutes = 15 |

Requests from the function to the call server: mute one or remove = at most 2; mute all = 1 + one per open microphone, at most 1 + 89 = 90. The registry lists no charge for them.

1. **Fits the plan limit today?** Yes. 600 of 500,000 edge function requests a month = 0.12%. 2.4 MB of 5 GB egress = 0.05%. Call minutes: 0 new of 5,000.
2. **Fits at 10x?** Yes. 6,000 requests = 1.2%; 24 MB = 0.5%.
3. No upgrade needed.

## Acceptance Criteria

- [x] The host mutes one person: the others stop hearing them within 3 seconds, and that person's button, own tile and call bar show muted with the notice. — live e2e `e2e/p1865-host-controls.spec.ts` on TEST, 8/8, FUNCTIONS trusted: the host's tiles show them muted within 3 s (track state, not listened to); Unmute button, own tile mark, call bar and call screen notice seen
- [x] While muted by the host, that person's speech appears in neither the transcript nor the recording. After they unmute themselves, they are heard and transcribed again. — live e2e `e2e/p1865-host-mute-transcript.spec.ts` on TEST, 3/3, FUNCTIONS trusted, a spoken script as the microphone: transcript lines before the mute, none in 45 s while host-muted, lines again after unmuting; the speaker's own recorded track measured per second: before 0.151, muted 0.000 (max 0.000), after 0.161
- [x] Mute all in a call of four: the three others are muted, the host is not, and each can unmute. — live e2e `e2e/p1865-host-controls.spec.ts` on TEST, 9/9, FUNCTIONS trusted: host and three members; all three told, the host not; one unmuted themselves afterwards
- [x] The host removes a member from a meeting call: they are out within 5 seconds, see why, and pressing Rejoin or Join does not get them in. They still see the meeting's chat. — live e2e `e2e/p1865-host-controls.spec.ts` on TEST, 8/8, FUNCTIONS trusted: removed text within 5 s, Rejoin refused, the chat's composer visible after minimise
- [x] After Let back in, the same person presses Rejoin and is in. — live e2e `e2e/p1865-host-controls.spec.ts` on TEST, 8/8, FUNCTIONS trusted
- [x] A person removed from an event call is still registered for the event afterwards. — server: `scripts/test-p1865-host-controls.sh` on TEST PASS ("event registration ... hold"); the event page itself is the owed check below
- [x] A removed person can join the next call in the same chat. — live e2e `e2e/p1865-host-controls.spec.ts` on TEST, 8/8, FUNCTIONS trusted: removed, the call ended, then they started and joined the next call
- [x] A removed guest is out of the meeting, can ask to join again, and the host can admit them. — live e2e `e2e/p1865-host-controls.spec.ts` on TEST, 10/10, FUNCTIONS trusted: a signed-out guest admitted, removed (the meeting confirm), told so, out of People; reopened the link, asked again and was admitted (shots removed-guest-*)
- [x] Somebody who is not the host sees none of the controls; nobody sees them in a one-on-one call. — live e2e `e2e/p1865-host-controls.spec.ts` on TEST, 9/9, FUNCTIONS trusted: a member's People list has no controls; a one-on-one call shows none to either person
- [x] The controls work at 320 px, 375 px and desktop width: each is at least 40 px high, and a long name is cut off before a control is. — live e2e `e2e/p1865-host-controls.spec.ts` on TEST, 9/9, FUNCTIONS trusted: every control measured at least 40 px high and inside the panel at 1280, 375 and 320; names cut with an ellipsis (shots host-people-panel-*)

## Done-When

- [x] Server tests: mute, mute all, remove and let back in are each refused for a member who is not the host, for a person outside the chat, for a guest, and for a host whose role has passed to somebody else. A refused request starts no call and records no join. — `./scripts/test-p1865-host-controls.sh` PASS at 48704b88f (keys `refused_non_hosts`, `refused_former_host` all 42501; `refused_no_removal_rows` 0, `refused_starts_no_call`, `refused_records_no_join` true).
- [x] Server test: a removed person is refused entry with the new reason, and the one-minute check removes them if they are connected. — `./scripts/test-p1865-host-controls.sh` PASS at 48704b88f (`removed_entry_sqlstate` 42501:p1865_removed, `sweep_removes` ["sid-a"]).
- [x] Server test: an event removal leaves `event_rsvps` and `event_removals` unchanged. — `./scripts/test-p1865-host-controls.sh` PASS at 48704b88f (`event_rsvps_unchanged`, `event_removals_unchanged` true).
- [x] A test that fails before the fix shows that a server mute reaches the person's own button, transcript and recording, including while joining and during a microphone switch. — `src/tests/p1865-host-mute-counts-as-own.test.ts`: with the `TrackMuted` wiring switched off, 3 tests fail (in a call, while joining, during a microphone switch); restored, all pass.
- [x] Server test: an action sent to today's `call-pass` is refused and starts no call; an action for a call that has ended changes nothing in the next call. — `./scripts/test-p1865-host-controls.sh` PASS at 48704b88f (`ended_call_action` 42501, `ended_call_no_new_row` 0, `next_call_entry_ok`); main's `call-pass` answered an action body with 400 in a local Deno run.
- [x] A person taken out for another reason (signed out, limit used) never sees the sentence about the host. — `src/tests/p1865-removed-rejoin.test.tsx` "a removal that was not confirmed keeps today's message" and "reads nothing for any other end" pass.
- [x] The existing call, mute (P1802), admission (P1825) and recording (P1799) tests pass. — at 48704b88f: vitest p1688/p1799/p1802/p1809/p1825/p1857/p1865 suites 104 files, 1579 passed; `call-pass` Deno tests 130 passed. The live two-party E2E opt-ins were not run (they need this branch's `call-pass` on TEST, see the owed checks).
- [x] Browser check owed: a meeting call on TEST with this branch's `call-pass` deployed, as the host, People panel at 320 px, 375 px and desktop — Mute, Remove, Mute all and Removed from this call / Let back in; each control at least 40 px high, a long name cut before a control. — live e2e `e2e/p1865-host-controls.spec.ts` on TEST, 9/9, FUNCTIONS trusted; shots host-people-panel-*, host-removed-section-1280x800; Let back in exercised
- [x] Browser check owed: the same call as the muted person — the host-muted sentence on the call screen, the call bar and the floating window; unmuting works. — live e2e `e2e/p1865-host-controls.spec.ts` on TEST, 8/8, FUNCTIONS trusted; shots muted-one-*, muted-call-bar-375x812, floating window text read
- [x] Browser check owed: the same call as the removed member — the removed message and Rejoin on the call screen and the call bar; Rejoin refused until Let back in, then admitted. — live e2e `e2e/p1865-host-controls.spec.ts` on TEST, 8/8, FUNCTIONS trusted; shots removed-person-*, removed-call-bar-375x812
- [x] Browser check owed: an event call as the removed person — the event page shows the removed text and the registration stays. — live e2e `e2e/p1865-host-controls.spec.ts` ("An event call") on TEST, passed, FUNCTIONS trusted: the event page shows "You were removed from the call. Only the host can let you back in.", the RSVP row stays (shots removed-event-page-*)

## Pre-deploy Checklist

No new secret. `/push` applies the migration first, then deploys `call-pass`, and only then does the new screen reach people. Until `call-pass` is deployed, a press fails with "Please try again" and nothing else changes.

## Alternatives Considered

- **Removing from an event call also cancels the registration**, as Remove on the event page does. Rejected: one wrong tap would cost a person their place.
- **Removing without blocking.** Rejected: the person presses Rejoin and is back in two seconds.
- **Removing a member from the meeting's chat too.** Rejected for members: it is hard to undo in the middle of a call, and the Members list already does it.
- **The host's browser asks the other browser to mute itself.** Rejected: an old or modified browser could ignore it, and anyone in the call could send such a message.

## Related

P1777 (the People list; host controls were left out there as scope, not ruled out) · P1780 (the server already mutes a screen share this way) · P1802 · P1809 · P1825 · P1857
