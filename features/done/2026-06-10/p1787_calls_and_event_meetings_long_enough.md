---
status: all-done
type: task
rank: 387
workstream: calls
created_date: '2026-12-04'
tags: [calls, events, limits, livekit]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: 80dfdd2491135bb461901d915017fd34620d6948a0dd8da426484f726a2d8166
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-10
---

# P1787: Calls and event meetings last long enough for a 90 to 150 minute session

## Problem

**Situation:** Online event meetings, chat calls and room transcription each have their own time limit, set in different places.

| Surface | Server allows | Browser stops it at | Where |
|---|---|---|---|
| Online event meeting (P1746) | Event length + 15 min grace, at most 150 min (`_chat_call_limits()`: `event_grace_after` 15 min, `event_max_duration` 150 min; `supabase/migrations/20261201120000_p1746_meeting_rooms.sql`) | **65 min** | `EventMeetingRoom` uses the app-wide `CallProvider` call whenever `useRoomCall()` returns a context, and that call is created with `maxCallMs: ROOM_CALL_MAX_MS` (`src/app/contexts/call-provider.tsx:178`), which is 65 min (`src/lib/calls/call-config.ts:25`). The meeting's own 180-min `MEETING_BROWSER_LIMIT_MS` (`EventMeetingRoom.tsx:49`) only applies when no context exists. |
| Chat call (direct, group, event chat) | 60 min (`call_minutes` in `_chat_call_limits()`) | 65 min (`ROOM_CALL_MAX_MS`) | same files |
| Room transcription (the Transcribe banner in a room, and transcription started from a chat, which uses the same capture code via `src/app/contexts/capture-in-chat.ts`) | 180 min (`ROOM_MAX_DURATION_MINUTES`, `supabase/functions/transcribe-slice/handler.ts:45`; `MEMBER_CAPTURE_MAX_MINUTES`, `supabase/functions/gcs-signed-url/handler.ts:60`) | 180 min (`CAPTURE_CAP_MINUTES`, `src/app/contexts/room-capture-core.ts`) | already generous; out of scope |

decisions.md 2026-12-02 (P1746) already named the 65-minute browser cap on event meetings as an open follow-up ("`RoomCallProvider` still enforces `ROOM_CALL_MAX_MS` (65m)").

**Complication:** The founder is planning public online sessions (a small group that talks and listens, run on our own call with the Listening Game). A session planned for 60 to 90 minutes, which runs over, is cut by the browser at 65 minutes even though the server would allow the event to continue. Nobody can promise a live discussion ends on the minute.

> Founder, 2026-12-04, verbatim: "Isn't meeting room already possible to do up to 150 minutes or something? If so, then we need to... Our calls and video calls also to be long enough, right? And also, transcribe started from chat has also a limit. It has to be very generous, like 150 minutes or so. Do we need to adjust all of that? ... Because we cannot guarantee that it doesn't go over, right? And why would we cap it to 60 minutes? I thought we already passed that limitation, but it seems we are not. So, yeah, we need to fix that."

**Question:** Make event meetings honour the server's window (up to 150 minutes), and decide how long an ordinary chat call may last, without breaking the free-plan cost guard.

## Appetite

- **Blast radius:** medium. Every call and every online event meeting goes through the same call provider; a wrong limit either cuts calls early or lets them run unattended.
- **Reversibility:** high. A change to the shared call provider, its constants and one SQL limits function; revert or a follow-up migration. Not only constants: the app-wide `CallProvider` creates one call with a fixed `maxCallMs` before it knows whether the target is an ordinary chat or an event meeting, and `useCall` times `maxCallMs` from the moment of joining, not from the meeting's start.
- **Decision density:** three founder decisions (chat-call length, call plan, the host's per-person monthly limit), below.

## Solution

1. **Event meetings follow the server's window.** The browser stops an event meeting when the server's close time for that meeting is reached (event start + length + 15 min grace, never later than event start + 180 min; the server's `event_max_duration` moves from 150 to 180 minutes), measured against that close time, not as a fixed duration from the moment a person joined. A person who joins 20 minutes in is not cut 65 minutes later. Whichever call object serves the meeting (the app-wide provider or the meeting's own), the limit it applies is the meeting's, not the chat call's. A host who edits the event's length live (the server already re-syncs `ends_at`) should not be cut at the old time.
2. **Every call can run to 180 minutes.** Founder decision 2026-12-04: "make sure all calls meeting or 1-on-1 or whatever call it is - channel or not - all able to go to 180 minutes". This covers direct, group and event chat calls (`call_minutes` 60 → 180) and event meetings (item 1). Server (`call_minutes`) and browser (`ROOM_CALL_MAX_MS`) are changed together. The browser limit stays a few minutes behind the server's end ("behind" means LATER: the browser's own limit is a backstop that fires 5 minutes after the server's end, 185 vs 180, never before it), as P1711 D7 designed it (`call-config.ts`: "a room call's own browser limit, behind the server's 60-minute end"), so the server stays the authority.
3. **Transcription keeps its 180-minute cap, and a 180-minute call must still be fully transcribed.** The room's capture cap counts from the room's creation and the sweep rolls a room into Part 2 at 176 minutes (`room-capture-core.ts`). An event meeting opens 45 minutes before its start (item 7), so a meeting that runs to start + 180 can outlast one capture room. Verify on TEST that a transcription running past 176 minutes continues into Part 2 without losing speech, for an event meeting and for a chat call; change the capture cap only if it does not.
4. **The unattended-call guards stay.** Room calls and event meetings already run with no hidden-tab limit (`hiddenMaxMs: null` in both `call-provider.tsx` and `EventMeetingRoom.tsx`), so a call left in a background tab is stopped only by the server: its end time and the stale-call sweep (`sweep_stale`, `idle_stale` in `_chat_call_limits()`; these check that the sweep itself is alive, not whether anyone is talking). A longer limit lengthens that exposure; do not remove the sweep.
5. **The per-person monthly limit.** `_chat_call_limits()` also limits each person to `person_minutes` = 450 call minutes a month (enforced in `chat_call_issue_pass`). The host attends every session, so 450 / 90 = 5 sessions of 90 minutes, or 450 / 150 = 3 sessions of 150 minutes, lock the host out of calls for the rest of the month while the shared pool still has minutes. At 180 minutes: 450 / 180 = 2.5 sessions. Founder decision 2026-12-04: exempt the founder's own production account from `person_minutes` ("you can exempt me"). The account is identified privately (`.private/`), never by email or id in this public spec; the shared monthly pool (`month_minutes`) still applies to every call. The per-person share is two limits enforced as one refusal (`share_used`, CC006, in `chat_call_issue_pass` and again as a removal in `chat_call_sweep_call`): `person_minutes` 450 and `person_mb` 4,500. A host in a 90-minute session with 7 other cameras on is credited about 90 x (7 x 0.6 + 7 x 5.0) = 3,528 MB, so exempting only the minutes would still lock the host out after about 1.3 sessions; the exemption covers both halves of the per-person share, at pass time and in the sweep. The shared pools (`month_minutes`, `month_mb`) still apply.
6. **A person alone in an event meeting is asked whether they are still there.** Founder 2026-12-04: "if it's just one person in the call, then we can cut him down after a while... after 30 minutes, he would have to acknowledge he's there, otherwise he's kicked out... or even after 20 minutes if 1 person". Founder decision 2026-12-04: after 20 minutes alone, a dialog asks "Are you still there?" with one button, "Stay", and a 60-second countdown; pressing Stay continues the call and restarts the 20 minutes, no answer ends the call for them. Anyone joining resets the clock. Enforced by the server's sweep, not only the browser, so a closed laptop with an open tab is also ended. `[FOUNDER DECISION: the dialog's exact wording.]` This is what makes 180-minute limits safe for the free plan's minutes. **Scope, founder decision 2026-12-09 ("event meetings only"):** chat calls already end on the server when one person is left (a group or event-chat call after 5 minutes alone, a direct call 60 seconds after the other person leaves; `chat_call_sweep_call`, `20261201120000_p1746_meeting_rooms.sql`), and those rules stay as they are. Event meetings are the one surface exempt today (a person alone is never cut before the meeting's close), so the 20-minute Stay check replaces that exemption for event meetings only.
7. **Event meetings open 45 minutes before the start** (founder 2026-12-04: "maybe we make it open 45 min before start to be on safe side"), so a person who skipped preparation can do it in the room before the session; `event_open_before` 30 → 45 minutes. Minutes count only while people are connected, so an earlier open costs nothing by itself.

## Build notes (from the 2026-12-09 spec review)

- **Browser limit for event meetings.** The browser's time limit is set once, at join (`startCallLimits`), and the app-wide call does not know the event. The meeting therefore passes the event's absolute ceiling with the join: the browser stops the call no earlier than event start + 180 + 5 minutes, and no earlier than its own 185-minute limit from join. The server ends the meeting at its real close time (including a live edit of the length), so the browser never cuts before the server.
- **Grace at the ceiling.** `LEAST(start + length + 15, start + 180)` means an event of 165 minutes or longer gets less than 15 minutes of grace. This is the ceiling working as designed, not a change to the grace.
- **Stay reaches the server.** A new signed-in function records "still here" for the caller's running event meeting (`chat_call_watch.alone_ack_at`); the sweep ends an event meeting for being alone only when the later of `alone_since` and that acknowledgement is 21 minutes old (20 minutes plus the 60-second countdown). The browser counts its own 20 minutes from when it sees nobody else, so its dialog always shows before the server's end; the sweep runs once a minute, so the server's end lands 21 to 22 minutes after the person was last seen with company.
- **Where the exemption lives.** A new table of exempt accounts, empty in the migration; the founder's row is inserted on production by hand from `.private/`, never committed. Both share checks (pass time and sweep) skip a listed account.
- **Open-time copy.** "Opens 30 minutes before start" becomes "Opens 45 minutes before start".
- **Drift test** also covers `call_minutes` against `ROOM_CALL_MAX_MS`.

## Cost Budget

LiveKit Cloud, Build plan (registry row in `docs/technical/metered-services.md`, read 2026-11-17): 5,000 WebRTC participant-minutes a month, hard cap, one per connected person per minute. The app stops issuing passes earlier, at its own `month_minutes` limit of 4,500 (`_chat_call_limits()`). P1750 (decisions.md 2026-12-03) chose to stay on the free plan.

| Measure | Per session | Per month |
|---|---|---|
| One 60-min session, 8 people | 8 x 60 = 480 participant-minutes | 4,500 / 480 = 9.4 sessions before calls stop for everyone |
| One 90-min session, 8 people | 8 x 90 = 720 | 4,500 / 720 = 6.25 sessions |
| One 150-min session, 8 people | 8 x 150 = 1,200 | 4,500 / 1,200 = 3.75 sessions |
| Weekly 90-min sessions, 8 people | 720 x 4.3 weeks = 3,096 | leaves 4,500 - 3,096 = 1,404 for every other call that month |
| Daily 90-min sessions, 8 people (the founder's stated direction: weekly, rising towards daily) | 720 x 30 = 21,600 | 4.8 x the app's limit; needs the Ship plan |
| Ship plan | from $50/month, 150,000 participant-minutes included | 21,600 / 150,000 = 14% of the allowance |

Per person: `person_minutes` = 450 a month. The host at every session: 450 / 90 = 5 sessions of 90 minutes, 450 / 150 = 3 of 150 minutes, before the host's own calls are refused (Solution 5).

Longer limits do not raise cost by themselves; they let a session that runs over keep going. The real driver is how many sessions run.

Founder decision 2026-12-04: stay on the free plan until the minutes run out in practice; then choose between the Ship plan and running the open-source call server on our own machine (a separate decision, not this spec). This spec does not change the plan or the `month_minutes` guard.

Test runs: the e2e and unit tests use the existing stubbed call engine; a live check is one short real call on TEST, under 10 participant-minutes.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A longer cap lets a forgotten call run longer and spend minutes | MITIGATE | Room calls have no hidden-tab cap today; keep the server's end time and stale-call sweep; only the ceiling moves |
| The host hits the 450-minute per-person monthly limit after 3 to 5 sessions | MITIGATE | Founder decision in Solution 5 |
| Server and browser limits drift apart again | MITIGATE | Change both in one change; a test reads the limits from the migration and compares them with the TypeScript constants (the drift Done-When item) |
| More sessions exhaust the free plan mid-month, ending calls for everyone | ACCEPT until the founder decides the plan | Cost Budget above gives the arithmetic |
| Existing tests pin 65 or 60 minutes | ACCEPT | Update the tests that encode the old limit deliberately, never to make a red test pass |

**Non-Goals**
- Do NOT change the transcription caps unless the Part 2 check in Solution 3 fails.
- Do NOT change the call plan, `month_minutes` or the people-per-call limits. `person_minutes` changes only if the founder decides so (Solution 5).
- Do NOT change the event meeting's grace (15 min after).

## Done-When

- [x] On TEST, an online event of 120 minutes keeps its meeting running past 65 minutes and ends at the event's end plus grace. A way to verify this without waiting two hours (an injectable clock or a dev-only override for the call timer) is part of the work; none exists today for `useCall`'s timer. Evidence: e2e/integration/p1787-call-limits.spec.ts test 2 on self-hosted TEST (120-min event: ends_at = start + 135 min); the browser side by fake timers in src/tests/p1688-use-call.test.ts ("an event meeting joined early is not cut before its latest end"), which fails when the floor is removed from call-join.ts (control run).
- [x] An event meeting never runs past the event's start time + 180 minutes, and a person who joined late is not cut before the meeting's close time. Evidence: integration test 2 (240-min event: ends_at = start + 180) and the same p1688 unit test (joined 45 min early, still in call at 229 min, ended by 231).
- [x] A direct, group and event chat call each run past 65 minutes and end at 180 on the server, with the browser limit a few minutes behind (P1711 D7). Evidence: _chat_call_limits().call_minutes = 180 read back on TEST in the rolled-back dry run; chat_call_ring (direct) and chat_call_issue_pass (group, event chat) both read l.call_minutes; ROOM_CALL_MAX_MS = 185, pinned to call_minutes + 5 by src/tests/p1787-call-limits.test.tsx.
- [x] A person alone in an event meeting for 20 minutes sees "Are you still there?" with Stay and a 60-second countdown; with no answer they leave the meeting; Stay or someone joining resets the clock; with the tab closed the server ends it (Solution 6). Chat calls keep their existing alone rules. Evidence: src/tests/p1787-call-limits.test.tsx (asks at 20 min, 60-second countdown, leaves; Stay re-asks after 20 more; a join resets; chat calls never asked); integration test 3 on TEST (19 min alone kept, Stay kept, 21+ min with no Stay ended 'alone'; Stay refused for a member without a pass).
- [x] A test fails if the TypeScript meeting-window constants (`meeting-room-model.ts`) differ from the values in the latest `_chat_call_limits()` migration, read from the migration file (the pattern `src/tests/p1236-duration-bound-drift.test.ts` already uses for the 180-minute transcription bound). Evidence: src/tests/p1787-call-limits.test.tsx drift block; control: the migration's 180 changed to 150 fails it.
- [x] Founder decisions on call length (180 for every call) and call plan (stay free) are recorded in this spec.
- [x] Founder decisions on the per-person limit (founder's account exempt) and the alone-in-call check (20 minutes, Stay button, 60-second countdown) are recorded in this spec.
- [x] An event meeting can be joined from 45 minutes before its start. Evidence: integration test 1 (start in 47 min refused CC015, in 43 min admitted); lobby copy "Opens 45 minutes before start" pinned in p1746-meeting-room.test.tsx.
- [x] Browser check (2026-12-10, real Chromium on TEST with this branch's call-pass): signed in, alone in an online event meeting at /events/:slug/room; the dialog appeared at 1200 s reading "You will leave it in 60 seconds", counted to 57 three seconds later; Stay closed it, and the call was still running 2.5 minutes past the 21-minute end (`ended_at` null).

## Known limitations (from the /finish review, 2026-12-10)

- **Moving an event's start later during a running meeting** can make the browser leave before the server's new end: the browser's floor is read once at join (start + 180 + 5). Changing the length is covered, because the server never runs past start + 180. Rare; rejoining picks up the new end.
- **The same account in one meeting on two devices** is one person to the server and company to each browser, so neither browser asks and the server ends the meeting at 21 minutes. Not reproduced (needs two real devices).
- **Stay is accepted only from someone in the meeting now**: a live connection the sweep has seen, or a pass issued in the last 3 minutes.

## Related

- P1746 (online event meeting rooms), decisions.md 2026-12-02: the 65-min follow-up.
- P1711 (calls in rooms), P1750 (calls open to every signed-in person; stay on the free plan), decisions.md 2026-12-03.
- P1725 (Listening Game inside the call).

## After going live (not checked before ship)

- Founder's prod account inserted by hand into `chat_call_share_exempt` after the prod migration; every other account keeps both limits.
- UNTESTED: a transcription longer than 176 minutes continues into Part 2 without a gap (Solution 3). Needs a real ~3-hour call.
