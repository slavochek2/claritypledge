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
related: [p1688, p1711, p1746, p1748, p1787, p1822, p1825, p1827, p1865, p1337, p1592, p1742]
---

# P1908: Breakout rooms in calls, the way Google Meet does them

## Problem

**Situation:** A meeting or event call (P1711, P1746) puts everyone in one room of up to 30 people
(P1827). The host can let people in (P1825), and mute and remove controls are being built (P1865).
The call has no way to split into smaller groups and bring them back. In-person events already
split people across numbered tables with roles each round (`event_round_seats.table_no`, P1337),
and the host's "proposed tables" step is in effect a shuffle. Online, nothing does this.

**Complication:** The decision log already moved breakouts behind the paywall: *"Breakouts are
rejected at the free tier (unobservable, unorchestrable with strangers) and moved behind the
paywall"* (decisions.md, the GTM entry at line ~25951). "Breakout rooms the host can observe" was parked
until someone asked for it (decisions.md 2026-11-17 [product], item 7). The founder is asking
for it now, for meetings and for event calls, where online breakout rooms are to stand in for
tables later. That reverses the fishbowl-only ruling for online events (decisions.md 2026-09-28
and 2026-11-17); see Resolved Decisions.

> Founder, verbatim, 2026-12-23: *"Can you analyze how Google Meet does subrooms or how they're
> called breakout rooms … and then create a spec I guess. We want to be UX UI very similar to
> that and breakout rooms will be available only for premium users"*

> *"I can create like a number of rooms … and I can create a timer … I can see if people are in
> or not and then I can join myself those rooms … at the top it shows in which room I am … when
> I leave I go to the main room … I can close rooms … breakout rooms will be ending … I can drag
> and drop people from room to room … how does it work on mobile. Does it work at all?"*

> *"they can set it up on mobile so everything works both mobile and desktop"* · *"The host can
> create that even when he's alone, you know? And we don't know how many people will arrive."*

> On transcripts and chat: each breakout room should be *"a thread"* in the same chat, with its own
> transcription landing there, and *"why no chat inside rooms? isn't it just a thread people can
> navigate back"*.

> On event tables: *"shuffling practically could be assigning to breakout rooms right … maybe you
> do breakout rooms first and then separately we'll see if we connect … later"*

**Question:** What is the Meet-like breakout flow, for host and participant on desktop and phone,
that a Premium host can run inside our own call, where each room is a thread of the call's chat?

## Appetite

Blast radius: high. It changes `call-pass` (which engine room a pass is for), the call sweep, the
call screen for every person in a group call, the transcript destination and the plan check.
Reversibility: medium. The screen is a git revert, but the server change adds tables and a pass
path that must be rolled back together. Decision density: one open founder call (organisation
group chats) plus copy approval at UAT; the flow itself is decided by reference: copy Meet.

## Reference: how Google Meet does it

Observed 2026-12-23 in a Workspace Meet driven from two accounts in one browser, host and
participant, every state below screenshotted (33 captures, kept in the session scratchpad, not in
the repo, because they show account names). Phone states come from the founder's two DevTools
captures at 370 × 702. The help article "Use breakout rooms in Google Meet"
([host](https://support.google.com/meet/answer/13054147?hl=en&co=GOOGLE_MEET._MeetingUserType%3DHost),
[participant](https://support.google.com/meet/answer/13054147?hl=en&co=GOOGLE_MEET._MeetingUserType%3DParticipant))
fills gaps, marked *(help)*. Quoted strings are Meet's, verbatim.

**Host, before rooms exist.**
- Entry: Meeting tools (bottom right) → Tools → **Breakout rooms** · *"Break into smaller
  groups"*. The panel lists "Main call" with a count and the people in it, and one full-width
  primary **Set up breakout rooms**.
- On a 370 px phone the panel is a full-height sheet over the stage with the same content. The host
  can set up alone: the founder's capture shows Main call (1) with only the host, and the button.

**Host, setup.**
- Room count field (default **2**, a stepper beside it) with the rule *"Must be between 2 and 100"*,
  and **+ Timer**. Pressing + Timer adds a Timer block (minutes and seconds steppers, default
  **30 : 0**, a delete icon) with the line *"Rooms will close automatically when the timer ends"*,
  and the button becomes **Edit time**.
- **Assign rooms** · *"Type a guest name or drag it to move it between breakout rooms"*.
- People are spread for you: the guest was already in Breakout 1, the host stayed in Main call.
- Lists: Main call, then each room with an editable name field ("Breakout 1", "Breakout 2"), a
  count, and chips (avatar and name, an × once in a room). An empty list reads *"Type a guest name
  or drag it here"*. Typing a name into a room shows a dropdown of matching people (the host
  included); Enter places them. Hovering a chip says where the person is now (*"In main call"*).
- **Shuffle** and **Clear** sit under Main call. Clear put everyone back in Main call, after which
  both buttons were greyed. Shuffle was greyed throughout with one guest; what it does with more
  people was not observed.
- Footer: **Cancel** and **Open rooms** (primary). On the phone the footer stays pinned.

**Host, rooms open.**
- A short spinner in the panel, then a grey banner across the top: **"Breakout rooms are in
  session · Ending in 2 minutes"** (the time part only when a timer is set; it counts in whole
  minutes).
- The panel lists Main call and each room with its people. A green dot means the person is there; a
  yellow dot means they are assigned somewhere else and have not gone yet. An empty room reads
  *"No one is in the room"*. Each room has **Join**; the room the host is in has **Leave**.
- Footer: **Edit rooms** and **Close rooms** (primary).
- **Edit rooms** shows the setup view live: the timer counting down (0 : 34), Edit time, the lists,
  then **Cancel** and **Save changes**.
- If the host was assigned a room too, the host gets the same Join prompt as everyone else.
- Join takes the host into the room, which is a separate meeting underneath (the address changes
  to another meeting code). The banner turns yellow: **In "Breakout 2" · Ending in 2 minutes**.
- The main call may sit empty while everyone is in rooms; nothing ends it.

**Participant.**
- When rooms open: a banner **"You're invited to 'Breakout 2' · Ending in 2 minutes"** with
  **Join**, and a dialog **"Join a breakout room"** · *"You've been invited to join 'Breakout 2'.
  You can return to the main call at any time."* · **Cancel** · **Join**. Cancel closes the dialog;
  the person stays in the main call and the banner keeps its Join.
- Join: a full black screen **"Joining 'Breakout 2'"** with a spinner, about 3 seconds.
- In the room: a banner **In 'Breakout 2' · Ending in 2 minutes** (yellow with a timer, blue
  without one, with no time part) with **Ask for help** and **Return to main call**.
- **Ask for help**: a toast *"Asked for help"* · **Cancel**, and the banner action becomes **Cancel
  request for help**. The host sees a toast *"'Breakout 2' asked for help · Requested by <name>"*
  · **Later** · **Join**, and the room's row in the panel gets a highlighted line *"Asked for help ·
  Just now"*. When the host arrives, the participant's banner action becomes the label **The host
  is here**.
- **Return to main call**: no confirmation, about 3 seconds of black screen, then the main call.
- Chat in a room is its own panel, *"In-call messages"* · *"Continuous chat is turned off. Messages
  will not be saved for meeting participants when the call ends."* Room chat is thrown away.

**Ending.**
- Close rooms → dialog **"Close all breakout rooms?"** · *"Everyone will be returned to the main
  room in 30 seconds"* · **Cancel** · **Close all rooms**. The host's banner reads **"Breakout
  rooms are ending in 28 seconds"**, counting down, and the button becomes **Close rooms now**.
- In the last 30 seconds (of a timer, or after Close rooms) the banner turns red for everyone in a
  room: **In 'Breakout 2'** · a round seconds counter · *"When the timer expires, you'll move to the
  main room and your mic and camera will be turned off"* · **Return to main call**. Someone already
  back in the main call sees the grey *"Breakout rooms are ending in 15 seconds"* with no action.
- At zero everyone is moved and sees a dialog **"You're back in the main room"** · *"Your breakout
  room has closed and you've been moved to the main room. Your microphone and camera are turned
  off."* · **Got it**. The host gets it too.
- Afterwards the panel still lists the rooms with Join greyed, and **Set up breakout rooms** again.
  Setup reopens with the names kept, each person placed where they last were, and no timer.

**Not observed:** a participant on a phone (*help*: Ask for help is under the phone's menu), a phone
host with rooms open, drag on touch, someone joining the call while rooms are open (*help*: they
land in the main call), Shuffle with several people, and co-hosts.

## Solution

### Where it is offered

- **Who is the host:** P1865 D3's host. In a meeting made by people (`circle`), the member the
  server already treats as host; in an event's call, the event's host.
- **Which calls:** meetings (`circle`) and event calls, whenever more than one other person can
  arrive. A one-on-one chat (`dm`) is always exactly two people (`chat_conversations_dm_pair`),
  so it gets none.
  [FOUNDER DECISION: organisation group chats (`group`, the one automatic chat per organisation,
  all its members). They have no host under P1865 D3. (A) whoever starts that chat's call is its
  host for the call, which changes P1865 D3 and must be told to the P1865 session, recommended,
  because an organisation's own all-hands is where breakouts get used; or (B) no breakout rooms in
  organisation chats for now, and P1865 stays as it is.]
- **Plan:** rooms open only when `_plan_limited(host)` is false, the same gate as recording, which
  honours the plan-enforcement switch. Anyone in the call can be sent into a room. A Free host who
  opens Breakout rooms gets the P1822 upgrade prompt instead of the panel.
- **Alone is fine:** the host can set up and open rooms with nobody else in the call. People who
  arrive later land in the main call and appear under Main call for the host to place.

### What a person sees

The screens and words copy Meet as recorded above, with these differences only:

1. **Entry** is the call's ⋮ menu → **Breakout rooms**, because our call has no Meeting tools panel.
2. **Room count is 2 to 15** (our call holds 30), with the rule *"Must be between 2 and 15"*.
3. **Each room is a thread of the call's chat** (next section), so the chat panel inside a room
   shows that room's thread and does not say messages will be lost.
4. **The prompt's buttons are Join and Not now.** Not now does what Meet's Cancel does.
5. **Touch:** on a phone, setup works as in Meet (type a name into a room), and tapping a chip
   opens a **Move to** list of the rooms, because drag on touch was not observed working.
6. **Shuffle** spreads everyone except the host evenly across the rooms; opening setup does a
   Shuffle once. Shuffle and Clear grey out when they would change nothing.

Desktop and phone get every host and participant action. There is no desktop-only step.

### Each breakout room is a thread

- **Opening rooms posts one thread root per room** in the call's chat (room name and opening time),
  written by the server. Renaming a room while it is open retitles its root.
- **Speech in a room goes to that room's thread.** The transcript destination already sends an
  event's speech into its round and table threads (`_transcribe_decide_destination`, P1592); a
  breakout room is one more place it can choose. Speech in the main call goes where it goes today.
  Cost does not change: transcription is microphones × minutes (P1742).
- **Chat typed in a room goes to that room's thread.** While in a room the chat panel opens on the
  thread, with Back to the call's chat.
- **Threads stay after the rooms close**, readable by everyone in the chat, like any thread. Each
  opening of rooms makes new threads; a second round does not reuse the first round's.

### How it works underneath (architectural decisions)

1. **One parent call, several engine rooms.** A conversation can hold one running call
   (`chat_calls_one_running`), and this spec keeps that. The breakout session, its rooms (each with
   its thread root), each person's assignment and each person's current room are new rows owned by
   the parent call.
2. **A pass names where it is for.** Today `call-pass` reads only `{ conversationId }` and derives
   one engine room per call (`callRoomName`, `handler.ts:145`). The request gains a target, either
   the main room or room *n* of the running parent. The server grants a room pass only to the host or
   to a person assigned to that room, while the session is open. It refuses with a new reason code
   otherwise (not a 500). A request for a room never starts a call: if the parent has ended, it is
   refused. The 30-person cap is checked across every room of the parent at the moment of the pass,
   since an engine room's `max_participants` limits one room only.
3. **Two places for a person: assigned and current.** The host's plan is the *assignment*. The
   *current room* is written by the server when it grants a pass. A refresh or a reconnect rejoins
   the current room, so pressing Return to main call is never undone. A pending prompt, and the
   yellow dot, are just assigned ≠ current.
4. **The sweep owns every room of the call.** Breakout engine rooms get a name the sweep resolves
   to their parent call, and the orphan pass deletes them only when the parent is not running or
   the room is not in an open session. The empty and alone rules count distinct people across the
   main room and all its breakout rooms, so a call is not ended as `empty` (2 minutes) or `alone`
   (5 minutes) while its people sit in breakout rooms (p1822 sweep, migration
   `20261212023529…`, lines 218–239). A host alone in a room still counts as alone, as today.
   Metering and removal act on every room. A sweep run reads at most 16 rooms per call within its
   existing time budget, and any rooms it does not reach wait for the next run.
5. **Room moves have their own allowance.** Moving within one running parent call (Join, Leave,
   Return, a host move, the automatic return at close) does not count against the 6-per-5-minutes
   pass rule or the 12-pass backstop. It is bounded by its own per-person limit, sized for a host
   visiting every room twice in 5 minutes.
6. **Closing has two times.** An optional `timer ends at` and a `closes at`. Close rooms sets
   `closes at` to the earlier of now + 30 s and any time already set. Close rooms now sets it to now.
   A timer makes `closes at` its own end, and the red countdown shows over its last 30 seconds. A
   repeated request changes nothing. At `closes at` the server stops granting room passes, and each
   client moves itself to the main room with mic and camera off. Within one sweep run, the server
   removes anyone still connected to a breakout engine room. A hidden tab or a sleeping phone is
   moved back when it next becomes visible, because its current room is then the main room.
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
   run's room listing, so they can be up to one sweep run out of date.
10. Default names are "Breakout 1…N", renamable. Deleting an occupied room while open moves its
    people to Main call. Setup after a close keeps names and last places, without the timer.
    Screen-share size (≤10 people, decisions.md P1780 entry) is still counted on the whole call.
11. **Recording:** none inside breakout rooms (Meet does the same). Opening rooms stops a running
    recording through its normal Stop, and Start recording is unavailable while rooms are open.
12. **Older clients.** A client without this release ignores the session and stays in the main
    room. The host sees them in Main call. Nothing breaks for them.

### Event tables

Build breakout rooms first, standalone, and connect them to event tables in a later spec, as the
founder suggested. Round seating (P1337) carries roles (first, second, observer), table topics,
per-round timing and attendance; breakouts carry only room membership. That later spec opens an
online round's "proposed tables" as rooms. It needs an identity mapping
(`event_round_seats.room_member_id` points at `event_room_members`, while call passes are per user)
and a table-to-room mapping (tables 1–99, rooms 1–15). Assignments stored as (person, room) pairs
keep that a translation, not a redesign. Until then an event host opens rooms by hand, like any
host.

## Resolved Decisions

Founder, 2026-12-23. *"ok rest"* accepted the recommendations below; the founder can still change
any of them.

- **Premium host only.** The host's plan decides; anyone in the call can be sent into a room.
- **Event calls get breakout rooms now.** This reverses the 2026-09-28 and 2026-11-17 rulings that
  online events run as a fishbowl with no breakouts; record it in decisions.md at `/kdd`. Linking
  them to tables is later.
- **Full setup on a phone**, not desktop-only (founder's captures show Meet allows it).
- **The host can set up alone.** No "needs two people" rule.
- **Participants are asked** (Join, Not now); closing moves everyone back without asking.
- **Each room is a thread** with its own transcript and chat, and the thread stays after the room
  closes. This departs from Meet, which deletes room chat.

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
- Speech and chat from a room land only in that room's thread, never in another room's.
- A knock to be let in (P1825) and an Ask for help reach the host in whichever room the host is in.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A person stays connected to two engine rooms after a move | MITIGATE | Leave before join; e2e counts connections from the engine's own participant listing, not from audio |
| Audio leaks between rooms | MITIGATE | e2e plays a known tone in room 1 and checks room 2 receives none, with a positive control in room 1 |
| A move drops the mic on Android (the P1688 failure class) | MITIGATE | Real-phone move check: `scripts/phone-check-android.mjs`, plus the capture lifecycle (no second mic opening) |
| A transcript line lands in the wrong room's thread around a move | MITIGATE | The destination is the speaker's current room at the line's time; e2e speaks across a move and checks both threads |
| The sweep's time budget cannot cover 16 rooms on a busy minute | MITIGATE | At most 16 rooms per call per run; unreached rooms wait for the next run; a test with 15 open rooms holds the budget |
| Bottom banner and footer hidden under a phone's toolbar | MITIGATE | Real-device check per `visual-qa.md` (P1830), not emulation |
| 30 return passes at once queue on one lock | ACCEPT | 30 passes inside the 30-second close window; measure in e2e before tuning |
| Presence dots lag by up to one sweep run | ACCEPT | Prompts and moves do not depend on them |
| P1865 controls (mute, remove) act on one engine room | ACCEPT | When both are in, those controls must act on the room the person is in; noted for whichever lands second |
| iPhone calls | ACCEPT | Breakouts follow whatever the call path allows on iPhone today; no new iPhone work |
| Screen share counted on the whole call (30 people, so no share in a room of 5) | DEFER | Revisit once rooms are used; it is a database and call-pass change (decisions.md P1780 entry) |

**Non-Goals**
- Do NOT connect breakouts to event round tables (`event_round_seats`) in this spec.
- Do NOT let participants pick their own room.
- Do NOT add co-hosts.
- Do NOT offer breakout rooms in one-on-one chats.
- Do NOT relax `chat_calls_one_running` or add a second call row per breakout room.
- Do NOT add recording or live-streaming inside breakout rooms.

## UX Notes

States the screen must handle: no rooms yet (one button, Set up breakout rooms); setup with the host
alone; rooms open with the host in the main call; host inside a room; a room with nobody in it; someone
assigned but not there (yellow dot, prompt pending or Not now); someone who asked for help; the host
arriving after a help request; the last 30 seconds; back in the main room (the Got it dialog); a person
who joins the call while rooms are open (main call, under Main call); a refresh (rejoins the current
room); the host leaving; an occupied room deleted in Edit rooms; a room join that fails (back to the
main room, with a line saying so); setup again after a close (names and places kept); a Free host (the
upgrade prompt).

Per `visual-qa.md`: one primary button per view (Set up breakout rooms, Open rooms, Close rooms or
Close rooms now, Save changes), no white action buttons, no disabled primary. Phone: the panel is a
full-height sheet and its footer stays above the browser toolbar.

## UI Contract

Draft copy, Meet's wording adapted; `'<room>'` is the room's current name.
[FOUNDER DECISION: approve or change this copy at UAT, P1711 precedent.]

| Place | Text |
|---|---|
| ⋮ menu item | Breakout rooms |
| Panel title | Breakout rooms |
| Empty panel button | Set up breakout rooms |
| Room count suffix / rule | rooms / Must be between 2 and 15 |
| Timer buttons / line | + Timer, Edit time / Rooms will close automatically when the timer ends |
| Assign heading / hint | Assign rooms / Type a name or drag it to move it between breakout rooms |
| Empty list | Type a name or drag it here |
| Empty room (open) | No one is in the room |
| Buttons | Shuffle · Clear · Cancel · Open rooms · Join · Leave · Edit rooms · Save changes · Close rooms · Close rooms now · Move to |
| Host banner | Breakout rooms are in session · Ending in N minutes / Breakout rooms are ending in N seconds |
| Invite banner + dialog | You're invited to '<room>' · Join / Join a breakout room · You've been invited to join '<room>'. You can return to the main call at any time. · Not now · Join |
| Joining screen | Joining '<room>' |
| In-room banner | In '<room>' · Ending in N minutes · Ask for help · Return to main call |
| Help states | Asked for help · Cancel / Cancel request for help / The host is here |
| Host help toast / row | '<room>' asked for help · Requested by <name> · Later · Join / Asked for help · Just now |
| Close dialog | Close all breakout rooms? · Everyone will be returned to the main room in 30 seconds · Cancel · Close all rooms |
| Last 30 s banner | In '<room>' · N · When the timer ends, you'll move to the main room and your mic and camera will be turned off · Return to main call |
| Back dialog | You're back in the main room · Your breakout room has closed and you've been moved to the main room. Your microphone and camera are turned off. · Got it |
| Thread root | '<room>' · breakout room, opened HH:MM |

Banner colours follow Meet: grey for the host in the main call, yellow in a room with a timer,
blue in a room without one, red in the last 30 seconds, using our design-system tokens.

## Acceptance Criteria

- [ ] A Premium host alone in a meeting opens Breakout rooms on desktop, sets 3 rooms and a timer,
      renames one, and opens the rooms. A person who joins afterwards is in the main call and shows
      under Main call.
- [ ] With several people present, setup has spread everyone but the host across the rooms. Shuffle
      re-spreads them, Clear puts everyone in Main call, and the host places people by drag, by
      typing a name, and (on a phone) by Move to.
- [ ] The same setup, open, edit and close work on a phone, checked on a real Android device.
- [ ] Each assigned participant gets the invite banner and dialog naming their room. Not now keeps them
      in the main call with the banner's Join. Join takes them in. The engine's participant listing
      shows each person in exactly one room. A tone played in room 1 is received in room 1 and not in
      room 2.
- [ ] Banners show the strings in the UI Contract for host and participant, with and without a timer.
- [ ] The host's panel shows a green dot for people where they are and a yellow dot for people assigned
      elsewhere, matching the engine's listing within one sweep run.
- [ ] With everyone in breakout rooms and the main room empty for 15 minutes, the parent call is
      still running, and the rooms close on the timer.
- [ ] The host visits every one of 6 rooms and returns to the main call after each, inside 5 minutes,
      and no pass is refused.
- [ ] The host edits rooms while they are open. A moved person gets a new prompt and moves. Deleting
      an occupied room moves its people to Main call.
- [ ] Close rooms shows the 30-second dialog. The banners count down and turn red over the last 30
      seconds. Everyone is back in the main call 30 seconds later plus connect time, without pressing
      anything, with mic and camera off and the Got it dialog. Close rooms now ends it at once. A timer
      closes the rooms the same way.
- [ ] After a close, Set up breakout rooms reopens with the names kept and each person where they last
      were, and no timer.
- [ ] A participant whose tab is hidden when the rooms close is in the main call when the tab is shown
      again. They are not shown as removed or as the call having ended.
- [ ] A participant presses Return to main call, refreshes, and is still in the main call.
- [ ] A participant presses Ask for help. The host, inside another room, sees the toast with Later and
      Join and the row on that room. When the host joins, the participant's banner says The host is
      here. A knock to join the call also reaches the host in a room.
- [ ] Opening rooms posts one thread per room in the call's chat. Words spoken in a room appear in that
      room's thread and in no other place. A message typed in a room appears in that room's thread.
      After the rooms close, the threads are still there and readable.
- [ ] Mic, camera and capture keep working across a move. A screen share ends on a move. A running
      recording stops when the rooms open.
- [ ] The host leaving the call closes the rooms after 30 seconds.
- [ ] Server refusals, each shown by a direct call to the server action: a Free host opening rooms; a
      person who is not the host opening, editing or closing rooms; a person not assigned asking
      for a pass to a room; a pass to a room after the parent call ended (refused, and no call starts).
- [ ] Ending the parent call removes every breakout engine room within one sweep run.
- [ ] An event host opens rooms in an event call the same way.
- [ ] On a real Android phone, a participant joins a room, speaks and is heard, returns, and the mic
      keeps working throughout (`phone-check-android.mjs`), with no second microphone opening.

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
| Realtime messages | One session update, 6 thread roots and one assignment row per person on open (≈ 37), and the same order on close and on each edit | Rides the chat channel already subscribed |
| Engine reads (sweep) | Up to 7 room listings per call per sweep run instead of 1, which is 6 × 15 ≈ 90 extra listings per session at one run per minute | Server-to-engine requests, unmetered on LiveKit's plans as read |
| Transcription | Unchanged: microphones × minutes (P1742); rooms change where lines are posted, not how many | — |

## Pre-deploy Checklist

- [ ] Migration (breakout session, rooms and thread roots, assignments, current room, close times,
      transcript destination, sweep and pass changes) applied before the `call-pass` deploy, by `/push`.
- [ ] `call-pass` redeployed with the target-room pass path and the sweep's room handling.
