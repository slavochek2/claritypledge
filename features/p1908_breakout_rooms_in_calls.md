---
status: week
type: story
rank: 444
workstream: live
created_date: '2026-12-23'
tags: [calls, breakout-rooms, host, premium]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
depends_on: [p1865, p1892]
related: [p1688, p1711, p1746, p1787, p1822, p1825, p1827, p1865, p1337, p1742]
---

# P1908: Breakout rooms in calls, the way Google Meet does them

## Problem

**Situation:** A group or event call (P1711, P1746) puts everyone in one room of up to 30 people
(P1827). The host can let people in (P1825), and mute and remove controls are specified but not
yet shipped (P1865). The call has no way to split into smaller groups and bring them back.
In-person events already split people across numbered tables with roles each round
(`event_round_seats.table_no`, P1337), and the host's "proposed tables" step is in effect a
shuffle. Online, nothing does this.

**Complication:** The decision log already moved breakouts behind the paywall: *"Breakouts are
rejected at the free tier (unobservable, unorchestrable with strangers) and moved behind the
paywall"* (decisions.md, the GTM entry at line ~25951). "Breakout rooms the host can observe" was parked
until someone asked for it (decisions.md 2026-11-17 [product], item 7). The founder is asking
for it now. Separately, online events run as a fishbowl with no breakouts (decisions.md 2026-09-28
and 2026-11-17), a ruling not limited to the free tier; see "Who may use it" below.

> Founder, verbatim, 2026-12-23: *"Can you analyze how Google Meet does subrooms or how they're
> called breakout rooms … and then create a spec I guess. We want to be UX UI very similar to
> that and breakout rooms will be available only for premium users"*

> *"I can create like a number of rooms … and I can create a timer … I can see if people are in
> or not and then I can join myself those rooms … at the top it shows in which room I am … when
> I leave I go to the main room … I can close rooms … breakout rooms will be ending … I can drag
> and drop people from room to room … how does it work on mobile. Does it work at all?"*

> On event tables: *"shuffling practically could be assigning to breakout rooms right … maybe you
> do breakout rooms first and then separately we'll see if we connect … later"*

**Question:** What is the smallest Meet-like breakout flow, for host and participant on desktop
and phone, that a Premium host can run inside our own call?

## Appetite

Blast radius: high. It changes `call-pass` (which engine room a pass is for), the call sweep, the
call screen for every person in a group call, and the plan check. Reversibility: medium. The
screen is a git revert, but the server change adds tables and a pass path that must be rolled
back together. Decision density: several founder calls (below). The flow itself is decided by
reference: copy Meet.

## Reference: how Google Meet does it

Sources: the founder's 7 screenshots of a Workspace Meet, 2026-12-23 (desktop, plus one at 370 px
in DevTools), and Google's help article "Use breakout rooms in Google Meet"
([host view](https://support.google.com/meet/answer/13054147?hl=en&co=GOOGLE_MEET._MeetingUserType%3DHost),
[participant view](https://support.google.com/meet/answer/13054147?hl=en&co=GOOGLE_MEET._MeetingUserType%3DParticipant)).
The article was read through a fetch agent, not directly; items marked *(help)* come only from it.

**Host, setting up** (screenshots 1, 2):
- Entry: Meeting tools (bottom right) → Tools → "Breakout rooms · Break into smaller groups".
  Also listed: Record, Transcribe, Polls, Q&A, Timer.
- The panel: a room-count stepper ("25 rooms"), "Edit time" with the line *"Rooms will close
  automatically when the timer ends"*, a Timer block (minutes and seconds steppers, a delete
  icon), then "Assign rooms" with *"Type a guest name or drag it to move it between breakout
  rooms"*.
- Lists: "Main call" with a count, then each room ("Breakout 1", …) with a count, an editable name
  and a delete icon. People are chips with an avatar, and an × once placed in a room.
- **Shuffle** (randomly mixes people across the rooms) and **Clear** (puts everyone back in
  "Main call", unassigned) sit under Main call. Screenshot 6 shows Clear moving the host out of
  Main call. *(help)* says Clear "removes disconnected users". That reading is not confirmed.
- Footer: Cancel and **Open rooms** (the primary action).
- Only on a computer *(help: "Breakout rooms must be started by meeting hosts during a meeting
  on a computer")*. Up to 100 rooms *(help)*.

**Host, while rooms are open** (screenshots 3–6):
- Banner at the top of the stage: **"Breakout rooms are in session"** while the host is in the main
  call, or **In "Breakout 1"** (highlighted blue) while the host is inside a room.
- The panel lists Main call and each room, with its people, a green dot on whoever is connected,
  "No one is in the room" when empty, and **Join** beside each room. In the host's own room this
  becomes **Leave**, which returns the host to the main call.
- Footer: **Edit rooms** (back to the assignment view, with Cancel and "Save changes") and
  **Close rooms**.
- Close rooms → dialog *"Close all breakout rooms? Everyone will be returned to the main room in
  30 seconds"* [Cancel] [Close all rooms]. Then the banner reads **"Breakout rooms are ending in
  25 seconds"**, counting down, and the button becomes **Close rooms now**.
- A breakout room is a separate meeting underneath: the address changed from `quv-gqas-poy` to
  `iaw-qjth-qws` while the host was in Breakout 1 (screenshot 3).

**Participant** *(help, not observed)*: a prompt to Join their room (Cancel keeps them in the
main call); a new prompt when moved; "Return to main call" at the top; the time left shown at
the top; at the end, 30 seconds and then mic and camera off and an automatic move back; **Ask
for help** (on a phone: Menu → Ask for help), which shows the host a notice with Join or Later
and an "Asked for help" banner on that room. Chat in a room is deleted when the room ends. Rooms
cannot be recorded or live-streamed. Participants cannot pick their own room.

**Phone:** participants take part in the app. The Meeting tools list is present at 370 px
(screenshot 7), but the help article says a host starts rooms only on a computer. What a host
can do on a phone once rooms are open was not observed.

**Not observed, so not copied blindly:** the participant's screens, latecomers (assumed: they land
in the main call), the exact moment the timer hits zero, and whether co-hosts can manage rooms.
UAT checks our version against Meet, not this list.

## Solution

### What a person sees

**Host, desktop.** The call's ⋮ menu gets **Breakout rooms**. It opens a side panel laid out like
Meet's: room count, an optional timer, Main call and room lists with drag-and-drop chips, typing a
name into a room, rename and delete for each room, Shuffle, Clear, Cancel, and Open rooms as the
single primary button. Once rooms are open the panel switches to the live view: Join or Leave beside
each room, presence dots, Edit rooms, and Close rooms. The stage banner says where the host is
and when rooms are ending.

**Host, phone.** Setting up and editing rooms is desktop only, as in Meet. On a phone with rooms
open, the host sees the same live list with Join, Leave and Close rooms.
[FOUNDER DECISION: phone host scope. Recommended: match Meet (no setup on a phone; live view, Join,
Leave and Close on a phone). The alternative is full setup on a phone, with a tap-to-move menu on
each chip instead of drag.]

**Participant, any device.** When rooms open: a prompt *"Join Breakout 2"* [Join]. In the room: the
top banner shows the room name and time left, plus **Return to main call** and **Ask for help**.
In the last 30 seconds the banner counts down, then the person is moved back without pressing
anything. When moved by the host: a new prompt.
[FOUNDER DECISION: does the participant press Join, or are they moved automatically? Meet asks, and
Cancel keeps a person in the main call. Recommended: ask, with Join and Not now. "Not now" keeps them
in the main call (as Meet's Cancel does), and the host sees them under their room as assigned but not
there yet. The room close still moves people back automatically.]

All copy in this spec is a draft. [FOUNDER DECISION: copy. Agent drafts in the Meet wording quoted
above; founder approves, P1711 precedent.]

### Who may use it

- **Host** means P1865 D3's host: in a meeting or group made by people (`circle`), the member the
  server already treats as host; in an event's call, the event's host. Never whoever merely started
  the call. One-on-one calls and organisation group chats (`group`) have no host, so they get no
  breakout rooms.
- **Plan:** rooms open only when `_plan_limited(host)` is false. That is the same gate the recording
  ruling uses, and it honours the plan-enforcement switch. Anyone in the call may be sent into a room.
  [FOUNDER DECISION: "available only for premium users" is read as "the host must be on Premium;
  anyone may be sent into a room". Confirm, or say whether participants must be Premium too.]
- **Event calls:** the 2026-09-28 and 2026-11-17 rulings say online events run as a fishbowl with
  no breakouts. That is a ruling on how events are run, not a limit on the call. A Premium event
  host would see the menu item.
  [FOUNDER DECISION: offer Breakout rooms in event calls now, or only in meetings and groups made by
  people until an event format uses them? Recommended: meetings and groups only, which keeps the
  2026-09-28 ruling literally true.]

### How it works underneath (architectural decisions)

1. **One parent call, several engine rooms.** A conversation can hold one running call
   (`chat_calls_one_running`), and this spec keeps that. The breakout session, its rooms, each
   person's assignment and each person's current room are new rows owned by the parent call.
2. **A pass names where it is for.** Today `call-pass` reads only `{ conversationId }` and derives
   one engine room per call (`callRoomName`, `handler.ts:145`). The request gains a target, either
   the main room or room *n* of the running parent. The server grants a room pass only to the host or
   to a person assigned to that room, while the session is open. It refuses with a new reason code
   otherwise (not a 500). A request for a room never starts a call: if the parent has ended, it is
   refused. The 30-person cap is checked across every room of the parent at the moment of the pass,
   since an engine room's `max_participants` limits one room only.
3. **Two places for a person: assigned and current.** The host's plan is the *assignment*. The
   *current room* is written by the server when it grants a pass. A refresh or a reconnect rejoins
   the current room, so pressing Return to main call is never undone. A pending prompt is just
   assigned ≠ current.
4. **The sweep owns every room of the call.** Breakout engine rooms get a name the sweep resolves
   to their parent call, and the orphan pass deletes them only when the parent is not running or
   the room is not in an open session. The empty and alone rules count distinct people across the
   main room and all its breakout rooms, so a call is not ended as `empty` (2 minutes) or `alone`
   (5 minutes) while its people sit in breakout rooms (p1822 sweep, migration
   `20261212023529…`, lines 218–239). Metering and removal act on every room. A sweep run reads
   at most 16 rooms per call within its existing time budget, and any rooms it does not reach wait
   for the next run.
5. **Room moves have their own allowance.** Moving within one running parent call (Join, Leave,
   Return, a host move, the automatic return at close) does not count against the 6-per-5-minutes
   pass rule or the 12-pass backstop. It is bounded by its own per-person limit, sized for a host
   visiting every room twice in 5 minutes.
6. **Closing has two times.** An optional `timer ends at` and a `closes at`. Close rooms sets
   `closes at` to the earlier of now + 30 s and any time already set. Close rooms now sets it to now.
   A timer makes `closes at` its own end, and the 30-second countdown shows over its last 30
   seconds, as Meet's does. A repeated request changes nothing. At `closes at` the server stops
   granting room passes, and each client moves itself to the main room. Within one sweep run, the
   server removes anyone still connected to a breakout engine room. A hidden tab or a sleeping phone
   is moved back when it next becomes visible, because its current room is then the main room.
7. **The host leaving closes the rooms.** If the host leaves the call (not a room), `closes at` is
   set to now + 30 s. A host who refreshes inside 30 seconds and returns keeps the rooms open.
8. **A move is not a leave.** Today's leave path stops the mic stream and its copy, the camera, any
   share and the person's recording (`call-session.ts:123-127`). A room move is its own path: it
   disconnects from one engine room and connects to the next, keeping the mic owner's device open and
   the camera track. A screen share ends. It does not run the after-leave flow. One microphone
   opening per tab holds throughout (decisions.md 2026-11-17 [technical]). A failed connect retries
   once, then falls back to the main room.
9. **State reaches clients the way call state does now**, on the chat's realtime channel plus a
   read on subscribe and resync. There is no polling (`src/app/data/chat-calls.ts:6`, "No client
   polls"). Presence dots come from the server's current-room record, corrected by each sweep
   run's room listing. They can be up to one sweep run out of date, and the panel never claims
   more than that.
10. Room count is 2 to 15. Default names are "Breakout 1…N", renamable. Deleting an occupied room
    while open moves its people to Main call. Screen-share size (≤10 people, decisions.md P1780
    entry) is still counted on the whole call in step one.
11. **Older clients.** A client without this release ignores the session and stays in the main
    room. The host sees them in Main call. Nothing breaks for them.

### Scope decisions still open

- [FOUNDER DECISION: transcript and points in breakout rooms. Transcription is per microphone, so
  cost does not change with rooms (P1742: microphones × minutes). The question is where the words go:
  every room's speech would land in the one parent chat's transcript. Options: (a) transcription
  pauses inside a room and resumes in the main call (recommended for step one; matches Meet's
  "rooms can't be recorded"); (b) it runs, with each line labelled by room; (c) a separate
  transcript per room.]
- [FOUNDER DECISION: chat inside a room. Recommended: none in step one. The meeting chat stays the
  parent's.]
- Recording: none inside breakout rooms (Meet does the same). Opening rooms stops any running
  recording through its normal Stop, and Start recording is unavailable while rooms are open. Agent
  decision; the founder can reverse it.
- Ask for help: in scope. The host gets the notice with Join and Later in whichever room they are in.
  A request is cleared when the requester moves, or when the rooms close.

### Event tables (the founder's question)

Recommendation: **build breakout rooms first, standalone, and connect them to event tables later**,
as the founder suggested. Round seating (P1337) carries roles (first, second, observer), table
topics, per-round timing and attendance. Breakouts carry only room membership. Joining them now would
put every round rule on the call path before either has been used online. The connection is a later
spec, in which an online round's "proposed tables" opens rooms with those seats. That spec will need
an identity mapping (`event_round_seats.room_member_id` points at `event_room_members`, while call
passes are per user) and a table-to-room mapping (tables 1–99, rooms 1–15). Assignment as a list of
(person, room) pairs keeps that mapping a translation, not a redesign.

## Invariants

- Opening rooms is checked on the server, by `_plan_limited(host)`. A client-only check is not a
  gate.
- Only the host (P1865 D3) may open, edit or close rooms, and only in a chat kind that has one.
- No breakout room outlives its parent call. Ending the parent call, its 180-minute cap (P1787) or
  a sweep end closes every room within one sweep run.
- While rooms are open, the parent call is never ended as empty or alone because its main room is
  empty.
- One microphone opening per tab, through every room move (decisions.md 2026-11-17 [technical]).
- A pass for a breakout room goes only to the people assigned to it and the host, and a room pass
  never starts a call.
- A knock to be let in (P1825) and an Ask for help reach the host in whichever room the host is in.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A person stays connected to two engine rooms after a move | MITIGATE | Leave before join; e2e counts connections from the engine's own participant listing, not from audio |
| Audio leaks between rooms | MITIGATE | e2e plays a known tone in room 1 and checks room 2 receives none, with a positive control in room 1 |
| A move drops the mic on Android (the P1688 failure class) | MITIGATE | Real-phone move check: `scripts/phone-check-android.mjs`, plus the capture lifecycle (no second mic opening) |
| The sweep's time budget cannot cover 16 rooms on a busy minute | MITIGATE | At most 16 rooms per call per run; unreached rooms wait for the next run; a test with 15 open rooms holds the budget |
| 30 return passes at once queue on one lock | ACCEPT | 30 passes inside the 30-second close window; measure in e2e before tuning |
| Presence dots lag by up to one sweep run | ACCEPT | They are labelled as presence; prompts and moves do not depend on them |
| P1865 (mute, remove) not shipped first | ACCEPT | Breakouts work without it. When P1865 lands, its controls must act on the engine room the person is in; that is P1865's to carry, noted there at /dev |
| Drag and drop on touch | DEFER | Desktop-only setup if the phone decision goes Meet's way; otherwise a tap-to-move menu |
| iPhone calls | ACCEPT | Breakouts follow whatever the call path allows on iPhone today; no new iPhone work |
| Screen share counted on the whole call (30 people, so no share in a room of 5) | DEFER | Revisit once rooms are used; it is a database and call-pass change (decisions.md P1780 entry) |

**Non-Goals**
- Do NOT connect breakouts to event round tables (`event_round_seats`) in this spec.
- Do NOT let participants pick their own room.
- Do NOT add co-hosts.
- Do NOT offer breakout rooms in one-on-one calls or organisation group chats.
- Do NOT relax `chat_calls_one_running` or add a second call row per breakout room.
- Do NOT add recording or live-streaming inside breakout rooms.

## UX Notes

States the screen must handle: no rooms yet (setup view); rooms open with the host in the main call;
host inside a room; a room with nobody in it ("No one is in the room"); someone assigned but not
there (no dot, a prompt pending or "Not now"); ending countdown; a person who joins the call while
rooms are open (lands in the main call, appears in Main call unassigned); a refresh (rejoins the
current room); the timer reaching zero; the host leaving; an occupied room deleted in Edit rooms; a
room join that fails (back to the main room, with a line saying so); a Free host (the menu item
opens the P1822 upgrade prompt instead of the panel).

Per `visual-qa.md`: one primary button per view (Open rooms in setup, Close rooms when live), no white
action buttons, no disabled Open rooms. With fewer than 2 people besides the host, or nobody assigned
to any room, the panel says why in place of Open rooms.

## Acceptance Criteria

- [ ] A Premium host in a meeting opens Breakout rooms on desktop, sets 3 rooms, presses Shuffle (all
      present people are spread across the rooms), presses Clear (everyone is back in Main call), drags
      people into rooms, renames one, and opens the rooms.
- [ ] Each assigned participant gets a prompt naming their room and joins it. The engine's
      participant listing shows each person in exactly one room. A tone played in room 1 is
      received in room 1 and not in room 2.
- [ ] The top banner shows the room name and time left for a participant, and "Breakout rooms are in
      session" or In "<room>" for the host.
- [ ] With everyone in breakout rooms and the main room empty for 15 minutes, the parent call is
      still running, and the rooms close on the timer.
- [ ] The host visits every one of 6 rooms and returns to the main call after each, inside 5 minutes,
      and no pass is refused.
- [ ] The host joins a room, leaves it, and is back in the main call. The panel shows who is in each
      room, and the dots match the engine's listing within one sweep run.
- [ ] The host edits rooms while they are open. A moved person gets a new prompt and moves. Deleting
      an occupied room moves its people to Main call.
- [ ] Close rooms shows the 30-second dialog. Everyone is back in the main call 30 seconds later plus
      connect time, without pressing anything. "Close rooms now" ends it at once. A timer closes the
      rooms the same way, with the countdown over its last 30 seconds.
- [ ] A participant whose tab is hidden when the rooms close is in the main call when the tab is shown
      again. They are not shown as removed or as the call having ended.
- [ ] A participant presses Return to main call, refreshes, and is still in the main call.
- [ ] A participant presses Ask for help. The host, inside another room, sees a notice with Join and
      Later and a marker on that room. A knock to join the call also reaches the host there.
- [ ] Mic, camera and capture keep working across a move. A screen share ends on a move. A running
      recording stops when the rooms open. [the transcription behaviour per the founder decision]
- [ ] The host leaving the call closes the rooms after 30 seconds.
- [ ] Server refusals, each shown by a direct call to the server action: a Free host opening rooms; a
      person who is not the host opening, editing or closing rooms; a person not assigned asking
      for a pass to a room; a pass to a room after the parent call ended (refused, and no call starts).
- [ ] Ending the parent call removes every breakout engine room within one sweep run.
- [ ] On a real Android phone, a participant joins a room, speaks and is heard, returns, and the mic
      keeps working throughout (`phone-check-android.mjs`), with no second microphone opening.
- [ ] Each founder decision above is answered and recorded in this spec.

The acceptance criteria above are what ships. Meet is the reference for look and wording, not an
extra test.

## Cost Budget

Registry rows: LiveKit Cloud Build / Ship plan, Supabase Free plan, Gemini `gemini-3.5-transcribe`
(`docs/technical/metered-services.md`). Account figures are kept private. The figures are a happy-path
estimate for one session: 30 people, 6 rooms of 5, 15 minutes, the host visiting every room once.

| Measure | Per session | Note |
|---|---|---|
| LiveKit participant-minutes | 30 × 15 = 450, the same as one room | A double connection during a move would add minutes; it is tested |
| LiveKit downstream data | Each person receives 4 streams instead of 29 (ratio ≈ 0.14 of one-room video) | Lower than staying in one room |
| Supabase function calls | Open: 30 room passes; host visits: 6 × 2 = 12; close: 30 main passes; total ≈ 72, plus one renewal pass per person per 5 minutes as today | Moves and retries add to this; no polling |
| Realtime messages | One session update and one assignment row per person on open (≈ 31), and the same order on close and on each edit | Rides the chat channel already subscribed |
| Engine reads (sweep) | Up to 7 room listings per call per sweep run instead of 1, which is 6 × 15 ≈ 90 extra listings per session at one run per minute | Server-to-engine requests, unmetered on LiveKit's plans as read |
| Transcription | Unchanged: microphones × minutes (P1742). Option (a) lowers it while rooms are open | — |

## Pre-deploy Checklist

- [ ] Migration (breakout session, rooms, assignments, current room, close times, sweep and pass
      changes) applied before the `call-pass` deploy, by `/push`.
- [ ] `call-pass` redeployed with the target-room pass path and the sweep's room handling.

## Open Questions

1. Does Meet's Clear empty all rooms or only drop disconnected people? Screenshot 6 suggests the
   former, while the help article says the latter. This spec chooses "everyone back to Main call", and
   the AC tests that.
2. What can a Meet host do on a phone once rooms are open? Not observed. It informs the phone host
   decision, which the founder makes for our product regardless.
