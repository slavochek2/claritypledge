---
status: all-done
type: story
rank: 444
workstream: live
created_date: '2026-12-23'
tags: [calls, breakout-rooms, host, premium]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
depends_on: [p1865, p1892]
related: [p1688, p1711, p1746, p1748, p1787, p1822, p1825, p1827, p1865, p1337, p1592, p1742]
spec_review_hash: 6e8a8f0c562affff51ee4aecdea456f6bec87e036a1308a74a6aa0ba2b6f4ffa
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-29
---

# P1908: Breakout rooms in calls, the way Google Meet does them

## Problem

**Situation:** A meeting or event call (P1711, P1746) puts everyone in one room of up to 14 people
(`_chat_call_limits`, P1892; it was 30 in P1827). The host can let people in (P1825), and mute and remove controls are being built (P1865).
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
path that must be rolled back together. Decision density: copy approval at UAT is the only open
founder call; the flow itself was decided by reference: copy Meet. Since the first try the reference decides only what is
needed, and our own call where it goes (Changed after the first try).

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
  off."* · **Got it**. The host, who was in a room at that moment, got it too.
- Afterwards the panel still lists the rooms with Join greyed, and **Set up breakout rooms** again.
  Setup reopens with the names kept, each person placed where they last were, and no timer.

**Not observed:** a participant on a phone (*help*: Ask for help is under the phone's menu), a phone
host with rooms open, drag on touch, someone joining the call while rooms are open (*help*: they
land in the main call), Shuffle with several people, and co-hosts.

## Solution

### Changed after the first try (founder, 2026-12-27)

The first build copied Meet closely and passed its checks. The founder tried it and accepted these changes; they are
part of P1908 and are built before it ships. Where a later section still describes the first build, this one wins.

1. **No Ask for help.** The button, the host's card, the row in the panel and "The host is here" go. *"they can message
   hosts in another way, you know, like just opening the meeting chat"*. A message written in a room must therefore reach
   the host wherever the host is: check it first, since the call's message notice reads the chat's last message and may
   not cover a thread.
2. **No banner of our own.** The call already has a top bar with the people and the time, so ours was a banner on a
   banner. In a room that bar names the room, its people and the time left ("Red · 2 · 18 min"), on one slim line on a
   phone, red over the last 30 seconds. Transcription and recording keep their place in it.
3. **Everybody sees the rooms.** While rooms are open, pressing the room's part of the top bar opens the rooms list for
   anyone in the call: every room, who is in it, and Return to main room. Set up, Edit rooms and Close rooms stay the host's.
4. **People may choose their own room.** Join is on every room in that list. The host has a switch to turn this off; it
   is on by default. Off: only the host and the people assigned to a room may enter it, as in the first build, and
   nobody is moved by the switch itself. The server enforces it, not only the page. The invitation dialog stays for the
   people the host places; after Not now, Join is in the list.
5. **A room's line in the chat looks like what it is.** The thread's root uses the transcript's row
   (`TranscriptRootContent.tsx`: icon, title, time, an Open line, replies), not a new kind of card. It opens with one tap also
   when nobody has written, during the rooms and after them, in the call's chat and in the chat itself. The room you are in is marked.
6. **Transcription is one switch for the whole call.** Starting or stopping it anywhere, in the main room or in any
   room, applies to the main room and every room. Today a start inside a room brings in only the people of that room,
   because the automatic join looks at who is in the same engine room (`who-transcribes.ts`, `call-auto-transcribe.ts`).
7. **Clarify reads only the words of the room it is pressed in** (the main room counts as one). Today it takes every line of
   the recording in a meeting or organisation call (`clarify_start_recording` and `_clarify_begin_recording`,
   `rec_kind = 'room'`), so words from another room get in. A defect; it must not ship.

**How the changes are built** (settled at `/dev`, 2026-12-27, from the code):

- **Messages (1).** Checked: a message in a thread does not reach the call's notice today. The chat list, which the notice
  reads, ignores thread replies. The chat's own message feed delivers every message, so the notice listens to it: a person's
  message in an open room's thread is announced to the host wherever the host is, and to the people who are in that room, with
  the room's name ("Red · Anna: are we done?"). People in other rooms get nothing. Never your own message, a transcript line,
  or a thread you have on screen. One notice per room: a newer message replaces only its own room's. Pressing the notice opens
  that room's thread. The dot on the Chat button stays until each room's thread with a message you have not seen was opened;
  the same dot stands on that room's line in the chat, since at most three notices show at once. Who joined or left
  makes way for a room's message; four rooms writing at once push out the oldest. Known limitation: after a lost connection
  the newest 100 messages of all rooms together are read, so more than 100 in one room can hide another's.
  After a dropped connection the open rooms' threads are read once, so a message sent meanwhile is announced too. So is the call's own copy of the rooms, so what the host changed meanwhile
  arrives for someone who came by the meeting link as well. While the
  call is minimised, the host gets the same line as a card over the page, as the invitation is.
- **Top bar (2).** The room's part is a button beside the people's part, and opens the rooms list. On a phone:
  `Red · 18 min` and the people pill with its count; a long name is cut, the time never is; the call's own running time is not
  shown there while rooms are open, but "Reconnecting…" is. In the main room it reads "Breakout rooms · 18 min". Red only
  inside a room. The sentence about being moved is one of the call's notices, said once when the last 30 seconds begin. While
  a phone's controls are hidden (P1909), a room's last 30 seconds bring them back. When a narrow phone has no space for all
  of it, the room's name goes first, then the words "Breakout rooms" (its icon stays), then the people's count, and with
  everything in the bar at once the icon too; never the time, the transcription mark or the waiting guest. While the connection is lost its icon stands there also when the word does not fit. On desktop beside an
  open panel the call's name goes first, then the name of whoever started transcription, then the room's name.
- **Rooms list (3, 4).** The same sheet as the host's. Your own room is marked, Return to main room stands on the Main room
  box, only while you are in a room, and there is no separate Leave. A participant's sheet closes when the rooms close.
- **The host's switch (4).** Stored on the breakout session (on by default) and published in the call's copy; the host sets it
  in setup or in the open list, and a later setup starts from the last choice. The pass check asks for: the rule of the first
  build, or the switch on and the person already in this call: present when the rooms opened, or arrived in the main room since
  (`chat_breakout_people` has them). The sweep keeps the first build's rule, so nobody is put out by the switch. A room a
  person chose is their assignment, as with any Join, so with the switch turned off they stay in it and a reconnect brings
  them back to it. Return to main room gives the room up, as in the first build: with the switch off, only the host can place
  them again. A copy without the field reads as off. A Join the server refuses while the rooms are open (the switch was just
  turned off, the room was just deleted) leaves the person in the room they were in, microphone and camera as they were, and
  says so; it is not shown as the rooms having closed. After Not now such a refusal does not bring the invitation back. While the server
  gives nobody a pass for a room (over the move limit, a late sweep, a full call) it does for the main room, so the person lands
  there with microphone and camera as they were, and is told which room could not be joined.
- **Transcription (6).** "Who is in the call" for the automatic join, the stop, the start notice, the Transcribe control and
  the hidden-controls check becomes this page's own people plus everyone the copy shows present in another room.
- **Clarify (7).** A press stores the breakout room the presser is in, from the server's record (none: the main room). Lines
  are then kept only if their speaker was in that same place while the words were spoken. A live line is stored seconds after
  it was spoken, so its stored time is not used. The device says with each live piece where the whole piece was recorded, and
  the server keeps the line only if its own record of the speaker's stays agrees. A piece that spans a move or an interruption
  has no known place. Such a piece, and one from a page that says nothing, is judged by time alone, with every doubt against
  it: the server's ledger (P1861) gives the latest moment the audio can have ended, so it is taken to have begun at that
  moment minus its length minus 15 seconds (the upload limit); without a ledger row, any time in the 5 minutes before it was
  stored. "Not known" is never read as the main room: while rooms are open, a person who has been in a room and whose record
  has a gap is left out. So up to about half a minute around a move can be missing from Clarify, but never appear in the wrong
  room. This filter comes on top of today's rules, so an event call never reads more than it does now. A follow-up takes both
  the place and the cutoff of the draft it is about, or of the newest finished one; a picked topic has those of the press that
  found it, also after that press is deleted; when neither is known the follow-up is refused. A new press in another room does
  not start from the earlier room's draft. Known limitation, as before this feature: in an event call a follow-up on a picked topic
  whose press was deleted takes the round of the newest press left, or is refused when none is; its place still holds. The list of points already made, which tells Clarify what not to repeat, and the
  owner's own typed directions still cover the whole call. Clarify on the whole chat is another button: it reads what is
  posted in the chat, which everyone in it can read, and does not change.
- **Help (1).** The page never calls it. The function and its columns are removed from the database (`20261228162516`; founder, 2026-12-28).
- **Leave from a hidden tab.** The red Leave button also tells the server when the call's tab is hidden, as in the floating window:
  one request per press, never repeated (metered-services rule 3, eighth exception; founder, 2026-12-28). Before, a host who left
  that way closed the rooms only after two sweep runs.
- **A slow move says so.** After 8 seconds on "Joining '<room>'" or "Returning to the main room", the line "Your connection is
  slow. Still trying…" stands under it until the person is there (founder, 2026-12-28, after a 33-second join on bad Wi-Fi looked
  hung; the same line on the way back is ours). A clock on the page: no request, and the retries are unchanged.
- **One name for the place everyone returns to: "main room"** (founder, 2026-12-28), everywhere the breakout texts name it. "The call" is the
  whole thing. Meet mixes "main call" and "main room"; the Reference section keeps its words.

### Where it is offered

- **Who is the host:** P1865 D3's host, widened by this spec for organisation chats. In a
  meeting made by people (`circle`), the member the server already treats as host; in an event's
  call, the event's host; in an organisation group chat (`group`, the one automatic chat per
  organisation), whoever started that call (`chat_calls.started_by`), for that call only, and never
  a restricted account (P1865's rule). The widening lives in the one place P1865 decides the host,
  so P1865's mute and remove controls follow it into organisation calls. Today that function is a
  CASE on chat kind (`circle`, `event`, else none) in P1865's migration `20261223162415`, so this is
  one added arm. Three things carry over from P1865, confirmed by its session on 2026-12-24: a
  restricted starter is no host; every host action still re-checks, at the press, that the host can
  use the chat; and there is one host at a time. In a meeting the role passes on when the host leaves the
  meeting chat (P1748); the new host then holds the open rooms, and decision 7 looks at the new host. If the starter leaves the call, the rooms
  close as in decision 7 below. If the starter is removed from the organisation chat mid-call, the
  removal itself records on the call that its host is gone (`host_revoked_at`), so getting access
  back later does not restore it; the call has no host from then on, the rooms close as in decision
  7, and nobody takes over.
- **Which calls:** meetings (`circle`), organisation group chats (`group`) and event calls, whenever
  more than one other person can arrive. A one-on-one chat (`dm`) is always exactly two people
  (`chat_conversations_dm_pair`), so it gets none.
- **Plan:** rooms open only when the call itself is not plan-limited: `_plan_limited` is false for
  the call's plan host (`_plan_call_host`, the same person recording checks), and the person pressing
  is the host above. The two are the same person in event and organisation calls. In a meeting they
  can differ, when a member other than the meeting's host started the call; that call is then held
  to the starter's plan, so a Free starter's call (two people under P1822) offers no rooms. With plan
  enforcement off, `_plan_limited` is false for everyone and nobody sees an upgrade prompt; with it
  on, a host whose call is limited gets the P1822 upgrade prompt instead of the panel. Anyone in the
  call can be sent into a room.
- **Alone is fine:** the host can set up and open rooms with nobody else in the call. People who
  arrive later land in the main room and appear under Main room for the host to place.

### What a person sees

The screens and words copy Meet as recorded above, with the changes under "Changed after the first try" and these differences:

1. **Entry** is the call's ⋮ menu → **Breakout rooms**, because our call has no Meeting tools panel.
2. **Room count is 2 to 15** (a range the founder accepted when a call held 30;
   it holds 14 since P1892, so more than 13 rooms cannot all be used. Confirm at UAT), with the rule *"Must be between 2 and 15"*.
3. **Each room is a thread of the call's chat** (next section), so the chat panel inside a room
   shows that room's thread and does not say messages will be lost.
4. **The prompt's buttons are Join and Not now.** Not now does what Meet's Cancel does.
5. **Touch:** on a phone, setup works as in Meet (type a name into a room), and tapping a chip
   opens a **Move to** list of Main room and every room, because drag on touch was not observed
   working. Moving someone to Main room unassigns them and leaves everyone else as they are.
6. **Shuffle** spreads everyone except the host evenly across the rooms. It is available when at
   least two people besides the host are in the call; Clear is available when anyone is in a room.
   The first setup in a call spreads people once, also when only one person besides the host is there (they start in the first room, as in Meet). Every later setup, and Edit rooms, shows the
   current assignments and does not shuffle.
7. **Each room has a delete icon** (seen in the founder's 25-room captures; the 2-room walkthrough
   could not show it, since 2 is the minimum). With 2 rooms left the icon is not shown.
8. **Limits:** a timer is 1 to 180 minutes, in whole seconds; a room name is 1 to 60 characters, trimmed.
   The time left counts whole minutes, rounded up, until the last 30 seconds, then seconds.

Desktop and phone get every host and participant action. There is no desktop-only step.

### Each breakout room is a thread

- **Each room has a stable id and one thread root**, a server-written system message in the call's
  chat (room name; the page adds the opening time from the message's own time), the way a transcription session's root is (`system_kind`,
  `transcribe_session_threads`). A room added while rooms are open gets its root when it is added.
  Renaming retitles the root through one title function. Deleting a room keeps its thread and what
  was said there; deleting and re-adding makes a new room with a new thread. Each opening of rooms
  makes new rooms and threads; a second round does not reuse the first round's.
- **Speech in a room goes to that room's thread, through the cleanup job.** Corrected at `/dev`
  2026-12-26: the first draft routed lines through `_transcribe_decide_destination`, the poster and
  its retry, but P1596 retired live posting (`record_transcribe_slice` posts nothing,
  `_transcribe_retry_one` only returns). Chat text is posted by `_post_clean_round_item` when the
  session or round has ended, per speaker and recording time. That one function gains a lookup, before
  its round, session and outside-rounds branches: a speaker whose room history (decision 3) has them
  in a breakout room at that time posts to that room's thread. As today, the words appear once the
  transcription is cleaned, not while people speak.
- **A line belongs to the room it was recorded in.** The posting key is the recording time, not the
  time a line was stored. The audio the cleanup reads is cut at each room move, so no posted piece
  spans two rooms. The loudest-microphone rule drops the last part-second of every segment today, which
  would lose words before each move, so the worker now scores that part-second too. A time the room history does not cover goes where it goes today.
- **The loudest-microphone rule applies inside one room only.** The cleanup keeps, each second, only
  the loudest microphone of those it compares (`loudest_masks`, `round_clean.py`). Compared across
  the whole call, rooms talking at the same time would erase each other's words. While rooms are open
  the session's segments are therefore split at every move and per room, each with only that room's
  people in `compare_ids`. Segments are made in three places (room end, before round 1, round cut), so one
  trigger on `transcribe_round_clean_jobs` splits them all; a round job then reads its `segments`, and
  its completeness is judged per person over all of them, not on the first. A session with rooms
  always takes the cleanup, never P1861's live text. Found at `/dev` 2026-12-26.
- **In an event call** while rooms are open, a speaker in a breakout room posts to that room's thread
  instead of a round or table thread. A speaker in the main room is routed as today.
- **Posting follows the existing switches.** If posting or capture is off, nothing is posted, as
  today, and lines held while it was off follow today's rules when it comes back. Cost does not
  change: transcription is microphones × minutes (P1742).
- **Chat in a room.** While in a room the chat panel opens on the room's thread, and its composer
  posts there. Back shows the call's chat, whose composer posts to the call's chat. An unsent draft
  stays with its thread when the person is moved; a send already in flight lands in the thread it
  was sent to.
- **Who reads the threads:** everyone who can read the call's chat, during the rooms and after,
  like the session thread today.

### How it works underneath (architectural decisions)

1. **One parent call, several engine rooms.** A conversation can hold one running call
   (`chat_calls_one_running`), and this spec keeps that. The breakout session, its rooms (each with
   its thread root), each person's assignment and each person's current room are new rows owned by
   the parent call.
2. **A pass names where it is for.** Today `call-pass` reads only `{ conversationId }` and derives
   one engine room per call (`callRoomName`, `handler.ts:145`). The request gains a target, either
   the main room or room *n* of the running parent. The server grants a room pass to anyone who has been in this call since the rooms opened while the host lets people choose their room; with that switch off, only to the host, to a person assigned to that room, or to a
   person whose current room it is (a refresh while a new prompt waits). Always only while the session is open and the room exists. It refuses with a new reason code
   otherwise (not a 500). A request for a room never starts a call: if the parent has ended, it is
   refused. The call's people cap (`_chat_call_limits`, 14 today) is checked across every room of the parent at the moment of the pass,
   since an engine room's `max_participants` limits one room only.
   A pass already issued cannot be recalled. It lasts at most 5 minutes and never past a deadline that
   was set when it was issued; the sweep removes anyone connected to a room that is not their current one.
3. **Assigned, current, and a history.** The host's plan is the *assignment*. The *current room*
   is written by the server when it grants a pass, and each stay is kept with its start and end
   times (the history transcript routing reads). A client leaves its old room first and asks for the pass
   after, so words said before a move belong to the old room. A failed connect ends in a main-room pass, which ends the stay. A refresh or a reconnect rejoins the current room,
   so pressing Return to main room is never undone. A person's own Join or Return also sets
   their assignment to where they went, so the host sees them there. The hollow blue dot is assignment
   ≠ current. The prompt is a separate state per person: it shows when the host gives them a new
   room, Not now dismisses it until the host changes their room again (Join stays in the rooms list),
   and Join clears it.
4. **The sweep owns every room of the call.** Breakout engine rooms get a name the sweep resolves
   to their parent call, and the orphan pass deletes them only when the parent is not running or
   the room is not in an open session. The empty and alone rules count distinct people across the
   main room and all its breakout rooms, so a call is not ended as `empty` or `alone` while its people
   sit in breakout rooms. Their limits stay P1892's (alone: 5 minutes, or 21 with the Stay prompt in
   meetings and online events; migration `20261222073413`). One person alone in the whole call still
   counts as alone, in whichever room. Metering and the newest-share rule count each room on its own, since people receive
   only their own room. A sweep run lists a call's rooms (at most 16) together and all or nothing: if
   one cannot be read, the whole call waits for the next run, because the database takes a person who is
   not in the list as gone.
5. **Room moves have their own allowance.** Moving within one running parent call (Join,
   Return to main room, a host move, the automatic return at close) does not count against the 12-pass
   backstop (the 6-per-5-minutes rule counts different calls, so it never applied). Its own limit is 60
   moves per person in 5 minutes, a host visiting 15 rooms twice and returning each time.
6. **Closing has three deadlines and closes at the earliest.** A timer's end, an explicit close,
   and a host departure (decision 7) are kept apart. Close rooms sets the explicit close to now +
   30 s, or to the timer's end if that is sooner, and the dialog names the real number of seconds.
   Close rooms now sets it to now. A deadline only ever moves earlier through these two; a repeated
   request changes nothing, and nothing reopens a closed session. The red countdown shows over
   the last 30 seconds before the earliest deadline. Nothing runs on the
   server at that moment, so every reader treats a session past its deadline as closed, and the next pass, action or sweep
   writes the close down with the deadline's own time. A closed session grants no room passes, everyone's
   current room is the main room, and their assignment becomes the room they were in, which the next setup shows. Each client that is in a breakout room
   moves itself there with its mic muted (the device stays open, decision 8) and its camera off, really stopped, and shows
   the back-in-the-main-room dialog. Anyone already in the main room sees only the time running out in the top bar: no
   mute, no dialog. Within two sweep runs the server removes anyone still connected to a breakout engine room (a connection whose pass is under a minute old waits one more run: the engine's list may be older than the pass). A page that is not on screen moves itself too (founder decision 2026-12-27; metered-services rule 3, seventh exception); one the browser has suspended is in the main room when it next runs.
7. **The host leaving closes the rooms, and the server has to be told.** No server leave path
   exists today (`call-pass` has none, and leaving only disconnects). This spec adds one: the call's
   leave button tells the server, which sets the host-departure deadline to now + 30 s. A lost
   connection is caught by the sweep: a host found in no room of the call on one run, and still in
   none on the next, gets the same deadline. A host who comes back before it passes clears only the
   departure deadline; a timer or an explicit close still stands. A host move between rooms never
   counts, because the server sees the move's pass.
8. **A move is not a leave.** Today's leave path stops the mic stream and its copy, the camera, any
   share and the person's recording (`call-session.ts:123-127`). A room move is its own path: it
   disconnects from one engine room and connects to the next, keeping the mic owner's device open and
   the camera track. A screen share ends. It does not run the after-leave flow. One microphone
   opening per tab holds throughout (decisions.md 2026-11-17 [technical]). A failed connect retries
   once, then falls back to the main room. The host's assignment stays: a card says the room could not be
   joined, and after Got it the person is asked again.
9. **State reaches clients the way call state does now**, on the chat's realtime channel plus a
   read on subscribe and resync. There is no polling (`src/app/data/chat-calls.ts:6`, "No client
   polls"). Presence dots come from the server's current-room record, corrected by each sweep
   run's room listing, so they can be up to one sweep run out of date.
10. Default names are "Breakout 1…N", renamable. Deleting an occupied room while open moves its
    people to Main room at once, with no prompt, no mute and no dialog; so does the host placing someone in
    Main room. A person whose page is not on screen at that moment arrives as after a close: mic muted, camera off, with the dialog (security review 2026-12-27). Someone moved from one room to another stays where they are, with the prompt, until they press Join. Setup after a close keeps the names and puts each person where they were
    when the rooms closed (main or room), without the timer.
    Screen-share size (≤10 people, decisions.md P1780 entry) is still counted on the whole call.
11. **Recording:** none inside breakout rooms (Meet does the same). Opening rooms stops a running
    recording through its normal Stop, and Start recording is unavailable while rooms are open; the server refuses it too.
12. **P1865's controls act on the room a person is in.** P1908 lands after P1865, so it owns this:
    mute and remove target the engine room of the person's current room, and Mute all covers every
    room of the call. A remove is stored and refuses
    the next pass. A mute is stored on the person's place: a pass granted in the next 20 seconds says so,
    and the client arrives muted.
13. **Server actions** (names provisional; `/dev` may rename them and update this spec):
    `chat_call_breakout_open`, `chat_call_breakout_edit`, `chat_call_breakout_close` (with `now`),
    `chat_call_breakout_prompt` (Not now), `chat_call_breakout_choose` (the host's switch), `chat_call_leave` (decision
    7), and `call-pass` requests `{ conversationId, room }`,
    where the running call's own id names its main room (the way back: it never starts a call, and is not refused for a late sweep while rooms are open or closed under 2 minutes ago), and a missing `room` is a join that names no place: it lands in the main room and, if the person has a room, invites them to it. `chat_call_leave` carries the number of the pass it was pressed on; one overtaken by a later pass changes nothing. Refusals return named reason codes.
14. **Older clients.** A client without this release ignores the session and stays in the main
    room. The host sees them in Main room, with a hollow blue dot if placed. They see a room's thread root as a plain
    line of text, so its body is readable as it stands. A second device of the same person that joins the main room takes over: the server's
    current room becomes main and the sweep removes the older connection.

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
- **Organisation group chats have a host: whoever starts the call** (founder, 2026-12-24, *"yes
  agreed"* to option A). This widens P1865 D3, which said they have none. P1865 ships as specified;
  this spec makes the change after it lands, and the P1865 session was told on 2026-12-24.
- **Event calls get breakout rooms now.** This reverses the 2026-09-28 and 2026-11-17 rulings that
  online events run as a fishbowl with no breakouts; record it in decisions.md at `/kdd`. Linking
  them to tables is later.
- **Full setup on a phone**, not desktop-only (founder's captures show Meet allows it).
- **The host can set up alone.** No "needs two people" rule.
- **Participants are asked** (Join, Not now); closing moves everyone back without asking.
- **Each room is a thread** with its own transcript and chat, and the thread stays after the room
  closes. This departs from Meet, which deletes room chat.

- **After the first try** (founder, 2026-12-27, *"ok"* to the recommendations): no Ask for help, no banner of our own,
  everybody sees the rooms, people may choose their room unless the host turns it off, room threads use the transcript's
  row, transcription is one switch for all rooms, Clarify reads one room. Details under Solution.

## Invariants

- Opening rooms is checked on the server, by `_plan_limited` of the call's plan host. A client-only
  check is not a gate.
- Only the host (P1865 D3, widened above for `group`) may open, edit or close rooms, and only in a
  chat kind that has one.
- No breakout room outlives its parent call. Ending the parent call, its 180-minute cap (P1787) or
  a sweep end closes every room, within two sweep runs at most (decision 4).
- While rooms are open, the parent call is never ended as empty or alone because its main room is
  empty.
- One microphone opening per tab, through every room move (decisions.md 2026-11-17 [technical]).
- A pass for a breakout room goes only to people in the call; with the host's switch off, only to the host, the people
  assigned to it and the people already in it. A room pass never starts a call.
- Speech recorded in a room lands only in that room's thread, never in another room's. Chat lands in
  the thread whose composer sent it.
- A host removed from the chat stays removed as host for the rest of that call.
- A knock to be let in (P1825) reaches the host in whichever room the host is in.
- Clarify pressed in the call never reads as conversation words spoken in a room other than the one it is pressed in.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A person stays connected to two engine rooms after a move | MITIGATE | Leave before join; e2e counts connections from the engine's own participant listing, not from audio |
| Audio leaks between rooms | MITIGATE | e2e plays a known tone in room 1 and checks room 2 receives none, with a positive control in room 1 |
| A move drops the mic on Android (the P1688 failure class) | MITIGATE | e2e counts microphone openings across moves with the P1688 harness, which already wraps `getUserMedia`; on a real Android phone a person is heard before and after a move |
| A transcript line lands in the wrong room's thread around a move | MITIGATE | Segments are cut at each move and the line's recording time is looked up in the room history; a test speaks right up to a move and checks both threads |
| Rooms talking at once erase each other's words in the cleanup | MITIGATE | Microphones are compared only within one room; a test with two rooms speaking in the same seconds keeps both |
| The sweep's time budget cannot cover 16 rooms on a busy minute | MITIGATE | A call's rooms (at most 16) are listed in parallel, all or nothing; an unread call waits for the next run and nobody is marked gone; tests with 15 open rooms and with one failed listing |
| Top bar and panel footer hidden under a phone's toolbar | MITIGATE | `scripts/phone-check-android.mjs` on a real device per `visual-qa.md` (P1830), not emulation |
| Clarify gets a room's words through a line stored after its speaker moved | MITIGATE | The device states the place of each piece and the server's record must agree; anything unknown is left out. Tests: a short piece that arrives late, a gap in the record, a wrong claim |
| With people choosing, a room fills past what the host wanted | ACCEPT | The host sees it and can move people or turn the switch off |
| 14 return passes at once queue on one lock | ACCEPT | 14 passes inside the 30-second close window; measure in e2e before tuning |
| Presence dots lag by up to one sweep run | ACCEPT | Prompts and moves do not depend on them |
| Giving organisation calls a host also gives their starter P1865's mute and remove | ACCEPT | Founder chose it; the host rule stays in P1865's single function, so the two never disagree |
| iPhone calls | ACCEPT | Breakouts follow whatever the call path allows on iPhone today; no new iPhone work |
| Screen share counted on the whole call (14 people, so no share in a room of 5) | DEFER | Revisit once rooms are used; it is a database and call-pass change (decisions.md P1780 entry) |

**Non-Goals**
- Do NOT connect breakouts to event round tables (`event_round_seats`) in this spec.
- Do NOT add co-hosts.
- Do NOT offer breakout rooms in one-on-one chats.
- Do NOT relax `chat_calls_one_running` or add a second call row per breakout room.
- Do NOT add recording or live-streaming inside breakout rooms.

## UX Notes

States the screen must handle: no rooms yet (one button, Set up breakout rooms); setup with the host
alone; rooms open with the host in the main room; host inside a room; a room with nobody in it; someone
assigned but not there (hollow blue dot, prompt pending or Not now); a participant's rooms list, with choosing on and off;
the last 30 seconds; back in the main room (the Got it dialog); a person
who joins the call while rooms are open (main room, under Main room); a refresh (rejoins the current
room); the host leaving; the host's switch turned while people are in rooms; an occupied room deleted in Edit rooms; a room join that fails (back to the
main room, with a line saying so); setup again after a close (names and places kept); a Free host (the
upgrade prompt).

Per `visual-qa.md`: one primary button per view (Set up breakout rooms, Open rooms, Close rooms or
Close rooms now, Save changes), no white action buttons, no disabled primary. Set up breakout
rooms, Open rooms and Save changes are blue and full width; Cancel is plain text below (founder, 2026-12-29). Phone: the panel is a
full-height sheet and its footer stays above the browser toolbar.

## UI Contract

Copy, Meet's wording adapted; `'<room>'` is the room's current name.
Approved by the founder on 2026-12-28, with "main room" as the one name.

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
| Buttons | Shuffle · Clear · Cancel · Open rooms · Join · Edit rooms · Save changes · Close rooms · Close rooms now · Move to · Main room |
| Room delete icon (screen-reader label) | Delete '<room>' |
| Top bar, in the main room | Breakout rooms · N min / N s |
| Invite dialog | Join a breakout room · You've been invited to join '<room>'. You can return to the main room at any time. · Not now · Join |
| Joining screen | Joining '<room>', or Returning to the main room · after 8 seconds: Your connection is slow. Still trying… |
| Top bar, in a room | <room> · N min, beside the people's part |
| Rooms list, for everyone | every room with its people · Join · Return to main room |
| Host's switch | Let people choose their room |
| Close dialog | Close all breakout rooms? · Everyone will be returned to the main room in N seconds (N = 30, or the timer's remaining seconds if fewer) · Cancel · Close all rooms |
| Last 30 s, top bar | <room> · N s, in red |
| Last 30 s, the call's notice | When the rooms close, you'll move to the main room and your mic and camera will be turned off. |
| Message notice from a room | <room> · <first name>: <message> |
| Back dialog | You're back in the main room · Your breakout room has closed and you've been moved to the main room. Your microphone and camera are turned off. · Got it |
| Card, a Join refused by the switch | The host has turned off choosing a room. |
| Thread root | <room> · opened HH:MM · Open thread, in the transcript's row (the stored text has no time, so an older client shows '<room>' · breakout room) |

The top bar keeps its own colours; only the last 30 seconds are red, using our design-system tokens.

## Acceptance Criteria

- [x] A Premium host alone in a meeting opens Breakout rooms on desktop, sets 3 rooms and a timer,
      renames one, and opens the rooms. A person who joins afterwards is in the main room and shows
      under Main room.
      *Evidence: `e2e/p1908-breakout-sound-and-host` step 1, `e2e/p1908-breakout-rooms` step 2 (count, timer, rename).*
- [x] With several people present, the first setup has spread everyone but the host across the
      rooms. Shuffle re-spreads them, Clear puts everyone in Main room, and the host places people by
      drag, by typing a name, and (on a phone) by Move to, including Move to Main room for one person.
      With one person besides the host, Shuffle is unavailable.
      *Evidence: `p1908-panel`, `p1908-setup-model`, `e2e/p1908-breakout-sound-and-host` step 2, `e2e/p1908-breakout-rooms` step 2.*
- [x] The same setup, open, edit and close work on a phone, checked on a real Android device.
      *Evidence: `e2e/p1908-android` on a Galaxy S22 Ultra, 2026-12-27.*
- [x] Each assigned participant gets the dialog naming their room. Not now keeps them
      in the main room with Join in the rooms list, and a refresh does not bring the dialog back until the
      host gives them another room. Join takes them in. The engine's participant listing
      shows each person in exactly one room. A tone played in room 1 is received in room 1 and not in
      room 2.
      *Evidence: `e2e/p1908-breakout-rooms` "opening asks everyone given a room", `e2e/p1908-breakout-sound-and-host` "sound stays in its room", `e2e/p1908-breakout-words` "the engine's own listing".*
- [x] In a room the call's own top bar names the room, its people and the time left, on one line at 320 px, with and
      without a timer, with transcription on, and for a host with a guest waiting; on a narrow phone the room's name, then the people's count, make way, never the time.
      There is no second bar above it, in a room or in the main room. It turns red over the last 30 seconds.
      *Evidence: `e2e/p1908-breakout-rooms` "someone who asks to join the call" (one line at 320 px holding a room, people, a timer, transcription and a waiting guest; 1024 to 1440 px with the panel open) and "closing gives 30 seconds" (red); `e2e/p1908-breakout-sound-and-host` runs without a timer; `p1908-over-pages`.*
- [x] While rooms are open, a participant opens the rooms list from the top bar, sees every room and who is in it, and
      returns to the main room from there. Set up, Edit rooms and Close rooms are not offered to them.
      *Evidence: `e2e/p1908-breakout-rooms` "opening asks everyone given a room" (their list) and "Return to main room is not undone", "only the host is offered Breakout rooms", `scripts/test-p1908-breakouts.sh` 1.*
- [x] A participant joins a room nobody assigned them to; the switch that lets them is on when rooms open. With the host's switch off, the same press is not offered and
      the server refuses a direct request; people already in a room stay there. A Join refused because the switch was turned off at
      that moment leaves the person in the room they were in, microphone as it was. Control: switched on again, it works.
      *Evidence: `e2e/p1908-breakout-rooms` "anyone may choose a room", `e2e/integration/p1908-db-schema` "the switch lets a person choose a room", `scripts/test-p1908-breakouts.sh` 17 and 18, `p1908-move`.*
- [x] The host's panel shows a green dot for people where they are and a hollow blue dot for people assigned
      elsewhere, matching the engine's listing within one sweep run. A person who pressed Return to
      main room shows green under Main room, with no hollow dot and no new dialog.
      *Evidence: `e2e/p1908-breakout-words` step 2, `p1908-panel`, `scripts/test-p1908-breakouts.sh` 2 and 7.*
- [x] With everyone in breakout rooms and the main room empty for 15 minutes, the parent call is
      still running, and the rooms close on the timer.
      *Evidence: `scripts/test-p1908-breakouts.sh` 7 and 5, with the clock moved in the database.*
- [x] The host visits every one of 6 rooms and returns to the main room after each, inside 5 minutes,
      and no pass is refused. The 61st move in 5 minutes is.
      *Evidence: `e2e/p1908-breakout-sound-and-host` step 4 (six rooms), `scripts/test-p1908-breakouts.sh` 6 (the 61st move).*
- [x] The host edits rooms while they are open. A moved person gets a new prompt and moves. A room
      added while open gets its own thread. Deleting an occupied room moves its people to Main room,
      and its thread keeps what was said.
      *Evidence: `e2e/p1908-breakout-rooms` step "the host moves people", `e2e/p1908-breakout-sound-and-host` step 6 (delete), `scripts/test-p1908-breakouts.sh` 3.*
- [x] Close rooms shows the dialog with 30 seconds (or the timer's remaining seconds when fewer). The
      top bar counts down and turns red over the last 30 seconds. At the deadline the server refuses
      room passes, and within 10 seconds of it everyone who was in a room, unless the browser has suspended the page, is connected to the main
      room without pressing anything, mic muted and camera off, with the Got it dialog. People already
      in the main room keep their mic and camera and see no dialog. Words said in the main room right after a close post where main-room words go. Close rooms now sets the deadline
      to the press. A timer closes the rooms the same way.
      *Evidence: `e2e/p1908-breakout-rooms` "closing gives 30 seconds", `scripts/test-p1908-breakouts.sh` 5 and 12, `p1908-panel`.*
- [x] After a close, Set up breakout rooms reopens with the names kept, each person where they were
      when the rooms closed, no shuffle, and no timer.
      *Evidence: `e2e/p1908-breakout-rooms` last step, `p1908-setup-model`.*
- [x] A participant whose tab is hidden when the rooms close is brought to the main room while it is still hidden; one
      whose page the browser has suspended is there when the tab is shown again. They are not shown as removed or as the call having ended.
      *Evidence: `e2e/p1908-breakout-sound-and-host` last step: one hidden page, one frozen page.*
- [x] A move that takes over 8 seconds says "Your connection is slow. Still trying…" under its title, to a room and back; not
      before, and gone once the person is there.
      *Evidence: `p1908-over-pages` "a slow move to a room / the main room says so after 8 seconds".*
- [x] A host who presses Leave while the call's tab is hidden closes the rooms 30 seconds later, with one request. A leave nobody
      pressed (the "Are you still there?" countdown) sends nothing.
      *Evidence: `p1908-panel` "Leave tells the server only while rooms are open"; `p1908-leave-by-press`; `e2e/p1908-breakout-sound-and-host` last step (live, 2026-12-28).*
- [x] A participant presses Return to main room, refreshes, and is still in the main room. One who has a new
      prompt waiting and refreshes is still in the room they were in.
      *Evidence: `e2e/p1908-breakout-rooms` steps 3 and "Return to main room is not undone", `scripts/test-p1908-breakouts.sh` 2.*
- [x] There is no Ask for help anywhere. A message written in a room's thread is announced to the host while the host is in
      another room, in the main room, in that room with the thread off screen, or on another page with the call minimised, and to nobody in other rooms; one sent while the host was disconnected is announced when
      the host is back. A knock to join the call also reaches the host in a room.
      *Evidence: no such text or action in `src/`, `e2e/` or the functions (searched); `e2e/p1908-breakout-rooms` "a message written in a room reaches the host anywhere" (minimised too; `p1908-over-pages`), "what was written while the host had no connection", "someone who asks to join the call reaches the host inside a room".*
- [x] A room's line in the chat uses the transcript's row and opens its thread with one tap, also when it is empty, during the
      rooms and after them, for someone who was never in that room. After Back, a person returns to their room's thread the same way.
      *Evidence: `e2e/p1908-breakout-rooms` "a room with nothing written", "after the rooms, a room's line", "what is typed in a room" (Back and return); `p1908-whole-call`.*
- [x] Transcription started by someone inside a room starts for the people in the main room and in every other room who are
      unmuted with the call on screen; the others when they unmute or come back. Started in the main room it starts in every room. A stop pressed in any of them stops it everywhere. Each room's words still land in its own thread.
      *Evidence: `e2e/p1908-breakout-rooms` "transcription started in one room", "transcription stopped in the main room, started there again"; `p1908-whole-call` (muted or hidden people begin later); `e2e/p1908-breakout-words` (each room's words in its thread).*
- [x] Clarify pressed in a room draws only on words spoken in that room, and pressed in the main room only on words spoken there,
      while other rooms talk, including words said just before a move and stored after it, which may be missing but never read in the other place. Same in an event call. Control: without breakout rooms it reads what it reads today.
      *Evidence: `e2e/p1908-breakout-words` "Clarify pressed in a room" with real speech in three places; `scripts/test-p1908-breakouts.sh` 19 (a late line, an event call, the control without rooms).*
- [x] With transcript posting on, opening rooms posts one thread per room in the call's chat. Words
      spoken in a room appear in that room's thread and in no other place, including words spoken in
      the second before a move. A message typed in a room appears in that room's thread; a draft left
      at a forced return is still in that thread's composer. After the rooms close, the threads are
      still there, readable by everyone in the chat. With posting off, no spoken words are posted, as today; the threads and typed chat still work.
      *Evidence: `e2e/p1908-breakout-words` (real speech, real cleanup, draft), `e2e/p1908-breakout-rooms` step 4 (typed), `scripts/test-p1908-breakouts.sh` 12, worker tests. The switch for posting off is unchanged code.*
- [x] In an event call with a round running, a speaker in a breakout room posts to the room's thread,
      not the round's, and a speaker in the main room posts as today. The same holds before round 1.
      *Evidence: `scripts/test-p1908-breakouts.sh` 16; before round 1 in the same section.*
- [x] Mic, camera and capture keep working across a move, and the e2e microphone counter (the P1688
      harness's `getUserMedia` wrapper) shows no second opening across five moves, with a positive
      control that does open twice. A screen share ends on a move. A running recording stops when the
      rooms open.
      *Evidence: `e2e/p1908-breakout-rooms` step "five moves", `p1908-move` (camera, share), `scripts/test-p1908-breakouts.sh` 16 (recording).*
- [x] The host mutes and removes a person inside a breakout room, from the main room and from another
      room, and it takes effect on that person. Mute all mutes people in every room.
      *Evidence: `e2e/p1908-breakout-sound-and-host` step 5, call-pass tests (mute all in every room).*
- [x] The host pressing leave closes the rooms 30 seconds later. A host whose connection drops closes
      them within two sweep runs plus 30 seconds; one who reconnects before then keeps them open, and
      a timer set earlier still applies. Leave pressed while the host's tab is hidden counts as pressed. In an organisation chat, removing the starter from the chat
      mid-call closes them the same way, no other member becomes host, and giving the starter access
      back does not make them host again in that call.
      *Evidence: `e2e/p1908-breakout-sound-and-host` last step, `scripts/test-p1908-breakouts.sh` 7 and 10.*
- [x] Server refusals, each by a direct call to the actions in decision 13, with plan enforcement on:
      opening rooms in a call whose plan host is Free (including a meeting whose Premium host joined a
      call a Free member started); a person who is not the host opening, editing or closing rooms, or turning the switch; a
      person not assigned asking for a pass to a room while the switch is off; a pass to a room after the parent call ended
      (refused, and no call starts). With enforcement off, the Free case opens rooms.
      *Evidence: `scripts/test-p1908-breakouts.sh` 1, 2, 9, 11 and 18.*
- [x] Ending the parent call removes every breakout engine room within two sweep runs, with 15 rooms
      open. When one room of a call cannot be listed twice in a row, nobody is marked gone and the rooms stay open.
      *Evidence: call-pass tests (16 rooms emptied and deleted; an unreadable room leaves the call out), `scripts/test-p1908-breakouts.sh` 11. Not run with 15 live engine rooms.*
- [x] An event host opens rooms in an event call the same way, and the person who started an
      organisation chat's call opens them there. Any other member of that organisation chat is
      refused by the server.
      *Evidence: `scripts/test-p1908-breakouts.sh` 9 and 10.*
- [x] On a real Android phone, a participant joins a room, speaks and is heard, returns, and is heard
      in the main room. The top bar and the panel footer are clear of the browser toolbar.
      *Evidence: `e2e/p1908-android` with `P1908_PHONE=real` on a Galaxy S22 Ultra, 2026-12-28, on the final code: 2 of 2, sound
      measured in both directions in the room and in the main call. The test measures each control against the phone's visible area itself;
      `phone-check-android.mjs` opens an address and cannot reach a screen inside a call, so it was not used.*
- [x] A Free host who presses Breakout rooms sees that they are part of Premium. In a browser, Upgrade to Premium opens `/pricing`
      with the call still running; in the Android app the same panel is text only, with no link. `/pricing` lists Breakout rooms right after
      Group calls: not in Free, included in Premium.
      *Evidence: `e2e/p1908-free-host` (the server's own answer, 1280, 375 and 320 px); the installed Android test app on the same phone, 2026-12-28,
      running this branch's page: no link, Close the only button; `p1794-pricing-plans`, `e2e/p1794-pricing` layouts.*

The acceptance criteria above are what ships. Meet decides what is needed; look and place follow our own call
(Changed after the first try). It is not an extra test.

## Cost Budget

Registry rows: LiveKit Cloud Build / Ship plan, Supabase Free plan, Gemini `gemini-3.5-transcribe`
(`docs/technical/metered-services.md`). Account figures are kept private. The figures are a happy-path
estimate for one session: 14 people (the host and 13 spread as 3, 2, 2, 2, 2, 2 across 6 rooms),
15 minutes, the host visiting every room once.

| Measure | Per session | Note |
|---|---|---|
| LiveKit participant-minutes | 14 × 15 = 210, the same as one room | A double connection during a move would add minutes; it is tested |
| LiveKit downstream data | Each person receives at most 3 streams, the visiting host included, instead of 13 | Lower than staying in one room |
| Supabase function calls | Open: 13 room passes; host visits: 6 × 2 = 12; close: 13 main passes; total = 38 | Moves and retries add to this; no polling |
| Realtime messages | One update of the call's row per pass and per host action (38 + about 5), and 6 thread roots on open: about 49 changes, each delivered to up to 14 people, so about 690 deliveries | Rides the chat channel already subscribed |
| Database reads for room messages | One small read of the open rooms' threads per person after a lost connection or a return to the call's tab, only for the host and people in a room; none on a timer, none from a hidden tab | Plus one name read per author the chat has not loaded |
| Engine reads (sweep) | 7 room listings per call per sweep run instead of 1, which is 6 × 15 ≈ 90 extra listings per session at one run per minute; at most 16 per run with 15 rooms | Server-to-engine requests, unmetered on LiveKit's plans as read |
| Transcription | Unchanged: microphones × minutes (P1742); rooms change where lines are posted, not how many. A session with rooms always takes the paid cleanup, also once P1861's live text is on | — |

## Pre-deploy Checklist

On 2026-12-29 only the worker is on production. The other three ticks mean "settled: `/push` does it, in this order", not "done".

- [x] P1865's migration is on prod first (it is). P1908's own migrations go to production through `/push`: (seven from the first build, three of the changes: `20261227084600`, `20261227084700`,
      `20261228030700`) one of its review (`20261228040325`) and the removal of Ask for help (`20261228162516`), applied by `/push` in order before the
      `call-pass` deploy, redefine `_chat_call_host_of` from P1865's latest body with the `group` arm
      and `host_revoked_at`, and add the breakout session, rooms and thread roots, assignments, room
      history, the three deadlines, the leave action, the breakout branch of the cleanup's poster and its segments, and the sweep and pass changes.
      *Checked 2026-12-28: P1865 (`20261223162415`) is on prod. P1944's `20261227085502` is there too and is newer than nine of these;
      it defines no function that they define, so applying them after it undoes nothing.*
- [x] Through `/push`, after the migrations: `call-pass` redeployed with the target-room pass path and the sweep's room handling.
- [x] Through `/push`: `transcribe-slice` redeployed after `20261227084700`: it stores the place each live piece was recorded in, in a column that migration adds.
- [x] The transcript cleanup worker (`services/transcribe-room-batch`) redeployed: a round job reads its `segments` when it has them, so an event
      round is split per breakout room, and the last part-second of a segment is scored. Deploy it before the migration: the new worker reads today's jobs unchanged.
      *Deployed to production by hand on 2026-12-29, founder's OK: Cloud Run `transcribe-room-batch` (`us-east4`), revision `00008-84q`, image `p1908-f2224525e`; back = revision `00007-7jp`. `/push` does not do this step.*
