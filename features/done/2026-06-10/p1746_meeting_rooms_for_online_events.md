---
status: all-done
type: story
rank: 367
workstream: events
created_date: '2026-11-30'
tags: [calls, events, meeting-room, livekit]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
related:
  - p1711
  - p1725
  - p1747
  - p1688
  - p1114
spec_review_hash: 8772dea05017cee299f73174da9bc6eb393e9bf2d9d1f9883eaa3b62406f4aff
spec_review_vendors: [codex, gemini, openrouter]
completed_at: 2026-12-01
---

# P1746: Meeting rooms for online events

## Problem

> Founder, verbatim, 2026-11-30: *"there is a difference between calling people and joining a meeting room. So for event, we have joining meeting room experience, right?"*

> Founder, verbatim, 2026-11-30, on size: *"We want a standard way of handling it, right? So we don't need to rebuild. We build once and it's good"* and *"people who register doesn't mean they show up. That's the problem."*

**Situation:** P1711 (calls in chat rooms, being shipped as this spec is filed) lets people in a
chat start or join a call. It never rings anyone. It sets a limit of 8 people and 60 minutes, which
its spec says the server enforces. Online events today are recognised only by guessing from
the location text (`isOnlineLocation()`: a link, or a word like "online" or "Google Meet"). An
event's calendar exports carry that location text and no room link (`events/utils.ts`). The event
room route (`/events/:slug/room`, `EventRoomGate`) was built for in-person evenings. A signed-out
visitor gets a register-or-sign-in screen (whose sign-in returns to the room, but whose "Register"
link does not). A registered visitor is then asked "Have you arrived?", offered preparation, and sent
to `/ready` or `/meet`.

**Complication:** The change-lead group session is an online fishbowl (decisions.md 2026-09-28,
2026-11-17), and sending invitations waits for it (2026-11-24 item 4). A cap of 8, sized to the
free plan, cannot hold the host, a pair, observers and late arrivals. Roughly a third of
registrants actually turn up, so capping registration at room size fails too. An attendee coming
back days later from a calendar link meets an in-person arrival question and no meeting room.

**Question:** What does an attendee land in when they open an online event's link, and how
many people can be inside?

## Appetite

Blast radius: medium. It touches event creation and editing, the event page, the calendar export,
the event room route and P1711's call limit for event chats, but not auth or consent (P1711's consent
stays as is). Reversibility: high for the meeting room screen, medium for the online/in-person field
(a column plus a backfill). Decision density: none open. The model, size, field, duration and cost
posture were decided on 2026-11-30, and the wording page follows
P1711's precedent.

## Resolved Decisions (founder, 2026-11-30, this conversation)

1. **A meeting room, not a call.** Nobody rings anyone. An online event's link opens a **meeting
   room screen**. Underneath, it is the same conversation as the event chat, so messages, rounds and
   results stay in one place before, during and after.
2. **Size follows the Zoom / Google Meet standard:** many people in one meeting, faces shown in
   pages (a phone shows a few, and you swipe for more), the listening pair's tiles pinned large during
   a round (P1725), camera on or off as each person chooses, one seat always kept for the host, and
   **no registration cap**. An earlier 16-person proposal and a sound-only tier were rejected
   (sound-only costs the same per minute). The number is set in Solution 2 against the vendor's
   account-wide limit.
3. **Explicit online choice** at event creation. "Online on Clarity Pledge" hides the address field
   and gives the event its room link, which appears on the event page and in every calendar export.
4. **Cost: stay on the free plan,** with an 80% monthly-usage warning in `/day` (P1747). The free
   plan's hard stop is an **accepted** risk (see Risks). The warning makes it visible; it does not
   prevent it.

## Solution

1. **Meeting room screen, and the route to it.** For an **online** event, `/events/:slug/room`:
   - Signed out: shows the existing register-or-sign-in screen **unchanged** (its wording is locked
     by P1114's test and acceptance criterion; it does not name the event). Sign in returns to the
     room, as today. **New:** "Register for this event" also returns to the room after
     registration, instead of leaving the person on the event page.
   - Registered and signed in: **skips the "Have you arrived?" question** (it is about a physical
     venue), and goes to the meeting room screen instead of `/ready`. Preparation is offered on the
     meeting room screen ("Prepare first" beside Join), not forced in front of it.
  - The room roster row (`useEventRoomSelf`) is written only when the person presses **Join
    meeting** (and join succeeds), never on opening the screen and never after "Prepare first".
    "Prepare first" opens preparation inline (or via `?prep=1`) and returns to the meeting room screen.
  - For online events, the standalone `/events/:slug/ready` and `/events/:slug/meet` routes and the
    event page's tab that opens them redirect to `/events/:slug/room`. The "Register" return applies
    only to online events; the shared gate screen gets the return path as a value passed in, with its
    wording untouched, and in-person events pass none.
  - **Online elsewhere** events: `/events/:slug/room` shows the event's external link (or its location
    text if no URL is stored) for registrants, no meeting room screen and no arrival question.
     and microphone check, and **Join meeting**. "Who is already in" comes from P1711's own call-state
     record (the chat's "a call is on" state), never by connecting to the call service, so waiting on
     this screen costs no call minutes and takes no seat. A denied or missing camera does not block
     Join: you join with the camera off. A denied or missing microphone does not block Join either:
     you join muted and can watch and use the chat, and the screen says how to turn the microphone on.
     If nobody has opened the meeting yet, the first person to press Join opens it.
   - Inside the meeting: the video tiles, and the event chat (with P1725's rounds) as a side panel on
     desktop and a tab on phones.
   - **In-person** events keep today's route unchanged.
2. **Size.** The call service's free plan allows 100 people connected at once **across the whole
   account**, not per meeting, counting any connected agents. Event meetings therefore allow up to
   **90 people in total**, leaving 10 for everything else. The limit counts everyone, the host
   included. While the host is not in, non-hosts are refused once 89 are in, so the 90th place is
   always the host's (only `event.hostId` holds it). Two large online events at the same time can still
   meet the account limit (Risks). P1711's own account guard (`_chat_call_limits()` — 90 account-wide,
   4,500 monthly minutes, 45,000 MB, per-person limits) applies unchanged, and `call-pass` +
   `chat_call_issue_pass` enforce event-meeting authorization (event type `online_cp`, non-cancelled,
   active RSVP or `host_id`, schedule window, seat limit, and LiveKit room `maxParticipants` set to
   the event meeting limit rather than 8). `/dev` reads its thresholds from the shipped
   code, and the refusal message says which limit was hit. Direct and group chat calls keep
   P1711's limit. A join refused at the meeting's limit says "This meeting is full ({n} in the
   meeting)". A join refused because the account's limit or monthly minutes are used up says the
   call service is at capacity, not that the meeting is full. Faces page as in Meet and Zoom. A
   pinned-pair slot exists for P1725 to fill. The limits are configuration, so tests can lower them.
3. **Duration** (founder, 2026-11-30: option B, "yes fine"). The meeting can be opened from 30
   minutes before the scheduled start. It closes at whichever comes first: the scheduled end plus
   15 minutes, or the scheduled start plus 150 minutes. Both are measured from the **schedule**, never
   from when someone opened it, so a host arriving early never shortens the session. An event with no
   scheduled end closes at start plus 150. The close is server-enforced. `/dev` first reads how the
   shipped P1711 enforces its 60 minutes (sweep or timer) and exempts event meetings there; if that
   enforcement turns out to be browser-only, it is fixed first (Risks). Direct and
   group chat calls keep P1711's 60 minutes. Rejected: 60 minutes (an early host eats into it), and a
   fresh meeting at the limit (everyone drops mid-demo). This also settles P1725 decision 3.
4. **Online / in-person field.** Event creation and editing ask: **In person**, **Online on
   Clarity Pledge**, or **Online elsewhere** (the host's own Meet or Zoom link, today's behaviour).
   Backfill: events `isOnlineLocation()` (`org-defaults.ts`: virtual links or online words) marks
   online become "Online elsewhere", keeping their location text/link. They never become ours by
   guesswork. The founder approves the backfill list before it applies. Switching
   back to In person requires an address. Online on Clarity Pledge events get a room link derived from
   the event's room route, with nothing for the host to manage.
5. **Calendar exports carry the room link** for Online on Clarity Pledge events: ICS download,
   Google, Outlook and Office 365. The link goes in the location and at the **start** of the
   description, so the existing description cut-off (200 characters in ICS, 500 in the others) never
   cuts it. For **all** events, ICS text values are cut to length before they are escaped (commas,
   semicolons, backslashes, newlines), so a cut never leaves half an escape, and long lines are folded
   as the calendar format requires. The link is absolute, built from the site's own address. On the event page the link is shown only to registrants
   and the host, as `locationGated` does for virtual locations, keyed on the new field rather than on
   parsing the location. Per decisions.md 2026-09-01 that hiding is cosmetic. Access is decided by the
   room gate (sign-in plus RSVP), so a forwarded link leads to the gate, not into the meeting.

## UX Notes

- **Happy path:** registrant clicks the calendar link → meeting room screen (signed in) → Join meeting.
- **Signed out / new device:** link → register-or-sign-in screen → sign in → meeting room screen.
- **Not registered:** link → register → back to the meeting room screen.
- **Early:** more than 30 minutes before start, the screen shows the start time and when the room
  opens (no Join button rendered, P955). From 30 minutes before start, Join is available (the host arrives first).
- **Grace period (scheduled end to end plus 15 minutes):** the meeting is still on; Join still works, and a dropped person can rejoin.
- **When the meeting closes under someone:** everyone in it, and anyone waiting on the screen, sees that the meeting has ended.
- **After the meeting closes:** the screen says the meeting has ended and links to the event chat (where
  the transcript, rounds and results stay). No Join.
- **Cancelled event:** the screen says it was cancelled. No Join.
- **Full:** "This meeting is full ({n} in the meeting)". The host's seat is never taken by others.
- **Call service at capacity:** a message naming the service, not the meeting.
- **iPhone or iPad:** calls are not offered there (P1711). The screen says calls work on a computer
  or an Android phone and still opens the event chat and rounds. No Join button is rendered (no
  disabled control as decoration, P955).
- **Phone:** tiles page horizontally, and the chat is a tab.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Free monthly minutes or data transfer run out mid-event: nobody new can connect and drops cannot rejoin, the host included | ACCEPT | Founder chose free plan plus a warning (2026-11-30). The host seat guards against other attendees, not against the vendor's account limit. P1747 should be built before the first large event |
| A big meeting plus other chat calls hit the account-wide 100 | MITIGATE | Event meetings capped at 90 (Solution 2) |
| Two large online events at the same time hit the account-wide 100 | ACCEPT | One event series today; the capacity message names the service |
| More people come than the meeting holds | ACCEPT | At a third turnout, 90 seats covers about 270 registrants; beyond that, people see the full message. No waiting room in this spec |
| Phones struggle with many faces | MITIGATE | Paged tiles; verify on a real Android phone at 10+ people |
| Backfill misclassifies an event | MITIGATE | Guessed-online events become "Online elsewhere" (nothing changes for them), and the founder approves the list |
| Room link forwarded to someone unregistered | ACCEPT | The link opens the gate, not the meeting |
| P1711's server-side limit enforcement slipped to browser timers | MITIGATE | `/dev` verifies P1711's enforcement on main before raising the limit; if it is browser-only, that is fixed first |

**Non-Goals**
- Do NOT build ad hoc meeting links or guest (no-account) joining. That is a separate backlog spec.
- Do NOT build subrooms, breakouts or a waiting room (decisions.md 2026-09-28).
- Do NOT build the Listening Game UI. P1725 owns it; this spec only leaves the pinned-pair slot.
- Do NOT change P1711's consent banner or transcription, or the call limit for direct and group chats.
- Do NOT change the register-or-sign-in screen's wording (P1114).
- Do NOT change in-person events' room route.
- Do NOT add hybrid events (rejected in decisions.md) or move to a paid call plan.

## Acceptance Criteria

- [x] Creating and editing an event offers In person / Online on Clarity Pledge / Online elsewhere. Choosing Online on Clarity Pledge hides the address, and the event page shows the room link to registrants and the host but not to a signed-out visitor.
- [x] The ICS download and the Google, Outlook and Office 365 links for an Online on Clarity Pledge event contain the full room link, intact and clickable, including for an event whose description is longer than 200 characters.
- [x] A signed-out registrant opening the room link on a second device signs in and lands on the meeting room screen. A not-yet-registered visitor registers and lands there too. Neither is asked "Have you arrived?".
- [x] The meeting room screen shows the event name and time, who is already in, a camera/mic check and Join meeting. Waiting on it adds no participant to the call service (checked on the vendor dashboard or the call-state record).
- [x] At least 10 people (real browsers, including 2 Android phones) are in one event meeting at once, with faces paged on the phone and the chat as a tab. A late joiner and a reconnect both get back in.
- [x] With the event meeting limit lowered in configuration to 3 and 2 non-hosts in, a third non-host sees the full message and the host can still join.
- [x] The after-event, cancelled and iPhone states show as in UX Notes.
- [x] With a test event scheduled to end a few minutes ahead, the meeting stays joinable through the 15-minute grace period and then closes for everyone in it, enforced server-side (opener tab closed while an observer stays connected; server sweep disconnects them and rejects new passes).
- [x] A signed-in visitor who has not registered does not see the room link on the event page.
- [x] An Online elsewhere event's room route shows the external link to registrants, no meeting room screen and no arrival question.
- [x] A person with a denied microphone joins muted and sees how to turn it on.
- [x] Existing events are backfilled from the text guess to Online elsewhere or In person, and the founder has approved the list.
- [x] The founder approves the meeting room wording page before it goes live.

## Cost Budget

Metered service: LiveKit Cloud (registry rows in `docs/technical/metered-services.md`). Two capped
units on the free plan: participant-minutes (one per connected person per minute, camera on or off)
and downstream data transfer. Both are monthly, account-wide and hard caps.

| Item | Arithmetic | Per month |
|---|---|---|
| Typical fishbowl, minutes | 12 people × 60 min = 720 | 5,000 ÷ 720 ≈ 6.9, so about 6 sessions, leaving about 680 minutes, roughly one month's test budget and nothing for other calls |
| Typical fishbowl, data (estimate, UNVERIFIED) | about 4 visible video tiles × about 0.3 Mbit/s ≈ 1.2 Mbit/s per viewer ≈ 0.54 GB per viewer-hour × 12 ≈ 6.5 GB | 50 ÷ 6.5 ≈ 7 sessions, so data is roughly as tight as minutes. Measure on the first 10-person test |
| Full meeting | 90 × 60 = 5,400 minutes; at the 150-minute ceiling 13,500 | more than the free allowance on its own, so a guard or the hard stop would hit mid-event |
| Build-time tests | 10 browsers × 15 min = 150 per run × 4 runs = 600 minutes, and about 5 GB of data | 12% of the minutes, about 10% of the data |

Guard: the free plan's hard cap (no overage charges possible) and the `/day` warning (P1747), which
reads both units. Current account usage is kept private.

## Alternatives Considered

- **Land in the event chat with a Join button.** Rejected by the founder: it reads as a chat, not as arriving at a meeting.
- **16-person cap with registration closed at room size.** Rejected: no-shows run near two thirds, and the cap was sized to the free plan rather than to any screen limit.
- **Sound-only beyond 16.** Rejected: same per-minute cost, and the standard paged view already handles it.
- **Keep guessing online from the location text.** Rejected: fragile ("Online — Google Meet" exists today) and cannot tell our room from someone else's link.
- **Allow the full 100.** Rejected: the 100 is account-wide, so one full meeting would block every other chat call.

## Related

- P1711 (calls in rooms: the engine, its limits and call-state record), P1725 (Listening Game: fills
  the pinned-pair slot, shares the duration decision), P1747 (`/day` usage warning), P1688 (call
  core), P1114 (the room gate's locked wording), P1709 (archived; superseded by P1688).
