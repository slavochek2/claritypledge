---
status: week
type: task
rank: 387
workstream: calls
created_date: '2026-12-04'
tags: [calls, events, limits, livekit]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: fdda0eaed31fa8dab259a4c54eccb85649b4605cd9b07ebf6c70ae519b405e63
spec_review_vendors: [gemini, openrouter]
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
2. **Every call can run to 180 minutes.** Founder decision 2026-12-04: "make sure all calls meeting or 1-on-1 or whatever call it is - channel or not - all able to go to 180 minutes". This covers direct, group and event chat calls (`call_minutes` 60 → 180) and event meetings (item 1). Server (`call_minutes`) and browser (`ROOM_CALL_MAX_MS`) are changed together. The browser limit stays a few minutes behind the server's end, as P1711 D7 designed it (`call-config.ts`: "a room call's own browser limit, behind the server's 60-minute end"), so the server stays the authority.
3. **Transcription keeps its 180-minute cap, and a 180-minute call must still be fully transcribed.** The room's capture cap counts from the room's creation and the sweep rolls a room into Part 2 at 176 minutes (`room-capture-core.ts`). An event meeting opens 30 minutes before its start, so a meeting that runs to start + 180 can outlast one capture room. Verify on TEST that a transcription running past 176 minutes continues into Part 2 without losing speech, for an event meeting and for a chat call; change the capture cap only if it does not.
4. **The unattended-call guards stay.** Room calls and event meetings already run with no hidden-tab limit (`hiddenMaxMs: null` in both `call-provider.tsx` and `EventMeetingRoom.tsx`), so a call left in a background tab is stopped only by the server: its end time and the stale-call sweep (`sweep_stale`, `idle_stale` in `_chat_call_limits()`; these check that the sweep itself is alive, not whether anyone is talking). A longer limit lengthens that exposure; do not remove the sweep.
5. **The per-person monthly limit.** `_chat_call_limits()` also limits each person to `person_minutes` = 450 call minutes a month (enforced in `chat_call_issue_pass`). The host attends every session, so 450 / 90 = 5 sessions of 90 minutes, or 450 / 150 = 3 sessions of 150 minutes, lock the host out of calls for the rest of the month while the shared pool still has minutes. At 180 minutes: 450 / 180 = 2.5 sessions. Founder decision 2026-12-04: exempt the founder's own production account from `person_minutes` ("you can exempt me"). The account is identified privately (`.private/`), never by email or id in this public spec; the shared monthly pool (`month_minutes`) still applies to every call.
6. **A person alone in a call is asked whether they are still there.** Founder 2026-12-04: "if it's just one person in the call, then we can cut him down after a while... after 30 minutes, he would have to acknowledge he's there, otherwise he's kicked out... or even after 20 minutes if 1 person". Founder decision 2026-12-04: after 20 minutes alone, a dialog asks "Are you still there?" with one button, "Stay", and a 60-second countdown; pressing Stay continues the call and restarts the 20 minutes, no answer ends the call for them. Anyone joining resets the clock. Enforced by the server's sweep, not only the browser, so a closed laptop with an open tab is also ended. `[FOUNDER DECISION: the dialog's exact wording.]` This is what makes 180-minute limits safe for the free plan's minutes.
7. **Event meetings open 45 minutes before the start** (founder 2026-12-04: "maybe we make it open 45 min before start to be on safe side"), so a person who skipped preparation can do it in the room before the session; `event_open_before` 30 → 45 minutes. Minutes count only while people are connected, so an earlier open costs nothing by itself.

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
| Server and browser limits drift apart again | MITIGATE | Change both in one change; a test reads the limits from the migration and compares them with the TypeScript constants (Done-When 4) |
| More sessions exhaust the free plan mid-month, ending calls for everyone | ACCEPT until the founder decides the plan | Cost Budget above gives the arithmetic |
| Existing tests pin 65 or 60 minutes | ACCEPT | Update the tests that encode the old limit deliberately, never to make a red test pass |

**Non-Goals**
- Do NOT change the transcription caps unless the Part 2 check in Solution 3 fails.
- Do NOT change the call plan, `month_minutes` or the people-per-call limits. `person_minutes` changes only if the founder decides so (Solution 5).
- Do NOT change the event meeting's grace (15 min after).

## Done-When

- [ ] On TEST, an online event of 120 minutes keeps its meeting running past 65 minutes and ends at the event's end plus grace. A way to verify this without waiting two hours (an injectable clock or a dev-only override for the call timer) is part of the work; none exists today for `useCall`'s timer.
- [ ] An event meeting never runs past the event's start time + 180 minutes, and a person who joined late is not cut before the meeting's close time.
- [ ] A direct, group and event chat call each run past 65 minutes and end at 180 on the server, with the browser limit a few minutes behind (P1711 D7).
- [ ] A transcription longer than 176 minutes continues into Part 2 without a gap (Solution 3).
- [ ] A person alone in a call for the set time sees "Are you still there?"; with no answer the call ends; someone joining resets the clock; this also holds with the tab closed (Solution 6).
- [ ] A test fails if the TypeScript meeting-window constants (`meeting-room-model.ts`) differ from the values in the latest `_chat_call_limits()` migration, read from the migration file (the pattern `src/tests/p1236-duration-bound-drift.test.ts` already uses for the 180-minute transcription bound).
- [x] Founder decisions on call length (180 for every call) and call plan (stay free) are recorded in this spec.
- [x] Founder decisions on the per-person limit (founder's account exempt) and the alone-in-call check (20 minutes, Stay button, 60-second countdown) are recorded in this spec.
- [ ] The founder's production account is exempt from `person_minutes`; every other account keeps the 450-minute limit.
- [ ] An event meeting can be joined from 45 minutes before its start.

## Related

- P1746 (online event meeting rooms), decisions.md 2026-12-02: the 65-min follow-up.
- P1711 (calls in rooms), P1750 (calls open to every signed-in person; stay on the free plan), decisions.md 2026-12-03.
- P1725 (Listening Game inside the call).
