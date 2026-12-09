---
status: all-done
type: story
rank: 341
created_date: '2026-11-16'
tags:
  - calls
  - video
  - chat
  - live
disclosure: public
pipeline_ran: [create-spec, dev, ship, dev.2]
drafted_by: fable
exec_model: opus
exec_effort: high
related:
  - p876
  - p1437
  - p1529
  - p1390
spec_review_hash: 05c6fe5fe02c3fe501d1e018d5dd356c44266051acb6964ee3c0f4520a7e0df1
spec_review_vendors: [codex, gemini, openrouter]
completed_at: 2026-11-30
---

# P1688: Calls, step one — people talk and see each other on real phones while the room transcribes

## Problem

> Founder framing, verbatim (2026-11-16): *"I guess the next step is having our own video
> conferencing and people being able to call."* · *"It's like something mix of Google Meet and
> Telegram."* · *"once we prove that we can do audio and video calls and simple functions like call,
> enable video, disable video. Then we can, over time, integrate everything."* · *"you build
> something in a tree that works."*

**Situation:** A chat room holds the people, the messages, the canvases and (when someone turns it
on) the live transcript. It carries no voice or picture between people who are not in the same
physical room, so an online session needs a second tool opened beside the room.

**Complication:** The sales mastermind's second session is online, and its spec leaves this open:
*"How do pairs talk, and do they use the event room next to a video call?"* (P1529, Open Questions
1). No ruling parks in-app calls: P876 read the 2026-06-02 pivot as covering video, but that
decision's own list (certification, franchise, club, tooling co-invest, future equity) does not
name it, and neither decision log holds another entry on the subject.

The room already opens the microphone for its transcript. A call needs the same microphone. On
phones, two openings of one microphone is where browser audio is known to break, and a similar
conflict on Android was not fixed by sharing a stream (decisions.md 2026-09-03, recorder against
speech recognition). Whether a call and the room's capture can run together on real phones is not
known, and everything about putting a call inside the room depends on the answer.

**Question:** Can members of a chat talk and see each other through an engine we do not write,
on real phones, in both starting orders, without silencing or ending the room's capture?

## Appetite

**Blast radius:** medium. The call itself lives on a development-only page. Two things reach
production code: the room's capture changes how it opens and releases the microphone (the part that
can do damage), and a new sign-in-gated server function plus one database change ship closed.
**Reversibility:** high. The capture change is one seam; the function, the column and the
dependency can be removed. Nothing user-visible ships.
**Decision density:** low: who creates the engine account, and which phones are on hand.

## Resolved Decisions

| # | Date | Decision | Source |
|---|---|---|---|
| R1 | 2026-11-16 | In-app calls are built now. No earlier ruling is overturned (see Complication). | Founder: *"ok lets go"* |
| R2 | 2026-11-16 | Calls first; breakouts later, on the same engine. | Founder accepted the recommendation; earlier, *"Maybe just video and audio call."* |
| R3 | 2026-11-16 | Engine: LiveKit, rented (LiveKit Cloud) for now. Own server stays an option, costed in step two. | Founder: *"up to you to explain and decide"* |
| R4 | 2026-11-16 | No separate benchmark of engines: one sourced research pass, its claims re-checked by command, then a proof on real phones. | Same |
| R5 | 2026-11-16 | This spec is step one: the call core and its proof on a development-only page. The call button in the room is step two, a separate spec filed after the proof. Decided after a four-reviewer spec review showed that six parts of the room integration each depend on the proof's result. | Agent decision under R3's delegation; founder's own words, *"you build something in a tree that works"* |

## Solution

A development-only page where a signed-in person picks one of their chats and joins that chat's
call: audio first, camera on request, a tile per person, and controls for microphone, camera and
leave. The page also carries the room's capture bar, so a call and a transcript can run together.

**Parts:**

1. **A call engine, not written here.** LiveKit's open-source client connects each browser to a
   LiveKit server that relays audio and video. The server's address and keys are server-side
   settings. Exact library versions are pinned.
2. **One microphone opening per tab, behind one owner.** A small module opens the microphone once
   and hands each consumer its own copy of the track; the microphone is released when the last
   consumer lets go. The room's capture takes its audio from this owner instead of opening the
   microphone itself, so either side can start first. The call always publishes a **copy**, never
   the original, and never lets the engine stop a track on leave (its default does). Capture
   lets go through the owner on every path where it stops tracks today, including a start that is
   abandoned while the microphone is still opening; a copy that is stopped must never read as the
   device having gone away.
3. **A server function that hands out call passes.** It takes a chat id and nothing else. It
   checks the caller is signed in, then asks the database one question through one function: may
   this person post in this chat (the existing rule, blocks included), and are calls switched on
   for this chat. Any refusal or error returns no pass.
4. **The pass, exactly.** Lifetime 5 minutes (it only gates joining; the engine renews it for
   connected people). Identity is the caller's user id and the display name comes from the
   database, never from the request. The call's name is derived on the server from the environment (test or live) and the chat id, so
   a test call can never be a live chat's call.
   It permits joining that one call, publishing a microphone and a camera, and receiving others.
   It grants no administration, no recording, no screen sharing and no data messages. The pass is
   never logged.
5. **A switch per chat, in the database, off by default.** A new column on the chat; the function
   refuses a pass when it is off. In this step the founder turns it on by hand for test chats that
   hold only his own test accounts, checking the member list before each run. No signed-in or
   anonymous client can write the column; only the database owner can. There is no control for it
   in the app yet.
6. **Limits on the development page,** so a forgotten tab cannot spend the month's allowance: a
   person is taken out of the call after 30 minutes, and after 2 minutes with the page hidden.
7. **Where it runs.** The page is a `/tree` route, registered only in development builds, working
   against the test project. Nothing in this spec ships to main until the proof has passed.
8. **The call panel:** tiles (picture, or avatar and name when the camera is off), a mark on the
   current speaker, and the three controls. Muting the call must not silence the transcript, and
   pausing the transcript must not mute the call.
   *(Reversed in part 2026-12-09 by P1802: muting the call now pauses the transcript. Still in force: pausing the transcript does not mute the call.)*

**How phones reach the page.** Android over USB, the method already used for capture work
(decisions.md 2026-09-03): the phone loads the page from the development machine while its own
network carries the call. No iPhone is on hand, so none is tested in this step.

## Decision Criteria

Pre-registered. Each numbered run is 3 minutes with the screen on and the page in front.

1. **Capture survives a call.** On a real Android phone in Chrome, for each order (capture
   first, call first): 3 runs. A run passes when the level meter moves throughout, the
   transcript holds the words spoken, and leaving the call neither ends nor silences capture.
   **Pass: 3 of 3 in both orders.** Anything else is a fail for that order. Desktop Chrome is
   covered by the automated Acceptance Criteria, not by these runs. iPhone Safari is not run in
   this step (no device) and stays unmeasured.

   **Amended measurement, 2026-11-18 (founder-approved; the criterion is unchanged).** How "the
   level meter moves throughout" is measured, fixed before any run under it.

   The founder's rule: while the phone is in the call, a sample (about 1.5 s, 10 meter reads)
   fails only when capture's meter reads a real 0 while the call side still receives sound at the
   same moment, and a failed meter read counts as unread, never as 0. How it is made concrete:
   - A real 0 means at least one read in the sample succeeded and every successful read was 0.
     The meter shows 0 for any input at or below RMS 0.002 (about -54 dBFS,
     `capture-level-meter.tsx`), so a real 0 means near-silence or no input.
   - "The call side still receives sound" means the second participant's highest inbound audio
     level from the phone is above 0.001 (-60 dBFS). It is read every 200 ms on that participant's
     connected connections while the meter's 10 reads run. A reading that comes back after the
     meter's last read is discarded, and a reading still pending 5 s after it is not waited for. The floor was picked from the tab diagnosis numbers
     (quiet window 0.00003; speech 0.35 to 0.58) before any run under it. A real 0 with the
     call side at or below the floor is recorded as a quiet zero, not a fail.
   - A failed meter read (element or value missing, or slower than 2 s) is unread, never 0.

   Additions by the agent, not in the founder's wording, each stricter than the rule or a
   validity check:
   - A real 0 whose call side cannot be read fails: fewer than 3 of the second participant's
     readings in the window came back with an audio level from a connected connection.
   - A sample with no successful meter read fails if the capture bar is gone (3 checks over about
     1 s all see it absent; if all 3 checks error, the run fails as a step that threw). Otherwise
     (the bar seen, or not seen to be gone) the run is VOID: it can neither pass nor fail on a meter it could not read. A void run
     is repeated once, as before, and a repeated run is named in the report beside the verdicts. A second void in a row stops the order: it is reported as not measured, and
     it does not pass.
   - Three quiet zeros in a row (three sampled windows, about 10 to 15 s end to end, with the
     call side silent too) make the run VOID. The spoken script plainly was not reaching the
     phone, so the run was not testing capture.
   - A run fails if capture's meter never reads above 0 while in the call.
   - With no call to compare against (before the call in capture-first; the 15 s after leaving),
     a real 0 fails as before. An unread sample there is handled as above.
   - Each run's (and each repeat's) transcript is read only from the capture room opened during
     it, from the live transcript rows; the chat copy, which names no room, is left out. Late text
     from an earlier run can then never count for a later one. If an earlier room were left open
     and a run joined it, that run would read empty and fail, which errs strict.

   Why: the original check failed a sample on any 0, and counted a failed read as 0. In the tab
   diagnosis (Proof results so far, "Tab diagnosis, 2026-11-17"), capture transcribed the whole
   script in 6 of 6 cycles. The one real zero came while the call side was near-silent too
   (0.00003), and capture recovered at the next sample. So the old check could fail on a quiet
   moment in the room rather than on the call taking sound from capture. The diagnosis itself
   calls that reading suggestive, not proven. This changes the pre-registered measurement after
   seeing data, and the founder approved it knowing that. A pass under it is weaker evidence than
   a pass under the original check. The Criteria 1 ruling of 2026-11-17 stays a fail of the
   check as it was then written. Implemented in `e2e/p1688-android.spec.ts` (`oneRun`,
   `meterWithCallSide`, `CALL_SOUND_FLOOR`).
2. **On any fail: stop.** Report the failing cell and what was observed. Step two is not specified
   and nothing further is built until the founder approves a revised design. The two known
   candidates (the call pauses capture on that platform and says so; capture moves to the engine's
   side) each need a revised spec, because the second is a Non-Goal here.
3. **Transcript quality with the call on.** One speaker reads the same 100-word script twice,
   call on and call off. Score = words missing + substituted + inserted against the script.
   **Pass: call-off score at most 15 (so the baseline is a usable transcript) and call-on score
   at most 5 higher than call-off.** Worse is recorded as a finding for
   step two, with both scores. No setting is changed to chase it here: audio processing belongs to
   the one opened microphone, so changing it for the call changes it for capture too.
4. **Echo and bleed.** Two laptops on their built-in speakers and microphones, in separate rooms,
   two people alternating for 3 minutes with capture running on one. Recorded: whether either
   person hears their own voice back, and how many of the other person's words appear in the
   capturing person's transcript. **Pass for echo: neither hears themselves.** The bleed count is a
   measurement for step two's consent decision, not a pass or fail.

## Acceptance Criteria

On the development page, using test chats with the switch on.

Ticked on 2026-11-17, and on 2026-11-20 from browser proof run 5, only where an automated assertion proves every clause (the one exception,
two default values read in the code, is named in its line); each tick names its evidence, and
each open item says what is and is not proven. "Browser proof" is
`e2e/p1688-calls.spec.ts` and "function test" is `e2e/integration/p1688-call-pass.spec.ts`, both
run that day against the redeployed function; "unit" is `src/tests/p1688-*.test.ts*`.

- [x] A person joins a chat's call, allows the microphone, and sees their own tile. No camera
      prompt appears on join.
      Evidence: browser proof test 2 (own tile; no camera track was opened on join); unit "opens
      no camera on join".
- [x] A second member joins the same chat's call and both hear each other.
      Evidence: browser proof test 3 (inbound audio energy on both sides).
- [x] With three people every person has a tile and the current speaker is marked.
      Evidence: browser proof test 7 (three tiles, and a speaking mark on a remote tile, on each
      of the three pages).
- [x] Call first, then start and stop capture: the others keep hearing the person throughout.
      Evidence: browser proof test 9 (inbound energy keeps growing after capture starts and after
      it stops; sampled at those two points).
- [x] The call connects with the engine forced onto its relay path (the route a restrictive
      network needs).
      Evidence: browser proof test 6 (the selected route is a relay on both sides, and each still
      hears the other).
- [x] A signed-in member's direct attempt to switch calls on for a chat is refused by the
      database.
      Evidence: function test 3 (the update changes nothing, and the stored value is still off).
- [x] No pass is given to: a signed-out caller; a signed-in person who is not in the chat; a
      member the chat has blocked; a member of a chat whose switch is off; any caller when the
      database check errors.
      Evidence: function tests 0a, 0a2, 1, 2, 4b and 7 against the deployed function; the
      database-error case by the function's own unit test, with a stand-in database.
- [x] A decoded pass shows the caller's own user id, the display name held in the database (a
      name sent in the request is ignored), a call name derived from the environment and the chat
      id, a lifetime of at most 5 minutes, publishing limited to microphone and camera, and no
      administration, recording, screen-sharing or data permission.
      Evidence: function tests 4 and 5 (the decoded claims of a pass from the deployed function);
      the function's unit test asserts the exact set of grants.
- [x] A person is taken out of the call after 30 minutes, and after 2 minutes with the page
      hidden (tested with the limits shortened).
      Evidence: unit tests with each limit shortened. The default values (30 minutes, 2 minutes)
      are constants in `src/lib/calls/call-engine.ts`, read there and not asserted by a test.
- [x] Every existing room-capture test passes unchanged.
      Evidence: the capture suites (524 tests) pass on the rebased branch, and no test file
      outside this spec's own is changed on it.
- [x] Turning the microphone off and on is seen and heard by the others; with it off, that
      person's transcript keeps arriving.
      Evidence: seen and heard (browser proof case 4: the mute mark, inbound energy under 5% of the
      unmuted rate while muted, growth again after unmute). Transcript while muted: case S1, run 5
      on 2026-11-20 ("Proof results so far"): the 5 whole slices capture recorded and sent while A was
      muted were all stored, holding every distinct word of the script (the voice loops it; repeats and
      word order are not checked, and transcript quality is Decision Criteria 3), none refused (read from storage after the
      call ends, so this shows the muted stretch is transcribed, not how soon its text appears);
      every scored window of B's inbound energy while A was muted stayed under 5% of the unmuted
      rate (312 windows, the largest reported as 0.00% at two decimals). "Keeps arriving" means the
      muted stretch is transcribed and stored, read after the stretch, not that its text appears while still muted
      (founder decision, 2026-11-23; the timing is not measured, known limit 22).
- [x] Turning the camera on asks for the camera once; turning it off, or leaving, releases the
      camera (every video track has ended, so the browser's camera indicator goes off), and the
      others see the avatar and name.
      Evidence: asked once (unit); off and Leave end every video track (browser proof case 5, unit),
      which is the criterion's own measure of release (the indicator itself is not read); with the
      camera turned off and the person still in the call, the others see the avatar (case 5) and the name the database
      holds for that person (case 11, passed in run 5 on 2026-11-20).
- [x] Capture first, then join and leave the call: the level meter keeps moving and the transcript
      keeps arriving (desktop Chrome, automated with stand-in devices).
      Evidence: the meter moves before, during and after the call, and capture still holds a live
      microphone track after the call is left (browser proof case 8). The transcript text: case S2,
      run 5 on 2026-11-20, with a spoken script as the stand-in voice: of the slices recorded and sent
      in each phase, before the call 6 of 6 stored, in the call 5 of 5, after leaving it 5 of 5, each
      phase holding every distinct word of the script (repeats and order not checked) and none refused
      (each phase's slices are read from
      storage after that phase, the in-call ones after Leave, so this shows every phase is
      transcribed, not how soon its text appears). "Keeps arriving" read as for the
      microphone criterion above (founder decision, 2026-11-23; known limit 22).
- [x] Pausing capture during a call does not mute the person in the call.
      Evidence: case 12, run 5 on 2026-11-20: capture paused during the call, A not muted in the
      call and B keeps hearing A; the paused recorder's slice timer stays stopped and Resume starts
      exactly one new one.
- [x] Refusing the microphone shows a message and leaves a running capture untouched.
      Evidence: the refusal shows its message (unit, page test); case 13, run 5 on 2026-11-20: with
      capture running in one tab, the call in a second tab of the same person is refused the
      microphone, shows its message, and the first tab's capture is untouched. A second tab is the
      only place a refusal can happen: in capture's own tab the call copies capture's live track and
      never asks the browser (the mic-owner unit tests); the criterion does not name a tab.
- [x] Signing out ends the call and releases the camera and the microphone.
      Evidence: unit (ends the call, ends the microphone track, disconnects); case 14, run 5 on
      2026-11-20: signed out with the camera on, every camera and microphone track ends and the
      other person sees only their own tile.
- [x] Two people on different networks (Wi-Fi and mobile data) hear and see each other.
      Evidence: two-network proof run 34 on 2026-11-24 (`e2e/p1688-android.spec.ts`, "Networks"),
      a real Android phone on mobile data with Wi-Fi off and this machine on Wi-Fi, both cameras on,
      in daylight: PASS. Seeing: frames decoded and shown on both sides (241 and 238), freeze 0.00 s,
      lit pictures. Hearing, by the same measure as the second criterion above (inbound audio energy
      read in each page): the phone's page received B's tone (energy 0.0525, growing in every part),
      this machine's page the phone's voice (4.69), sound made up for lost packets 0.0% and 0.1%.
      Neither this nor any other criterion reads a loudspeaker. Errors counted: 0; one late answer to
      a dropped camera request was set aside under the founder decision of 2026-11-24 (Proof results).
- [x] Decision Criteria 1 and 3 are run and their results are written into this spec
      (Criteria 4 is carried to P1711 by name, below).
      Evidence: criteria 1 passed 3 of 3 in both orders on 2026-11-19; criteria 3 passed on the phone
      on 2026-11-23, call off 8 word errors, call on 11 (pass: off at most 15, on at most off + 5).
      Both in "Proof results so far".
- [x] Starting capture during a call and abandoning the start by signing out, which also leaves the
      call, leaves no microphone open. (Reworded by founder decision, 2026-11-23: signing out counts;
      it was "abandoning the start, then leaving the call".)
      Evidence: case 15, run 5 on 2026-11-20: a capture start during the call has its room request
      answered late, after the person signs out; no live track remains while the answer is held, and
      none opens after it arrives. On this page the bar and its Stop appear only once a start has
      finished, so the one way to abandon a start is signing out, which leaves the call at the same
      moment. No separate way to cancel a start during a call is required (founder, 2026-11-23).

### Carried to P1711 by name (founder decision, 2026-11-19)

Founder decision B (2026-11-19, decisions.md) brought the checks above back to this page as
regression tests for the shared call logic. Two items stay with P1711, named here so they are
not lost: they need a second person in a second room, or a founder choice, not more test code.

- Decision Criteria 4 (echo and bleed: two people on built-in speakers in two rooms). Not run.
- When the microphone is unplugged during a call with capture running, both say it is lost and
      neither reopens it without the person asking.
      Proven separately: the call says the microphone is lost and reopens it only on the person's
      press (unit); capture, at the moment of an unplug, tries the default input once and says it
      switched, says the microphone is lost only when that fails, and from then on returns only on
      the person's press (the P1388 suite). Open: no test has both running, and the criterion's
      "neither reopens" does not describe capture's one try at the default input. The choice is
      in "Carried to step two".

## Done-When

- [x] 1. `docs/technical/metered-services.md` has a registry row for the call engine, read from
      the vendor's pricing and quota pages and dated, including the downstream-data limit.
      Evidence: two rows dated 2026-11-17, each figure checked against the page's own text.
- [x] 2. The engine account's own usage page shows what else has been spent this month, and the
      Cost Budget verdict below is confirmed or corrected against it.
      Evidence: read on 2026-11-17; the verdict is confirmed; the reading is kept privately.
- [x] 3. A test exhausts the pass request's retries and asserts the request count (at most 3
      attempts, with backoff and jitter between them); the engine's reconnect is configured with a stated attempt count and total time,
      and a test exhausts those too.
      Evidence: unit "exhausts exactly 3 attempts on 5xx, with backoff and jitter between them";
      unit "passes the bounded reconnect policy to the engine and the policy exhausts" (5 attempts
      or 30 seconds).
- [x] 4. The engine's client libraries are pinned to exact versions.
      Evidence: `livekit-client` at exactly 2.23.0; the function makes passes without an engine
      library.
- [x] 5. The engine choice (R3) and the proof-first split (R5) are recorded in `docs/decisions.md`.
      Evidence: decisions.md 2026-11-17 [product] "In-app calls run on a rented open-source
      engine, and the proof on real phones comes before the call button".
- [x] 6. The proof ended one of two ways, and the matching record exists: it passed and the
      step-two spec is filed with "Carried to step two" and the results; or it failed and the stop
      report (Decision Criteria 2) is with the founder.
      Evidence: it passed. Decision Criteria 1 passed 3 of 3 in both orders on 2026-11-19, under the
      founder-approved amended meter check and on matching server code (Proof results so far,
      "Decision Criteria 1 passed, 2026-11-19"). This replaces the earlier failure branch: the
      2026-11-17 fail was of the check as then written, and the founder approved the amendment on
      2026-11-18. The step-two spec is filed as P1711
      (`features/p1711_in_app_calls_in_rooms_step_two.md`) with "Carried to step two" and these results.

## Invariants

- **One microphone opening per tab.** Room capture and the call take copies from the one owner.
  (The chat composer's dictation and voice notes open their own microphone today; they are not on
  the development page, and step two must settle them before a call reaches the room.)
- **Neither consumer ends or silences the other.** Leaving or muting the call never stops or
  silences the track capture records; stopping or pausing capture never drops the person from the
  call.
- **Capture's existing rules hold:** it re-checks the world after every wait; at an unplug it
  tries the default input once, and once it has said the microphone is lost it never reopens it
  on its own (decisions.md 2026-10-02 [technical], P1388); and it never runs where its bar is
  hidden (P1307 D13).
- **Who may join is decided in the database,** by the rule that decides who may post plus the
  chat's switch. No copy of either in the function or the client.
- **The function takes a chat id only** and derives everything else. It fails closed.
- **The engine's secret stays server-side.** No build-time variable carries it; the pass is never
  written to a log.
- **Nothing turns echo cancelling off.** The microphone is opened the way capture opens it
  today (a plain audio request, which leaves the browser's echo cancelling at its default).
- **No one's media reaches the engine except the founder's own test accounts** until step two's
  privacy items are done. The switch is turned on only for chats that hold nobody else.

## Alternatives Considered

Sourced on 2026-11-16. Claims marked ✔ were re-read from the primary page by command in this
session (vendor pricing and quota pages, the client source, package registries, repository
licence records, the Jitsi architecture page, Cloudflare's pricing page, Google's Meet release
notes); unmarked claims rest on the research pass alone.

| Option | Why not first |
|---|---|
| **LiveKit, rented (chosen)** | Open source under Apache-2.0 ✔; accepts an existing microphone track ✔. Free allowance 5,000 participant-minutes a month as a hard cap ✔, next tier $50 a month for 150,000 ✔. |
| LiveKit on our own cloud server from day one | Recommend rented over own server because stability: no machine of ours sits in the call path during a live event. Own server adds one VM, a UDP port range and certificate renewal as failure modes. The vendor documents no minimum machine size and recommends Redis for production, so its cost on cloud credits is unknown; step two costs it. |
| Jitsi | Open source; needs at least four server processes ✔; arrives as its own meeting screen, so the transcript and numbers cannot sit inside it without rebuilding that screen. |
| mediasoup, Janus | Building blocks; the room logic, reconnection and quality handling would be ours to write and to keep working. Janus is GPL-3.0 ✔. |
| Cloudflare RealtimeKit | Breakouts built in and a larger free allowance (10,000 minutes, then $0.002 a minute ✔), but closed and not self-hostable. The nearest rival if LiveKit fails the proof. |
| Daily, 100ms, Twilio, Agora, Amazon Chime | Closed; no path to our own server. |
| Google Meet's developer products | The Meet developer overview lists an add-ons kit (your app inside Meet) and an API that creates meetings; neither puts a call inside another app. The Meet Media API is being turned off on 2027-01-15 ✔. Other Google products were not surveyed. |
| Direct browser-to-browser (P876) | No server, but stops working well beyond three or four people, so it cannot carry groups or tables. |

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A call and capture cannot share a microphone on a real phone | MITIGATE | This is what the spec measures, with a stop rule |
| Changing how capture opens the microphone breaks capture in production | MITIGATE | With no call present the owner must behave exactly as capture does today (same plain audio request, tracks stopped when capture releases). Every existing capture test passes unchanged; Codex ran 53 of them green before the change as a baseline |
| The function is reachable on the live project once shipped | MITIGATE | Closed unless a chat's switch is on, and no chat has it on; negative tests in the criteria |
| The free allowance is one hard cap across every free project on an engine account, so all test calls spend the test account's 5,000 minutes (live calls use a separate account, founder decision 2026-11-20, with its own cap) | ACCEPT | Step one is the founder's testing only; the budget below counts it. Step two decides the paid tier before calls open to anyone |
| iPhone silences the microphone when the page is hidden | ACCEPT | Known and unfixable for a web page (decisions.md 2026-10-02 [technical], "Browser audio capture fails by writing silence"). Runs keep the page in front; step two designs the notice |
| No iPhone is on hand (founder, 2026-11-16), so iPhone behaviour stays unmeasured | DEFER | Unblocked by anyone running the iPhone cells of Decision Criteria 1. Until then step two offers no call on an iPhone |
| A service worker left on the phone's development address blocks the engine's connection | MITIGATE | Confirm none is registered there before the phone runs |
| The engine's client changes often and has open iPhone audio issues | MITIGATE | Exact version pins |
| Known limits of the browser proof's test code (review rounds, 2026-11-19 to 2026-11-20) | ACCEPT | (1) A step limit (`within`) stops waiting but does not cancel the call it waited on: a test user or organisation created after its 30 s limit is not registered for cleanup, and has to be removed by hand from TEST. (2) Case 15's held room request has a 10 s limit of its own; a server that commits the room after the browser gave up is ended by the next case's room clean-up, not by case 15's. (3) A stored transcript line is matched to a row with the same text that no earlier slice took; rows carry no slice number, so a slice outside every scored phase that stored the same line could stand in for a missing row. (4) A phase's slices are known from the page's own record of when the recorder's 13 s timer fired (the test wraps `setInterval` and watches only a 13 s interval); each tick is taken as slice n's cut. A tick the recorder skips (an empty buffer or an encoding error, which sends no slice) would shift every later slice's window by one tick, so a phase could score audio up to 13 s outside it; this is not detected. Neither happens in a capture that is already running (the buffer fills within the first 13 s). (5) Silence while muted is proven by energy growth at B's receiver, followed by fresh energy after A unmutes; a receiver that died and recovered within the muted phase is not detected. (6) A slice's window is taken from its tick, less 14 s and a 250 ms margin; the recorder's samples arrive from the audio worklet without timestamps, so a main-thread stall longer than the margin across a phase boundary could put up to that much older audio in a slice credited to the phase. Every phase starts at least 2 s after the state it measures (S1 waits out the muted audio already buffered at B), and the stand-in voice is the same script throughout, so the transcript check is not changed by it. (7) Case 15 counts its room requests and seat releases once its held request has settled; a duplicate sent after that count is still refused (the route stays until the page closes, so it can never create a room) but is not counted. The app sends one room request per start, at the click. (8) Each case's time limit covers its steps at slow but ordinary times, not every step at its own larger limit at once (for case 12 that sum is about 660 s); a run that slow ends at the case limit, and Playwright's error names the step it was in. (9) A slice refused with 410 for an ended room is excused for any room whose End request the app has sent, by whichever path sends it (End, an abandoned start, a move); a path that wrongly ended a room is caught by the transcript and meter checks after it, not by the 410 check. (10) A refused slice whose answer is cut off by its page closing passes on its room's End request alone, without its reason read. (11) A bar that offers neither End nor Stop within teardown's 100 s keeps recording until its page closes, up to about 80 s more than the cost ceiling counts, or about 145 s more when a second page of the case also shows the bar and is still waiting out its own End (the pages close together; no case starts a capture on two pages, so this needs a second page to show the bar of another page's capture). (12) A slice refused with an ended reason while End is still saving makes the app hard-stop the capture (`hardStopRef`, `room-capture-context.tsx`: the phase is not `ending` until the save finishes), which hides the bar before the archive's last chunk is saved, so the test can move on, or close the page, while that chunk is still uploading. No assertion reads the archive; the run's traffic line counts hard stops (`hardStops`), so a run with none shows it did not happen; a count above 0 does not say whether a stop came during a save. **Unverified** whether the hard stop cuts the last chunk's upload in the app itself: for the founder. (13) The meter check cannot tell a meter frozen at one level above 0 from a meter following the steady test tone, which also holds one level: it needs the meter to keep redrawing, show a level above 0 and be fed loud audio, and a frozen meter does all three. The app's meter cannot freeze that way (`capture-level-meter.tsx`: every redraw fades the peak by x0.6 and the 250 ms timer redraws even with no audio arriving, so a meter cut off from the audio falls to 0 within about a second), so this needs a change to that loop; a meter that stops getting the audio is still caught. (14) The test voices (the tone, and the spoken script written by macOS `say`) are temporary folders removed when the run ends, and by an exit handler if a worker dies first; a worker killed outright (a second Ctrl+C, or a kill while `say` is still writing) leaves its folder, a few MB, in the system's temporary directory. (15) Case 12 compares, on the page's own clock, the moment the bar shows the pause (stamped by an observer set before the click) with the moment the paused recorder's slice timer is cleared and its capture tap disconnected (stamped by the probe, which pins the recorder's own `tap.disconnect()` and `clearInterval` calls in `stop()`: a stop that only closed the audio context would read as not disconnected), and requires both after the Pause click itself (stamped by a capture-phase listener on the document, which runs before the app's handler, and which also records that the timer and the tap were still running at the click, so a stop in the same millisecond before it fails too), so a pause that stops capture up to 0.5 s after it shows passes; anything earlier than the click or later than that fails (the app stops it in the effect that follows the render showing the pause, `room-capture-pause.ts`). Cases 8, 9, 12 (the resumed timer) and 13 require the slice timer to tick again within 20 s and be still set in that same read, at their last check before End; S1 and S2 require it still set before End (their phases prove the ticks); every End requires the timer still set at the End click and cleared after it, recorded the same way, both on the page clock. (16) The archive ceiling wraps the page's `fetch`: an archive call made another way (`XMLHttpRequest`, a worker, `sendBeacon`) would pass uncounted. Every archive call in the app today is a page `fetch` (`api.ts` signing call and upload, supabase-js chunk-number calls), and S1 and S2 fail if a count does not grow. Case 15's own page route (it holds the room request) still has Playwright answer CORS preflights on that one page. (17) Cases 1 to 10 run without the per-step limits of cases 11 on (`limits`, `actionTimeout`): a hung action there waits for the case limit (420 s) and fails with Playwright's own message naming the action, not within 15 to 60 s; End and Pause clicks carry their own 15 s limit. (18) Silence while muted is judged by rate: B's inbound audio energy per millisecond, by the browser's stats clock, must stay under 5% of the rate while A spoke. Case 4 takes one window each side (3 s asked, 2.7 to 4.5 s accepted), so a leak as loud as the unmuted average is caught when it lasts at least 5% of that window: 135 to 225 ms. Case 4 judges only the 3 s between its two stats reads: a leak before the first read (the drain, any delay before the read is asked, and up to 500 ms after, beyond which the case fails) is not judged by Case 4; S1 is the strict proof. Its rate is taken over the time from when the start was asked, never longer, so a start gathered early cannot dilute a leak. Both muted checks read the end state (A muted, both in the call) once, in one snapshot per page with no waiting for an element, right after the last stats read; in S1 that is after the runner sees the sampler sealed, a few hundred ms later. A state that dropped and recovered inside that gap is not seen, though a connection dropped during S1's span already fails it through the missing inbound stats. S1 measures 8 s unmuted, then samples every 500 ms in B's page from the moment B shows A muted (not from A's click: the time B takes to show it is not judged either), and judges 4 s windows from and to every sample (each at most 5.5 s) over the span from the first sample at least 2 s after that moment (at most 1.5 s later) to the first sample at or after 83.5 s after it, so the span is at least 80 s; its transcript phase is that same span. So in S1 a leak at the unmuted average is caught once it lasts 200 to 275 ms (at least 5% of its window), wherever it falls in the span; measured 2026-11-20 with S1's own sampler code in a Chromium call with a steady tone, silence read 0% and passed in each of three runs, and unmutes of 150 ms and 300 ms read 6.0 to 9.6% and 8.7 to 11.4% and failed in each. A stats read that fails inside the judged span, or a report without an energy counter there, fails S1; one in the drain does not, and the sampler stops by itself at the end, so nothing read after it can fail the case. S1's voice is the spoken script, so a leak that falls in a pause or in quieter speech must last longer to be caught (about 330 to 460 ms at 60% of the average), and one inside the loop's closing second of silence carries no sound at all. S1's transcript is of A's own capture, so it proves that capture went on while muted; it cannot see a leak to B. Audio still buffered at B in the first 2 s after B shows the mute, and up to 1.5 s more before the first judged sample, is not judged. Samples are timed by the browser's stats clock and failed reads by the page clock, which read alike (measured within 1 ms); a system clock correction during the run could shift one against the other, and is not handled. (19) Case 11 failed once in four runs on 2026-11-20 (A's camera button never said it was on) with nothing recorded, and passed in the full run that day. `turnCameraOn` now names the failed step with its own limit and one page snapshot (button text and busy state, every alert, the video tracks handed and live since the count before the click, the call status), so a recurrence names its path; it is not otherwise explained. The page has one alert for opening the camera failed, it gave no video, and publishing it failed, so the snapshot cannot tell a refused camera request from a stream with no video. (20) The snapshot is read after the failure: a track handed after the limit counts as handed during the step, the call status is the current one (a call that left and rejoined reads as uninterrupted), a page reload inside the step would make the counts meaningless, and an empty error message leaves Playwright's own text out. (21) Signing a page out (cases 14, 15) drops that user's cached test session, because supabase-js ends the session on the server even with local scope; the next case signs in again. When the server refuses the sign-out with 401, 403 or 404, supabase-js clears the local session and returns no error, so the proof checks the app's signed-out behaviour, not that the server ended the session. The helper's error branch (the auth client returned an error) was proven by a forced failure during review, not by a committed test. (22) S1 and S2 read each phase's transcript from storage after the phase (S1 and S2's call phase after Leave), and the slice answers' arrival times are not recorded, so the proof shows audio from a muted or in-call stretch is transcribed and stored, not that its text appears while that stretch is still going on; a fault that held every answer until the call ended would pass. Closing it needs an assertion that the text of at least one slice captured in the phase becomes visible on the page before the phase ends (an answer's arrival time alone would not show the page displays it), plus one more run of S1 and S2. |

**Non-Goals**

- Do NOT add a call button, banner or any call surface to the chat room, the event screens or
  `/live`. Step two.
- Do NOT make the development page reachable on the live site, and do NOT change the live site's
  security headers. Step two.
- Do NOT build breakouts or moving people between calls, and do NOT use the engine's "move
  participant" call or any other rented-service-only feature.
- Do NOT record calls on the engine's side, and do NOT route other people's call audio into
  capture in software. (Sound from a loudspeaker reaching the microphone is a different thing;
  Decision Criteria 4 measures it.)
- Do NOT add device switching, screen sharing, background blur, a noise filter add-on, ringing or
  notifications.
- Do NOT route the composer's dictation or voice notes through the microphone owner. Step two.
- Do NOT change room capture beyond replacing how it opens and releases the microphone.

## Cost Budget

Service: LiveKit Cloud, Build plan. Read 2026-11-16 from the vendor's pricing and quota pages
(re-read on 2026-11-17 for the registry row, same figures):
5,000 WebRTC participant-minutes a month, 100 concurrent connections, 50 GB downstream data, hard
cap (new requests fail, no overage), shared across all free projects on one account.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests (Supabase) | `1 pass request per join x (1 function call + 1 database call) = 2`; a failed request retries at most 2 more times: worst case `3 x 2 = 6` | `0`: the engine renews passes for connected people, the function is not called again | Unit tests: `0`, the function's database and the engine are stand-ins. Function test against the test project (`e2e/integration/p1688-call-pass.spec.ts`): `10 pass requests x (1 function call + 1 database call) = 20`, plus `3` users created and deleted, `1` organisation, `2` memberships, `3` sign-ins and about `9` cleanup requests. Browser proof (`e2e/p1688-calls.spec.ts`, opt-in, runs only with `P1688_LIVE=1`), measured: `20 joins x 1 pass request x 2 = 40`, plus `3` users created and deleted, `1` organisation, `3` memberships, `2` transcripts started |
| Egress (bytes) | `about 1 KB per pass response` | `0` from Supabase | Function test `10 x 1 KB = 10 KB`; browser proof `20 x 1 KB = 20 KB` |
| Log lines | `1 per pass request`, `+1` on a refusal or an error | `0` | Function test `10 + 7 refusals = 17`; browser proof `20` |
| Service unit | `1 participant-minute per person per minute`, visible or hidden | `60 per person` | Default automated runs (unit tests, the function test): `0`. The opt-in browser proof, measured over two runs, per run: `20 joins`, `1.2 to 1.3 participant-minutes` counted from "in call" to Leave; with about 4 s of joining per person, `1.3 + 20 x 4 s = about 2.6`. Re-measured on 2026-11-17 with the mute case also measuring silence: `2.15` counted, so `2.15 + 20 x 4 s = about 3.5` per run. Phone proof, once: criteria 1 `1 platform (Android) x 2 orders x 3 runs x 3 min x 2 people = 36`; criteria 3 `2 runs x 2 min x 1 person = 4`; criteria 4 `3 min x 2 = 6`; relay and two-network checks `2 x 3 min x 2 = 12`; total `58 participant-minutes` (raised to `61`, or `112` if every two-network run reaches its limit, by the phone session of 2026-11-23 below) |

Measured, 2026-11-20 (full run 5, 17 cases, all passed, on TEST): `33` pass requests, `32` joins
that reached the call (case 13's attempt is refused at the microphone), `9.88` participant-minutes
connected as the test runner timed it (`592.5 s`, from "in call" to leaving, sign-out and teardown
included), plus an estimated `32 x 4 s = about 2.1` of joining: `about 12` per run, under the
`about 16` estimated. `7` capture starts; `3` users created and deleted, `1` organisation, `3` memberships.
Sign-ins: `5` token calls from the test runner (the traffic line's `tokenRequests`, `0`, counts
only token requests made from the pages, such as session refreshes), the `3` users' first sign-ins and `2` more for A, whose cached session is
dropped after each sign-out (cases 14 and 15) so the next case signs in again; each sign-in can take
up to `6` calls under the helper's rate-limit ladder, none retried in this run. Sign-outs: `2`
requests to the auth server. Capture's archive, counted as each request is sent (responses not read):
`18` chunk-number requests, `18` signing requests, `16` upload attempts, `0` refused by the run's
ceiling, under the `22 to 28` chunks estimated; clean-up jobs `6` completed and `1` still processing
at the run's end. Hard stops: `3`, counted for the whole suite, so which cases had them is unknown
(in separate runs, cases 1 to 10 alone had `0`, cases 14 and 15 alone `0`, and run 4, without S1 and
S2, `2`). Their reasons are not logged. The counts are totals with responses unread, so they do not say which
chunks the two extra signing requests belonged to, whether those were signed, or why no upload
followed; whether a hard stop cut a save is the open question of known limit 12, still unverified. The table's browser-proof figures (`20` pass requests, `20 KB`, `20` log
lines) are cases 1 to 10; the new cases' estimate below adds `12`, so `32` estimated against `33`
measured (the extra request is not identified); from the measured count, a full run is estimated at
about `33 KB` out and a base of `33` log lines, plus one for each refused or failed pass request (the
traffic line does not break the passes down by answer).
The estimate below is kept as written.

Browser proof with founder decision B's cases (added 2026-11-19, the estimate before its first run;
the measured counts above it supersede it). Cases 11 to 15 and S1, S2 add `13` join attempts (one of
them, case 13's, refused at the microphone) and `5` capture starts, so a run is `33` join attempts and `7`
capture starts. Participant-minutes, new cases: `11, 14, 15: about 0.5 min x 2 people = 1` each;
`12: about 1 x 2 = 2`; `S1: about 1.8 x 2 = 3.6` (8 s unmuted, then an 84 s muted phase; both leave before its slices'
answers are awaited); `S2: about 1.6 x 2 = 3.2` (an 80 s call phase; both leave before it is scored).
Plus `13 x 4 s` of joining, about `0.9`. Total `about 3.5 + 1 + 1 + 1 + 2 + 3.6 + 3.2 + 0.9 = about 16`
participant-minutes per run, all of it on TEST. Audio through capture's existing key: cases 8, 9,
12 and 13 about `2.7` minutes, S1 about `2.5`, S2 about `6` (three 80 s phases, each followed by
the wait for its slices to be answered while capture runs on, usually seconds and up to 110 s when
answers queue; the middle wait overlaps the last phase's 80 s): `about 11 minutes of audio`, `about 51` slices at 13 s each in a typical
run, each one function call. Bound: the four phase waits (one in S1, three in S2) at their 110 s limit add at most
`4 x 110 s = 440 s` of capture, `about 34` more slices and `about 7.3` more audio minutes, about
`$0.04` more a run (at the `$0.06` a run the 11 minutes cost). Test-server requests per
run, for the whole file (cases 8 and 9 included, as in the audio above): about `51` slice calls in a
typical run (about `85` in the slow-runs table's upper estimate, and more up to its ceiling) and
`6` warm-up calls (cases 8, 9, 12, 13, S1 and S2; case 15's start stops before its recorder); `7`
room-entry calls (every capture start). The new cases add `12` pass requests (about `12 KB` out
and `12` log lines; case 13's refusal happens before its pass is asked for). Capture's
archive, one chunk per 30 s of each recorded stretch (a stretch's last chunk is short, so the count is
the sum of `ceil(stretch seconds / 30)` over about `7` stretches, case 12's pause making two: `about 22
to 28` chunks for 660 s, since 7 short last chunks add at most 6 to 660 / 30), each a chunk-number call and a signed-upload call (`about 44 to 56` requests; the signing edge function
forwards each signing call to the cloud signer, `supabase/functions/gcs-signed-url/handler.ts`, so `22 to 28`
cloud signer requests a run, each writing a Cloud Run request log entry and one success line from the
handler (an error line instead when signing fails; a forward the signer refuses as unauthorised, `index.js:55`,
writes the request entry only), `cloud-functions/gcs-signed-url/index.js`, and a platform record each time a new
instance starts: `2,200 to 2,800` requests and `4,400 to 5,600` log entries per 100 runs plus one per start, at most `300` requests a run under the
ceiling below, inside Cloud Run's 2 million free requests a month and `$0.40` per million beyond, about
`$0.001` per 100 runs; and compute while each request runs. The deployed signer, read 2026-11-20: a second-generation function on Cloud Run
with `0.1666` vCPU and 256 MB, one request per instance, a 30 s request limit, startup CPU boost on, and no
always-allocated CPU setting, so Cloud Run's default request-based billing applies. Its 500 most recent
requests (2026-11-13 to 19, all answered 200) took `0.19 s` at the median, `0.40 s` at the 95th percentile and
`2.4 s` at most. Billed time includes each instance's startup and shutdown, and startup CPU boost bills 2 vCPU
through startup and the 10 s after it, so the measure is Cloud Run's own billed instance time
(`container/billable_instance_time`, 2026-10-21 to 11-20): `462 s` for `1,141` requests, `0.41 s` a request,
and at most `2.6 s` a request on any day (a day of one request, a cold start). At `2.6 s` for every request,
all of it at the boosted 2 vCPU, 100 typical runs are `2,800 x 2.6 s x 2 = about 14,600` vCPU-seconds and
`2,800 x 2.6 s x 0.25 GB = about 1,800` GiB-seconds, inside Cloud Run's free `180,000` vCPU-seconds and
`360,000` GiB-seconds a month, other use aside; about `$0.35` with no free tier left (`$0.000024` per
vCPU-second plus `$0.0000025` per GiB-second, at public list prices, with chargeable instance time rounded up to the nearest 100 ms; free tier and prices read from
the Cloud Run pricing page 2026-11-20). A runaway run is bounded by the ceiling's 300 requests, not by this
measure. A scenario, not a measurement: each of the `30,000` requests of 100 such runs starts its own instance,
takes `S` seconds to start and `D` to shut down, and runs to its 30 s limit; boost bills 2 vCPU through startup
and the 10 s after it, then `0.1666` vCPU: `30,000 x (2 x (S + 10) + 20 x 0.1666 + D x 0.1666) = about 700,000
+ 60,000 S + 5,000 D` vCPU-seconds and `30,000 x (S + 30 + D) x 0.25` GiB-seconds. With no free tier that is about
`$16.80`, plus `$1.44` a second of startup and `$0.12` a second of shutdown, for CPU, and `$0.56` plus about
`$0.02` a second of either for memory: about `$26` at `S = 5 s` and `D = 10 s`. One request per
instance and a page sending one slice at a time keep a warm instance in use between calls, which is why the
measured billed time stays near the request time; the live run's own billed time settles it for this proof), plus as many chunk uploads to the test storage bucket (16 kHz 16-bit WAV, 32 KB
a second: `660 s x 32 KB = about 21 MB` a run, `about 2.1 GB` per 100 runs, kept under the bucket's
existing rules; this proof adds none) and one recording row for each capture's final chunk;
`7` seat releases (`6` on End in cases 8, 9, 12, 13, S1 and S2, and case 15's, sent signed out, refused, `1` error log line); `4` transcript
reads (one per phase); `20` "end open rooms" updates (one after each case, and before S1, S2 and
after case 15); and the room-list reads that find a capture's new room, in `2` starts (S1 and S2): one
before the click and a bounded poll once the bar shows, which stops at the first new room (usually its
first read) and gives up after 30 s, so about `4` reads a run (up to about `30` a start if the room is
slow to appear, as the poll backs off to one read a second). Set-up and clean-up add their own server
calls: the users, organisation and chat created and deleted, the switch set, one read of the run's
clean jobs and one read-back of the chat at the end. Rule 2: that poll waits for a row the
room request has already written; the slices themselves are
read from the page's own requests, not polled. These are estimates; the run's own traffic line
counts passes, tokens, joins and minutes, and a refused request or a retry adds its own line.
Downstream data: `16 x 15 MB = about 0.24 GB` a run, so `100 runs x 0.24 GB = about 24 GB` of
the 50 GB at the 10x check below.

Transcription cost of the browser proof: `51 slices x 14 s = about 11.9 minutes` of audio sent (the
1 s overlap is sent twice), at the registry's `gemini-3.5-transcribe` estimate of `$0.003` a minute
of audio plus `$0.002` a minute of text: `about $0.06` a run, `about $6` per 100 runs (the key's cap
is covered in check 1 below). The slice uploads
themselves are about `51 x 14 s x 32 KB x 4/3 (base64) = about 30 MB` a run into the function.

The clean pass is a second, larger cost. TEST has it switched on (`transcribe_channel_posting.enabled`
read as true on 2026-11-19), and on TEST `31` of the `36` rooms that ended in the last 7 days got a room
job, every one completed. A capture room in a chat that ends with audio queues a job (`place = 'session'`,
`_transcribe_room_end_job`, migration `20261103090200`) that waits 2 minutes after the room ends and then
the batch service runs through `gemini-4-argon` (`CLEAN_MODEL`) over that room's archive. Estimate: about `11
minutes` of archive a run at the registry's 25 audio tokens a second is about `16,500` input tokens,
`$0.03` at `$2.00` per 1M through 2026-11-30, then `$0.07` at `$4.00`, plus output of about `2,000`
tokens, `$0.02` to `$0.04`: about `$0.05` to `$0.11` a run, `$5` to `$11` per 100 runs, for a typical
run with every room's job running to the end (slower runs: the slow-runs table below). A job waits 2 minutes after its room ends, or less once the room's
last archive chunk is reported saved (`report_audio_flushed`, `about 6` a run), so most jobs can run
during the run. The run deletes its rooms at the end, which deletes their jobs with them: a job not yet
claimed then never runs, and one the batch service is already working on spends its tokens and then
fails to post (`clean post: room is gone`), which leaves a failed run in the batch service's logs.
**Unverified:** the one room that
ended on 2026-11-17 (a P1688 run) got no job, so how many this proof's rooms queue is not settled. The
run records it: its traffic line carries `cleanJobs`, a snapshot of the run's jobs by state taken just
before the rooms are deleted. It shows how many jobs the run queued and how many had already run, not
what was spent: a job claimed after the snapshot still runs, so S2's counts as eligible to run, and the
batch service's own logs or the key's billing attribute the spend. This estimate is replaced with what
was found.

Storage, at the registry's provisional rates (Google Cloud Storage row, marked there as unverified):
`100 runs x 28 = 2,800` writes (the typical run's upper count), about `$0.14`, and `2.1 GB` stored, about `$0.04` a month for as long as
it is kept. Each clean job that runs also lists its room's chunks and reads each one twice, a 12-byte
read of its header to learn its format and then the chunk (`services/transcribe-room-batch/audio.py`
`peek_headers`, `download_one`), after listing two name prefixes per room (`room_listing_prefixes`): a
list is a Class A operation and each read a Class B one, about `6 x 2 + 28 + 28 = 68` operations a run
and up to about `204` if every job is retried its three times, well under a cent. One attempt per job moves
about `21 MB` a run from the bucket to the batch service, and every job retried its three times about
`63 MB` (as in the slow-runs table); that transfer is free within one region and otherwise about `$0.0025`
a run for one attempt, or `$0.0076` for three, at the registry's egress rate. **Unverified:** the archive bucket and its retention sit behind the signing function's
cloud endpoint and were not read for this estimate; accumulated runs add a month's storage per 2.1 GB
kept.

Slow runs. Everything above is for a run whose answers come back in seconds. The same estimate rates,
carried to two slower runs (projections, not bounds): live transcription `$0.005` a minute of slice audio (14/13 of the capture
time); clean pass at the later `$4.00` per 1M rate, `1,500` input tokens and about `$0.0036` of output
a minute of archive, about `$0.0096` a minute; archive `32 KB` a second, read again by each retry.

| Run | Capture | Slices | Live | Clean, one attempt / three | Archive written / read over three attempts | Gemini per 100 runs, one attempt / three |
|-----|---------|--------|------|----------------------------|--------------------------------------------|------------------------------------------|
| Typical | 11 min | 51 | $0.06 | $0.11 / $0.33 | 21 MB / 63 MB | $17 / $39 |
| Upper estimate: the four phase waits at their 110 s limits, summed (S2's overlap, so a real slow run captures less) | 18.3 min | about 85 | $0.10 | $0.18 / $0.53 | 35 MB / 105 MB | $28 / $63 |
| Ceiling: each capture running for its whole case time limit plus 100 s of teardown (cases 8, 9, 12 and 13 at 520 s, S1 850 s, S2 1,150 s: 4,080 s). Recording stops at the End or Stop click; 100 s is the longest teardown waits before its click (a 5 s check, then a click started by 93 s and given 2 s), and the 95 s after it only save what was recorded | 68 min | about 314 | $0.37 | $0.65 / $1.96 | 131 MB / 392 MB | $102 / $233 |

The ceiling's archive is `13 GB` per 100 runs, about `$0.26` a month while kept. Storage operations
stay under a dollar per 100 runs in every row.

Archive upload retries (none in a clean run). Three layers repeat requests, each counted on its own:
- **The queue** (`room-capture-uploads.ts`) tries a chunk again after a failure, sorted three ways
  (`afterFailure`). A signer 403 or 410 is a hard stop: no retry, the capture stops. A refusal that will not
  change is tried 3 times in all (that count goes up only on such refusals; the waits below grow with every
  failure). For an upload (`isPermanentUploadError`) that is a 4xx other than 401, 408 and 429, or a signature
  mismatch, read from the status in its error text. The chunk-number call keeps only the server's message, not the
  status (`reserveRoomChunkNumber`), so `isPermanentReserveError` sorts by the words: a browser fetch failure
  (`TypeError`) or the 15 s deadline (`RequestTimeoutError`) is retried whatever it says, and so is a message
  naming a timeout, a fetch or network failure, "load failed", a JWT, an expiry, "not authenticated", or holding a
  number from 500 to 599 or 401 anywhere in it; any other message is a refusal (a 503 whose message is only "Service unavailable" is
  tried 3 times; a 429 whose message says "timeout" is retried for 10 minutes). Everything else is retried, after 2, 4, 8 and 16 s, then
  every 30 s, each wait jittered 0.8x to 1.2x, for up to 10 minutes and only while the tab is visible:
  about 24 queue tries of one chunk, up to about 29 when every wait runs short and the failure itself
  takes no time (a failing chunk-number call); a retried try whose PUTs fail also spends at least 3 s in
  their own retries (a signature mismatch is not repeated, and is tried 3 times in all), so at most about 26 such tries fit in the 10 minutes. The tries go on after End (the queue
  is not stopped by it) and stop only when the page closes. Recording stops within 100 s of teardown
  starting (the cost table's ceiling), but the page stays open until teardown's own steps end, each one
  limited and together under 300 s (`afterEach`: End's wait restarts at the click, then leaving the call and
  closing): at most 720 s for cases 8, 9, 12
  and 13, 1,050 s for S1 and 1,350 s for S2. With the first chunk queued about 30 s into the capture, every
  case can reach one chunk's full 10 minutes.
- **The chunk number**: one call a queue try until the chunk has its number, then never again for it
  (`reserveRoomChunkNumber`, no retry of its own; a call with no answer within its 15 s deadline counts as
  failed but is not cancelled).
- **Signing and the upload** (`api.ts` `withRetry`), once a queue try has the number: the signing call
  is made once when it is answered with an error (other than one whose text contains 429), and up to 3
  times when it times out, fails to connect, gets a 429 or gets an answer it cannot read; the PUT is sent
  up to 3 times (1 s and 2 s apart, each plus up to 0.5 s, or longer when a 429 asks for it with
  `Retry-After`), except on a 403 signature mismatch, which is not repeated (any other 4xx, a 400
  included, is). A queue try therefore makes at most 3 signing calls and
  3 PUTs, and sends at most about `2.9 MB` (a 30 s chunk is about `960 KB`).

Worked cases, per chunk: one failed PUT then success adds `1` PUT and `960 KB`, no signing call; a
refused PUT (a GCS 400) on every try is 3 queue tries x 3 PUTs = `9` PUTs, `3` signing calls and about
`8.6 MB`; the theoretical worst, a 5xx on every PUT for 10 minutes, is at most about `26` signing
calls (one a queue try) and 26 x 3 = `78` PUTs, about `75 MB`. The 10 minutes are counted per chunk:
when one chunk is given up the next starts its own (its clock starts at its own first failure). With at
most 1,020 s of uploads in S1 and 1,320 s in S2, and each try at least 3 s plus the shortest waits, that
is 26 then 18 tries in S1 (`44` signing calls, `132` PUTs, about `126 MB`) and 26, 26 then 7 in S2 (`59`
signing calls, `177` PUTs, about `169 MB`) if every PUT fails. The signing-heavy shape: a signer answering 429 at once on every call
makes 3 signing calls a queue try (`withRetry` takes no `Retry-After` from the signer, so its 1 s and 2 s
waits hold) and no PUT: about 26 x 3 = `78` signing calls in the 10 minutes, a few KB, and the most log
lines of any shape (below). Over a whole case the same tries give at most `132` signing calls in S1 and
`177` in S2, and no PUT. While a chunk waits the recording goes on, one chunk every 30 s; the queue holds 10
(`UPLOAD_QUEUE_LIMIT`, `room-capture-context.tsx`), and once it is full (5 minutes in) each new chunk sheds the
oldest waiting one (`queueUpload`), which is never sent (no request) and logs one error line. Shedding ends with
the recording: S2 records for at most about 1,150 s, 38 full chunks and the shorter last one End flushes
(`slice-recorder.ts`), of which 10 stay queued and one is given up while it records (the second gives up
after End), so at most about `28` are shed, the first on the 11th chunk, about 330 s in; S1 (at most about
850 s, 28 chunks and the last) at most about `18`. One failed PUT per chunk across a
typical run adds one PUT per chunk, about `22 to 28` PUTs, and sends the run's archive once more, about
`21 MB` (most chunks are a full `960 KB`, each stretch's last one shorter).

Logs, and when the test fails: every failed upload try (a queue try past the chunk number) logs
`[ML Upload] Room chunk N upload failed` (`uploadRoomAudioChunk`), a try whose inner PUT or signing retries ran out also logs `... failed after 3
attempts`, and a chunk given up on logs `archive chunk dropped after retries`. The GCS 400 case above
is `3 x 2 + 1 = 7` error lines from the app, and Chromium adds its own `Failed to load resource` line for
each of the 9 refused PUTs: `16` console errors. The signer-429 shape logs 5 a queue try (3 of Chromium's,
the exhausted retry and the failed try): `26 x 5 + 1 = 131` for one chunk given up on, and over all of S2
at most `59 x 5 + 2 + 28 = 325` (two chunks given up, 28 shed; the third is cut off by the page closing,
not given up on, so it logs no drop line). The busiest shape mixes the two: the signer answers 429 twice and
then signs, and all 3 PUTs fail, so a queue try logs 7 (2 + 3 of Chromium's, the exhausted retry and the
failed try) and spends at least 6 s in waits; 24 tries fit in the 10 minutes, so over all of S2 at most
`53 x 7 + 2 + 28 = 401` browser console lines (S1 `40 x 7 + 1 + 18 = 299`), with `159` signing calls and
`159` PUTs. Those are shapes of one chunk. Shapes also mix on one chunk (one retried try ending in a 5xx, then
three refusals, is `12` PUTs, `4` signing calls and `21` lines), and a run records up to `141` chunks (cases 8,
9 and 13 at most 18 each, 17 full and the last; case 12 19, its pause making two stretches; S1 29; S2 39), so
no sum of shapes is the run's bound. **The proof enforces one instead** (`capArchiveTraffic`,
`e2e/helpers/p1688-proof.ts`): every page counts its archive signing calls, PUTs and chunk-number calls
over the whole run, and past `300` of a kind refuses the request in the page before it leaves (the page's
`fetch` fails, as on a lost connection); that case then fails in teardown, naming the refused count. A run with no retries at the ceiling sends at most `141`
of each; a passing run can add a few retried calls (a chunk-number call that times out and then succeeds
leaves its case green, below), still far under the cap. A run's archive traffic is therefore at most `300` PUTs (about
`290 MB`), `300` signing calls (and as many cloud signer requests) and `300` chunk-number calls, whatever the
failure shape. The ceiling is per run: cases never retry (`retries: 0` on the describe), and a
`--repeat-each` repetition after the first fails at setup, before any metered call. Console lines are
not capped (log volume, not metered). The cases run in serial mode, so the first failing case skips every
later one: a failing run ends after that case's teardown. The TRAFFIC line prints the counts (`archive`: requests
the page was allowed to make, an upper bound on those sent since one allowed as its page closes is counted,
and those refused in `refused`). The cap wraps the page's `fetch`, not a Playwright route: a route makes
Playwright answer every CORS preflight in the browser itself, so the proof would stop testing any server's
CORS answer. Checked against a local server with the page on another origin: with ceilings of 2 PUTs, 1
signing call and 1 chunk-number call, the third PUT, the second signing call, the second chunk-number call and
a fourth PUT made as a `Request` object were refused and nothing of them reached the server, while an unsigned
PUT and another RPC passed uncounted, and every request sent, those two included, still had its own CORS
preflight reach the server (with an earlier route-based cap, none did). A page with no counter refuses every
archive call rather than send it uncounted. A live run's S1 and S2 also
require each count to grow during the case, so URL tests that matched nothing would fail rather than cap
nothing. Every console error fails its case, so in
this proof the **first** failed upload try fails the case even when a later try saves the chunk. A failed
chunk-number call logs nothing of the app's own: one answered with an error still shows Chromium's
line and fails the case, but one that timed out shows nothing, so a chunk-number call that times out
and then succeeds on a later try leaves the case green (accepted: the chunk is saved, and its calls
are in the counts above). The
same handler calls Sentry, which starts only in production (`main.tsx`), so a TEST run sends no
events. Beyond the cap above, the bucket's own rules and the case time limits bound the traffic.

High-rate projection. The rows above use the estimate rates. This projection also counts what they
leave out: output at `250` spoken words a minute (the test voice is macOS `say` at its default rate, about
`175` to `200`; the tone cases produce none) at about `1.3` tokens a word, `330` tokens a minute, and
the clean pass's fixed instruction (`VERBATIM_INSTRUCTION`, `services/transcribe-room-batch/gemini_client.py`,
under `100` tokens) sent with every request of at most `60 s` of audio, at most `68 + 7 = 75` requests
an attempt over the ceiling's `68` minutes in about `7` stretches. Live transcription sends no
instruction (`supabase/functions/transcribe-slice/index.ts`). Live: `$0.003` audio and
`330 x $12.00 / 1M = $0.004` text a minute of slice audio, `73.3 x $0.007 = $0.51`. Clean pass, one
attempt: `68 x (1,500 x $4.00 + 330 x $20.00) / 1M = $0.86`, plus `75 x 100 x $4.00 / 1M = $0.03` of
instruction, `$0.89`; three attempts `$2.66`. Together about `$3.17` a run, about `$320` per 100
runs: every capture running for its whole case time limit and teardown, and every clean job retried.
This is a projection at a high rate, not an enforced bound: neither transcription request caps its
output (no `maxOutputTokens` in `services/transcribe-room-batch/` or `transcribe-slice`), so text
the model repeats, or a tone transcribed as words, could cost more. The only enforced limit on this
spend is the shared batch key's monthly spend cap (private secrets registry).

Transcription during the proof uses the room's existing capture and its existing budget-capped
key: `36 + 4 + 3 = 43 minutes of audio` in total, inside what capture already spends in ordinary
testing; nothing new is added to that path.

Tab diagnosis (added 2026-11-17, `P1688_ANDROID_TABS=1`, opt-in, phone only): `6 cycles x about
3.5 min x 2 people = about 42 participant-minutes` per run, up to about 54 for the first run of
2026-11-17, in which the second person stayed in the call while each transcript settled (up to 2
minutes a cycle); a cycle whose meter reads fail runs longer than 3 minutes, and `6 x about 3.3 min = about 20
minutes of audio` through capture's existing key. The four Criteria 1 attempts of 2026-11-17 and
the stopped first tab-diagnosis run spent `0.81 + 0 + 14.59 + 7.78 + 6.77 = about 30
participant-minutes` (each run's own traffic line). Both inside line 1 below.

Amended Criteria 1 run (added 2026-11-18): `2 orders x 3 runs x about 3.5 min x 2 people = about
42 participant-minutes` and `6 x about 3.3 = about 20 minutes of audio`. Each void repeats one run
once, so an estimate with every run voiding once and its repeat completing is about double:
`about 84 participant-minutes` and `about 40 minutes of audio`. It is an estimate, not a bound:
slow meter reads can stretch a sample window and run past 3 minutes. Test-server requests per
scored run: the room list once before each attempt (twice with one retry, plus once more for a
repeat), then the transcript read every 5 s for up to 2 minutes after capture ends, `up to 24 polls
x 2 requests (room list, transcript rows) = 48`; for 6 runs about `6 x (48 + 1) = about 294`. A
repeated run adds its room-list read (the transcript is read once, after the repeat). Criteria 3,
when run, adds `2 x 49 = about 98`. Rule 2: the poll exists because the proof waits for text that the
transcription writes some seconds after the speech; it stops as soon as the text has been unchanged
for 20 s, and it runs only in this opt-in proof. Worst-case estimate with what was spent on 2026-11-17 (about 30, plus the upper end of the tab
diagnosis's 42 to 54): `30 + 54 + 84 = about 168` of the 5,000 a month in line 1 below. It is an
estimate, not spend to date and not a bound.

Downstream data, phone proof: assuming 2 megabits a second of video per receiving person,
`61 min x 15 MB = about 0.9 GB` (`112 min`, about 1.7 GB, if every two-network run reaches its limit) of 50 GB.

Downstream data with the amended run: `about 168 participant-minutes x 15 MB = about 2.5 GB` of
50 GB (the same 2 megabits a second assumption).

Phone session of 2026-11-23. Criteria 3, measured (its own traffic line): `2` pass requests (each a function call plus the `3` requests it makes: user check, join
check, name read, `supabase/functions/call-pass/index.ts`, so `2 x 4 = 8`), `2` joins, `1.69` participant-minutes, `2` transcripts started,
`2` users created and deleted, plus the transcript polls estimated above (`about 98`). The two-network
check (`P1688_NETWORKS=1`, opt-in, phone only, and with that flag alone the full proof's runs stay
skipped), per run with nothing left over from earlier runs: `1` sweep, `4` user-creation calls, `1` organisation,
`2` memberships, `2` chat calls (look up, create), `1` switch update, `2` sign-ins, `2 joins x (1
function call + its 3 requests) = 8`, `6` teardown queries, `2` user releases to the worker pool, at least `1` purge of the run's users at
the end of the run (`e2e/global-teardown.ts`), the older-users sweep that follows it when no other run
is live (`1` count and `1` purge when nothing is left over, `scripts/sweep-e2e-test-users.ts`) and the
two app pages' own requests to the test server, which are not a fixed number: at least `2 x 3` profile
reads (`src/auth/AuthContext.tsx`, `getProfileResult` in `src/app/data/api.ts`), counted on every run as
`pageBackendRequests` in its traffic line (pass calls and the phone's reachability fetch included) and
recorded with the result: `1 + 4 + 1 + 2 + 2 + 1 + 2 + 8 + 6 + 2 + 1 + 2 + 6 = at least 38` requests, at
least `38 + 4 + 5 = 47` when both sign-ins use every attempt of their rate-limit ladders (one has `5`
attempts, the other `6`), and at least `47 + 2 joins x 2 more pass attempts x 4 = 63` when each join also uses all `3` of the call-pass client's attempts
(`CALL_PASS_MAX_ATTEMPTS`, `src/lib/calls/call-pass.ts`); `2 x 1 KB` of pass responses. It writes one
log line per pass attempt and one per failed attempt in the function: `2`, up to `6 + 4 = 10`. Retries are off for this file
(`test.describe.configure({ retries: 0 })`), so one invocation is one run. Anything an earlier stopped
run left behind adds `7` requests for all such organisations together (one per step: members,
chats, names, the switch, rooms, chats, organisations), not one per row, plus the purge helper's
calls for its U users (`2` per run left over): one per `50` users, and at worst one more per user the
server defers (each is retried once, in a smaller batch). For one run left over that is at most
`7 + 1 + 2 = 10`; normally there is none. The users' names are read before anything is deleted, a failed read removes nothing,
and a failed delete stops the sweep there and keeps the users. Its call time: up to 30 s for each picture to
arrive, 7 s of sound checks, a 12 s picture window, 2 s for B's mute to settle, 6 s of room-only
sound, a 12 s speech window, a 1 s frame check after each window and the reads around them (about 82 s with joining), so
`about 1.5 min x 2 people = about 3 participant-minutes` and, at the same 2 megabits a second, `3 x
15 MB = about 45 MB`; a run stopped at its 6 minute limit spends at most `6 x 2 = 12`, plus, as an upper bound, the clean-up
hook's own 4 minute limit with both calls still connected (`4 x 2 = 8`), so `20`. It starts no
capture, so it adds no transcription. Three ordinary runs (a void and two attempts) spend `3 x 3 = 9`; with
the relay check's `3 min x 2 = 6` that is `15`, `3` over the `12` counted for the relay and
two-network checks in the service-unit row above, so the phone proof's once-only total becomes `58 + 3
= 61`. Three runs each stopped at the limit would spend `3 x 20 + 6 = 66`, so `58 - 12 + 66 = 112`.
Either is far inside the month's 5,000 in line 1 below, and at 10x (`610` or `1,120`) too.

1. **Fits the plan limit today?** `monthly participant-minutes = phone proof (61, or 112 if every two-network run reaches its limit) + browser proof
   runs per month x 16 (3.5 before founder decision B's cases) + build-time manual testing (people x minutes, read from the account's
   usage page) + other projects on the account (same page)`, against 5,000. Fits provided that
   page shows the account is otherwise unused. Checked against the private account reading on
   2026-11-17 (Done-When 2): the verdict is confirmed.
   The browser proof's other metered spend (above), for a run whose answers come back in seconds:
   about `$0.06` of live transcription and `$0.05` to `$0.11` of clean pass a run, and about a cent
   of storage, cloud signer and possible egress (below): about `$0.17` a run, `$17` per 100, for one attempt per job. The batch service tries a
   failed job up to three times in all (`MAX_ATTEMPTS`, `services/transcribe-room-batch/config.py`),
   and a retry runs the whole job again, so with every job retried it is `$6 + 3 x $11 = about $39`
   per 100 runs, with `3 x 21 MB = 63 MB` of archive read a run. Slower runs cost more, up to the
   high-rate projection above (about `$320` per 100 runs, every capture running to its case's time
   limit and every clean job retried; not enforced, since the requests cap no output: the key's
   monthly cap is the only enforced limit). On TEST both Gemini paths run on the shared batch key, according to the
   private secrets registry (read 2026-11-19, not re-read from the server). That key has a monthly
   spend cap and also carries local agent tooling, and 100 runs a month would use a modest share of it.
   **[FOUNDER DECISION: accept about $17 a month of the shared batch key's cap for 100 browser proof
   runs (about $39 if every clean job is retried, and about $320 at a high-rate projection if every
   run is also slowed to its time limits; only the key's monthly cap enforces a limit), or set a lower
   run count.]** Until that answer, the Gemini spend is not counted as
   fitting.
2. **Fits at 10x?** Yes for this step: `10 x 61 = 610` (`1,120` at the two-network limit), and `100 browser proof runs x 16 = 1,600`
   participant-minutes; with the 610 phone participant-minutes too, `(1,600 + 610) x 15 MB = about
   33.2 GB` (`about 40.8 GB` with 1,120) of the 50 GB downstream. The same 100 runs spend about `$6`
   of live transcription, `$5` to `$11` of clean pass for one attempt per job (about `$39` in all
   with every clean job retried, check 1) about `$0.20` of storage operations (`$0.33` with every clean job retried; plus `$0.04` a
   month while the archive is kept), about `$0.001` of cloud signer requests and up to about `$0.35`
   of their compute (a runaway shape that reached the 300 ceiling in every run, every call starting its own
   instance and running to its 30 s limit, is about `$26` at a 5 s startup and 10 s shutdown, signer paragraph
   above), and, if the batch service
   reads the bucket from another region, about `$0.25` of egress (one read of `21 MB` a run) or `$0.76`
   (every job retried, `63 MB` a run); slow runs scale as in the slow-runs table, to about `$320` and
   `$0.26` a month at the high-rate projection (the key's monthly cap is the enforced limit). The Gemini spend fits only once check 1's founder decision is
   answered.
3. **Upgrade if a later step does not fit:** Ship plan, $50 a month, 150,000 participant-minutes.

**Rule 2:** two local timers, neither making a request: the 30-minute and hidden-page limits
above, which exist to bound engine minutes. **Rule 3:** a hidden development page leaves the call
after 2 minutes; the standing exception a live call needs is carried to step two. **Rule 4:** Done-When 3.
**Rule 6:** counted above. Tests run by default spend no engine minutes. The browser proof was estimated at about 16 per run (measured about 12 on 2026-11-20, see "Measured" above) and starts seven real transcripts, so it never runs unless asked for by name.

## Pre-deploy Checklist

The **test** steps below come first, because the browser proof runs against them (run 5 needed the
test secrets, the migration and functions matching the branch). Nothing on the **prod** project runs
until the proof has passed; a failed proof ships nothing to the live project.

### Secrets to provision
- [x] The engine's key, secret and address as edge function secrets on the **test** project,
      registered in the edge-function secrets registry (P834).
- [x] The same three on the **prod** project before this ships to main: the deploy guard refuses a
      project that lacks a secret the function reads. They come from a separate engine account, not
      the test project's (founder decision, 2026-11-20), so live calls never share the test account's
      free minutes; the call environment set to live there. Set 2026-11-30 from the founder's separate live account (four names confirmed in the live project's secret list).
- [x] No `VITE_*` variable is added: the address reaches the browser in the pass response.

### Deploy commands
- [x] The migration (the chat's switch column, default off, and the database function that checks
      posting rights and the switch) applied to test, then to prod with the push. It only adds;
      it carries `-- client-safe`. Applied to test (deploy manifest, 2026-11-30). `[at push]` prod by /push, after the merge.
- [x] The pass function deployed to test, then to prod with the push. On test: every two-person run on 2026-11-30
      used it. `[at push]` prod by /push step 7.

## After the push

These can only be checked once the push has deployed, so they sit outside the pre-deploy checklist (moved
there 2026-11-30, at ship, per the repo's rule that a post-deploy check is never its own pre-deploy box).
- [x] On the live project, a signed-in member's direct request for a pass is refused (no chat has
      the switch on). A pass being returned is a failure: turn the function off and report.
- [x] Sentry shows no new error type from the pass function or room capture in the first 10
      minutes. Any new one is reported before anything else is done.

Checked 2026-11-30 after the push: the live function answers 401 `signed_out` to a request with no member session (a missing function answers 404); 0 of 269 chats have calls switched on, so no member can get a pass; Sentry shows no issue first seen in the 2 hours after the push (control: the 7-day search returns older issues).

## Proof results so far

The latest results are last in this section, from "Decision Criteria 1, 2026-11-17" to
"Browser proof with founder decision B's cases, 2026-11-20". Entries are kept as they were written, so "not yet run" in an earlier
one means at that time.

**Desktop Chromium against the real engine (2026-11-16): passes.** `e2e/p1688-calls.spec.ts`, run
by the main session, 10 tests, all passed (the first is a page-load smoke check, the last takes
screenshots): two and three people join and receive each other's audio (inbound audio energy
measured, and required to grow after each change); mute and camera work and the camera hardware is
released; with the relay box ticked the selected route is a relay on both sides; with capture
started first, capture keeps recording and its meter keeps moving after the person leaves the call;
with the call started first, the other person keeps hearing them while capture starts and stops.
The stand-in voice is a steady tone, not speech.

**Re-run on 2026-11-17: passes.** After the call logic was split into modules and the review fixes
were applied, on the branch rebased onto main, with the function redeployed from it and the run's
own check confirming that the server's functions match the branch: the same 10 tests, all passed,
none flaky; relay on both sides; 20 joins and 2.15 participant-minutes counted. The mute case now
also measures silence: while one person is muted, the other's inbound audio energy grows by less
than 5% of its unmuted growth over an equal window. The function test
(`e2e/integration/p1688-call-pass.spec.ts`), same day: 11 tests, all passed. The function's own
unit tests: 17 passed. Unit tests of the call logic and page: 139 passed; the room-capture suites:
524 passed, with no capture test file changed on this branch.

**Real Android phone (Samsung SM-S938B, Android 17, Chrome 157), 2026-11-16 and 17: INCONCLUSIVE.**
Three attempts, none completed, so Decision Criteria 1 is neither passed nor failed:

1. Void. The phone was on mobile data with Wi-Fi off and could not resolve the test server's
   name; no call was joined.
2. One run of the capture-first order ran and failed its check as written, and the stop rule ended
   the attempt. Observed: the phone's capture level meter stayed above zero throughout (minimum 4);
   the other participant's incoming audio from the phone did not grow between the 29 s and 44 s
   samples; in the same run four transcript slices from the phone timed out and ending the
   capture got no answer. No transcript text appeared. The slice timeouts were seen with the call
   connected; whether the call contributed is not known, because no call-off run on the phone
   exists yet. This run is not counted as a Decision Criteria 1 fail: its cause is not isolated
   (below), and the founder's ruling for this work is that the Android proof is inconclusive
   (three attempts, none of which completed the full pre-registered protocol).
3. Void. A diagnosis (call alone; transcript alone; both, with a steady tone and per-sample
   packet counts) stopped before any run because the phone's browser got no answer from the test
   server.

What is not established: whether attempt 2's stalled audio was the phone's link to the test
server, the phone sleeping (its screen timeout was noted as 60 seconds in the earlier session and
has not been re-read; a sleeping page silences the microphone, which does not fit a capture meter
whose sampled level never read zero in that run), a quiet moment in the spoken script, or a real conflict between
the call and capture. Attempts 1 and 3 were stopped by the phone's connection to the test server
before the question could be tested; attempt 2's cause is open.
The diagnosis mode exists in `e2e/p1688-android.spec.ts` (`P1688_ANDROID_DIAG=1`). At this point
it had not produced a reading; it did later on 2026-11-17 (below). That reading does not replace
Decision Criteria 1: step two is not specified on the Android result until Criteria 1 has been
run.

**A later session on 2026-11-17: no phone run.** The development machine saw no phone on USB
during that session, so nothing was run and the result above stands as inconclusive. Three things
were established without the phone:

- During that session's probes the test server answered the development machine in about a
  quarter of a second with a valid certificate, and its name resolved on seven resolvers (the
  machine's own and six public ones, filtering ones included). That does not isolate the earlier
  failures: what stopped the phone's browser in attempts 1 and 3 remains unread (the server at
  that moment, the phone's name lookup, a data-saving or private-DNS setting and the network it
  was on are all unchecked). The next attempt starts by loading the test server from a tab on the
  phone, by name and by bare address, and reading the browser's own error code.
- The function that hands out passes had been removed from the test server by another checkout's
  deploy; a join then fails after three pass requests. It was present during attempt 2 (that run
  joined a call) and is redeployed now. Before a phone attempt, confirm it answers: a request
  carrying the public key gets the function's own "signed_out", while a missing function gets a
  runtime error.
- The proof's own verdict was tightened in review and none of the tightened form has run on a
  phone: each order needs 3 of 3 passing runs, a run with no readable transcript fails, a failed
  order stops the rest, and the criteria-3 case fails when either reading is missing. The share of
  script words that makes a transcript "hold the words spoken" has no pre-registered number: the
  proof prints it per run and the founder judges it. One departure from the pre-registered
  protocol has to be put right before criteria 3 is run: the script the proof speaks is 111
  words, where Decision Criteria 3 names a 100-word script and gives its limits as absolute
  counts. The script is cut to 100 words first; the criterion is not restated to fit.

**Diagnosis, 2026-11-17 (the phone connected later that day): completed. With capture started
first, the call stayed connected and the other side's received audio energy grew in every sampled
interval. Whether capture is affected by the call is not settled by it, and the call-first order
was not part of it. Decision Criteria 1 itself has still not been run.**

*A reproduced cause of "no answer from the test server".* The phone refuses network access to the
browser while another app is on screen. Read from the phone's own network policy with the home
screen in front: the browser's state was "blocked: app in background, allowed: none"; battery
saver and the background-data restriction were off, and no private DNS provider was set. In that
state the development page
still loaded (it arrives over the cable), and all four requests sent from it failed with a
name-not-resolved error: three to the test server within 11 to 21 ms and one to the pass function
after 39 ms. Control, minutes later with the browser in front: the same policy read "effective:
none", the same three requests returned 200 in 52 to 112 ms, and the pass function answered. The
page's own "visible" flag stayed true in both states for a tab opened over the debugging link, so
the proof's visibility check cannot see this; the foreground app has to be read from the phone.
Whether this is what stopped the earlier attempts is not confirmed: which app was in front during
them was not recorded. (A ping from the phone that worked while the browser got no answer was
reported in an earlier session and was not repeated in this control; it would fit, since a ping
does not run as the browser.)

*The three readings* (Samsung phone, Chrome 157, the browser in front throughout, the phone
attended, sound from the development machine at half volume; a second, muted participant on the
development machine measured what arrived from the phone; samples every 5 seconds):

| Run | What ran | Reading |
|---|---|---|
| D1 | Call alone, 3 minutes, a steady tone | In call at 37 of 37 samples. The other side's packets and its audio energy grew in 36 of 36 intervals. Page visible and online at every sample. |
| D2 | Capture alone, 90 seconds, the spoken script | 111 of 111 script words in the transcript (6 rows). Ending capture answered after 4 seconds. No slice failures. |
| D3 | Capture first, then the call, 3 minutes together, a steady tone | In call at 37 of 37 samples. The other side's packets and audio energy grew in 36 of 36 intervals; total energy over the run was 3.45, against 0.95 in D1. Capture's level meter was above zero in 34 of 37 samples. No capture error on the phone. Page visible and online at every sample. |

What the samples settle and what they do not. On the call's side, with capture running, the call
stayed connected and the other side's received audio energy grew in every sampled interval; that
does not measure audio quality, delay, or gaps shorter than an interval. Capture's side is only
weakly measured. Its meter sat just above its floor through D3 (when above zero, the highest
reading within a second was 2 to 5; a single instant often read 0 or 1) and read zero in three
sample windows: at 0 seconds, as the joint window began, and at 170 and 175 seconds, during
intervals in which the other side's energy grew by 0.12 and 0.19. The other side's instantaneous
level and the meter are not read at the same instant and do not match sample by sample (at 110
seconds the incoming level read near zero while the meter read 4). The readings cannot tell brief
silence at the source, the phone's audio processing of a steady tone (not measured), the meter's
own behaviour, and interference from the call apart, and there is no reading of the same tone
with capture alone to compare against (D2 used speech and did not sample the meter). So D3
neither establishes nor rules out a conflict for capture.

What the diagnosis does not show: that the transcript holds the spoken words while a call is on
(D3 used a tone, not speech), and that capture carries on after the call is left. Those are
Decision Criteria 1, three runs in each order with speech and a transcript check per run, which
is the measurement that settles capture's side and is the next thing to run. The stop rule is not
triggered: no failing cell exists.

Two things the phone runs need that were learned the hard way: the browser must be the app on
screen for the whole run (a glance at another app cuts it off), and re-plugging the cable drops
both port forwards without any message.

**Decision Criteria 1, 2026-11-17: the first run (capture first, run 1) failed the pre-registered
check, and the stop rule ended the proof. The verdict is not settled: the run cannot tell a
conflict between call and capture from a failure of the phone's link. The founder rules whether
it is the Criteria 1 fail or a void run.**

Setup, each item checked before the start: the pass function had been removed from the test
server again by another checkout's deploy. Its probe got the same runtime error as a made-up
function name. The branch was rebased onto main (seven commits, nothing pushed; two conflicts,
both other sessions' rows added beside ours, kept on both sides) and call-pass alone was
redeployed. After that it answered its own 401 "signed_out" to a request carrying the public key,
the made-up name still got the runtime error, and the read-only branch check matched 87 files. The
run's own function check read "trusted" at start and end. Chrome was the phone's foreground app
in all 65 reads, one every 3 seconds, from 15:35:57 UTC (7 seconds after the process started,
before the phone tab opened) to 15:39:15 UTC (the second the process wrote its last line). Both
port forwards were set. The development machine's speakers were at 50 of 100, not muted. Run
with `P1688_ANDROID=1`, the filter "Order 1|Order 2|verdict", and a temporary configuration on
port 5700 (deleted after the run).

The progress lines the spec wrote:

- phone reachability: the backend answered from the phone tab and the signed-in page loaded with
  no failed fetches.
- capture-first run 1: FAIL, min meter 5.000, energy grew at every sample: true, B's inbound
  energy did not grow right after joining (0 to 0). Transcript NOT readable within 2 minutes of
  ending the capture (no rows in transcribe_messages or chat_messages).
  **Script words found: 0 of 111 (0%)** (derived: no rows, so no words; the spec prints a count
  only for a readable transcript). "Ending the capture" in that line is the proof's attempt to end
  it, which got no answer; the 2-minute wait starts after that attempt.
- capture-first: STOPPED at run 1 (the spec's stop rule); not retried. Runs 2 and 3 of this order
  and all three call-first runs did not run.
- traffic: 2 pass requests, 2 joins, 0.81 participant-minutes; both test users deleted.

"Energy grew at every sample: true" in that line is the starting value: the run failed at its
first energy check, before any 3-minute sample was taken. It also uses the 111-word script that
Decision Criteria 3 asks to cut to 100. Criteria 3 was not run.

Which Criteria 1 condition failed: "the transcript holds the words spoken": no row in either
table the proof reads, within 2 minutes after the run, although the development machine had been
speaking the script from the start of the run (the proof starts the speech before capture). The
run stopped at the proof's own call-audio check before the 3-minute window, so "the
meter moves throughout" and "leaving the call neither ends nor silences capture" were not
measured. Capture's level meter was sampled once, before the call, and read 5.

What the phone's tab reported (all three errors it logged in the run): the call engine's
"NegotiationError: negotiation timed out" for the phone's participant; "ending your capture
timed out after 15000ms"; and "end capture failed: The server did not respond". Both people
reached the call's "in call" state (the proof counts a join only after it reads that state, and
it counted 2). Over the proof's 4-second check after the second person muted, the second
participant received no audio energy from the phone (0 to 0). The phone's request to end capture
got no answer within its 15-second limit. The three errors were logged without timestamps, so
their order relative to the joins is not known; the whole run, setup to cleanup, ended within
the 3 minutes 25 seconds the process ran.

What this does and does not show. All three errors are the phone's own timeouts: they show the
phone got no answer in time, not where the answer was lost (on the phone, on its link, or at the
call vendor's server or ours). Two operations to two different servers timing out in the same
run fits a failure of the phone's link as well as a conflict between call and capture. One run
cannot tell the two apart, and the stop rule forbids a second run to try. Read from the phone
just after the run (read-only, not saved with the run files): Wi-Fi off; the default network
mobile 5G, up since before the run; a VPN connected. The phone's connectivity log shows no
network change in the run window. Which network the diagnosis that passed earlier on 2026-11-17 ran on was not recorded. The
symptoms overlap those of attempt 2 (no audio arriving from the phone, ending capture getting no
answer; this run logged no transcript-slice timeouts, which attempt 2 did), which ran on the same
phone and was ruled inconclusive.

Until the founder rules, Decision Criteria 2 is applied as written: nothing further is built and
step two is not specified. The founder decides between (a) accepting this as the Criteria 1 fail,
which leaves the two known remedies, each needing a revised spec, and (b) ruling it void because
the phone's link (mobile data with a VPN connected) cannot be separated from the call. Under (b)
no fail has occurred and Criteria 1 re-runs unchanged from the start, on a network that is
recorded; the founder approves that re-run before it starts.

**Re-run on Wi-Fi, 2026-11-17: the first run (capture first, run 1) failed the pre-registered
check, and the stop rule ended the proof. Capture could not start because the phone got no
answer from the test server, before any call was joined. The founder rules whether it is a
Criteria 1 fail or a void run.** The founder switched the phone to
Wi-Fi and asked for a repeat. That was taken as option (b), and the VPN was switched off at the
agent's request before the start. The same setup as above, re-checked: call-pass answered 401
"signed_out" and the made-up name the runtime error; both port forwards set; speakers at 50.
Read from the phone once at 15:54:19 UTC, before the process started at 15:54:29, and then from
15:54:36 about every 3 seconds (67 reads, 15:54:36 to 15:58:08 UTC; the process wrote its last line at 15:58:07): Chrome in
front, the default network Wi-Fi, no VPN, in every read.

The progress lines the spec wrote:

- phone reachability: the backend answered from the phone tab and the signed-in page loaded with
  no failed fetches.
- capture-first run 1: FAIL, min meter 0.000, a step threw: the capture bar was not visible
  within 45 seconds of pressing start. Transcript NOT readable within 2 minutes.
  **Script words found: 0 of 111 (0%)** (derived, as above).
- capture-first: STOPPED at run 1; not retried. Nothing else ran.
- traffic: 0 pass requests, 0 joins, 0 participant-minutes; both test users deleted.

The phone's tab logged two errors: "creating the session record timed out after 15000ms" and
"[room-capture] join failed: The server did not respond" (capture joining its own room; the
logged stack runs through capture's start, not the call). Creating the session record is the
first request of opening capture's room: it writes one row to the test server. In the
capture-first order, capture starts before anyone joins the call, and 0 joins and 0 pass
requests were counted, so no call was involved. "Min meter 0.000" is not a reading: the run
ended before its first meter sample, and the proof reports an unsampled meter as 0. The file that makes the request did not
change in the rebase.

Checked from the development machine straight after (read-only): the test server answered three
settings requests and one table read in 0.13 to 0.15 seconds; its health check read the front
door up, the certificate valid, disk at 20% and the database log at 64 MB. The run's lock line
read "1 of 3 on the VM": when the run was admitted, its own was the only test-run place in use,
as for the morning run. That does not cover the minutes after admission or other traffic.

What this shows. Twice today, on two different networks, a request from the phone's browser to
our test server got no answer within its 15-second limit (the morning run: ending capture; this
run: creating the session record), after the same tab had passed the proof's reachability check
against the same server. In this run no call existed, so a call cannot be the cause of this
run's failure. Whether the morning run failed for the same reason is a hypothesis, not a
finding: that run also had the call engine's timeout and its cause was not isolated. What this
run does show is that a run can fail on the phone's requests to the test server before call and
capture meet, so a failed run says nothing about the call until those requests are known to be
answered. Where they are lost (the phone's browser, its network path, or the server for this
one client) is not known. The earlier diagnosis on the same day, with capture alone, completed
with no such failure, so it does not happen every time.

Nothing is built. The founder rules on this run and decides the next step. The candidate is a
connection check, which is not a proof run: the phone tab sends a small request to the test
server every few seconds for about 10 minutes, with no call and no capture, and records each
answer time and failure. If requests hang there too, Criteria 1 waits until that is fixed. If
they do not, the founder decides whether Criteria 1 re-runs.

**Third and fourth attempts on Wi-Fi, 2026-11-17: each failed in a later run of the capture-first
order, at the same sample, with capture's meter at 0. By Criteria 1 as written the fourth is a
fail for the capture-first order: none of the conditions checked in it was off. Ruled the
Criteria 1 fail (below).** The founder asked to try again twice, without
running the connection check first. Both attempts: the phone on Wi-Fi with no VPN, call-pass
answering 401 "signed_out" before the start, both port forwards set, the development machine's
speakers set to 50 before the third attempt and read at 56 before the fourth (who changed it was not recorded). Before the third
attempt the founder reported that the phone's own volume had been off and was turned up. The
phone's volume controls what the phone plays, not what its microphone hears, and the second
participant is muted, so this is recorded but not expected to matter.

Third attempt (started 16:13:38 UTC). The progress lines:

- capture-first run 1: PASS, min meter 4, energy grew at every check, every sample held.
  **111 of 111 script words found (100%)** (16 rows, 727 words).
- capture-first run 2: PASS, min meter 5, every sample held. **111 of 111 (100%)** (19 rows from
  transcribe_messages and chat_messages, 1334 words; the chat holds a copy of the transcript).
- capture-first run 3: FAIL, capture meter was 0 at 24 s (sample 5). **87 of 111 (78%)** (2 rows).
- STOPPED at run 3. The call-first order did not run.
- phone tab errors (2): "[room-capture] slice 14 failed: TimeoutError: signal timed out" and a
  resource answered 410.

Chrome was in front with Wi-Fi as the default network and no VPN in all 186 reads (16:13:43 to
16:23:32 UTC); the phone's screen last turned off at 16:07:54 and on at 16:12:55, both before the
start. While this attempt ran, the founder locked the development machine's screen. When, and
whether the machine kept speaking while locked, was not recorded.

Fourth attempt (started 16:28:18 UTC; the development machine kept awake, and its lock state read
with the phone): the progress lines:

- capture-first run 1: PASS, min meter 4, every sample held. **111 of 111 (100%)** (16 rows, 710
  words).
- capture-first run 2: FAIL, capture meter was 0 at 24 s (sample 5). **88 of 111 (79%)** (2 rows).
- STOPPED at run 2. The call-first order did not run.
- phone tab errors: none.

In all 103 reads (16:28:25 to 16:33:57 UTC): Chrome in front, Wi-Fi the default network, no VPN,
the development machine unlocked. The phone's screen did not turn off (its last screen-off was
16:07:54).

The "word errors" figures in the full lines, not quoted above (599 to 1223 for passing runs), count the script looped
for over three minutes against one copy of it, so they do not measure quality; they belong to
Criteria 3's single read, which was not run. In a failing run the proof stops capture as soon as
the failure is seen, so the 2 rows of about 88 words cover only the run's first stretch: they do
not show whether capture would have recovered.

What was checked about the failure. A pause in the script itself is an unlikely cause of the
zero meter, but not excluded. The script, rendered to a file without playing it, lasts 32
seconds and its longest internal pause is 0.39 seconds; an empty call of the speech program
completes in 0.41 seconds. Both are well under the 1.5 seconds the proof spends on each meter
sample, which makes a long pause unlikely. The live gap between two readings was not measured, and nothing measured whether sound reached the phone
at the failing sample.

What this shows. With every condition checked in order (app in front, network, VPN, screen lock,
no phone errors; whether sound reached the phone was not measured), the capture-first order
failed the pre-registered check: in its second run, capture's level meter read 0 throughout one
sample while the phone was in the call (joined, not yet left). Across both attempts, the first
run of the order passed in full (twice, 3 minutes each, 100% of the script words), and the
failures came in a later run of the same phone tab (the proof reuses one tab, without reloading
it, for every run), at the same sample (24 seconds into the window). The second participant's
received energy from the phone grew at each check before the failure (right after joining and
at sample 3; the proof checks it every third sample); whether it was still growing at the
failing sample was not measured. That pattern is an observation from two failures, not an established cause: whether
something left over from an earlier run in the same tab silences capture, or the phone's audio
does so at random, is not known.

The stop rule applies. Nothing is built and step two is not specified. By Criteria 1 as written
the fourth attempt is a fail for the capture-first order. Under Decision
Criteria 2, a fail means the step-two design is revised before anything further is built.

**Ruling on the four Criteria 1 attempts, 2026-11-17** (numbered apart from the three earlier
inconclusive attempts above). The founder handed the fail-or-void ruling to the agent running
the experiment; the next step stays the founder's. Decision Criteria 1 **failed** in the capture-first order, on the fourth attempt.
The call-first order was not run, because the stop rule ends the proof at the first failed order.
The three earlier attempts are void:

| Attempt | Ruling | Reason |
|---|---|---|
| 1, mobile data with a VPN | void | the phone got no answer in time from the call engine or the test server; its link could not be separated from the call |
| 2, Wi-Fi | void | capture could not start (the phone got no answer from the test server) before any call was joined |
| 3, Wi-Fi | void | the development machine's screen was locked during the attempt at an unrecorded time, and whether it kept speaking is unknown; its failure has the same shape as attempt 4's |
| 4, Wi-Fi | **fail** | capture first, run 2: capture's meter read 0 at 24 seconds while the phone was in the call; every condition checked was in order |

A limit found afterwards, in review of the tab diagnosis: the proof's meter check counts a read
that failed (the meter element missing, or a read slower than 2 seconds) as a level of 0
(`e2e/p1688-android.spec.ts`, the meter burst). So the fourth attempt's "meter 0" means the
proof read no level in that window: either capture heard silence or its meter could not be
read. The ruling is a fail of the check as pre-registered; it does not show that capture stopped
hearing. The tab diagnosis reads the two apart (a failed read is recorded as unread, never as 0).
If it shows the meter unreadable rather than silent at such moments, the ruling is revisited.

Under Decision Criteria 2, step two is not specified and nothing further is built until the
founder approves a revised design. The two known remedies stand (the call pauses capture on that
platform and says so; capture moves to the engine's side). One observation comes before either:
both failures of this shape came in a later run in the same phone tab, never in the first. If a
diagnosis shows that something an earlier run leaves behind silences capture, the remedy is a
fix inside the current design, and the founder decides whether that counts as the revised design.

**Tab diagnosis, 2026-11-17: in 6 of 6 cycles, in a reused tab and in new tabs alike, capture
transcribed the whole script while the call stayed connected. No leftover-state effect was seen.
One cycle (S3) had one zero sample, which the proof's check would count as a fail; capture kept
hearing after it.** `P1688_ANDROID_TABS=1`, started 17:07:43 UTC; the test itself (which has no
pass bar and fails only when a cycle cannot be measured) ran 22.9 minutes and completed. A first start of the
same mode was stopped by the agent after its first cycle to fix review findings (its S1 was clean
too); its users were removed by its own cleanup. Conditions, read about every 3 seconds in all 437 reads
(17:07:50 to 17:31:12 UTC, setup and cleanup included): Chrome in front, Wi-Fi the default network, no VPN, the development
machine unlocked; speakers at 50; the phone tab logged no errors. Each cycle: capture first, then
the call, 3 minutes sampled every 5 seconds (meter read 7 times over about 1 second; a failed read
counts as unread, never as 0), 15 seconds after leaving, then the transcript.

| Cycle | Tab | Meter zero / unread during the call | After leaving | Other side's energy grew | Transcript |
|---|---|---|---|---|---|
| S1 | same-tab arm, first use of its tab | 0 / 0 of 37 | 0 / 0 of 4 | 36 of 36 intervals | 15 rows, **111 of 111 (100%)** |
| S2 | same tab | 0 / 0 of 37 | 0 / 0 of 4 | 36 of 36 | 20 rows, **111 of 111 (100%)** |
| S3 | same tab | **1** (at 130 s, 7 of 7 reads 0) / 0 of 37 | 0 / 0 of 4 | 36 of 36 | 20 rows, **111 of 111 (100%)** |
| F1 | new tab | 0 / 0 of 37 | 0 / 0 of 4 | 36 of 36 | 20 rows, **111 of 111 (100%)** |
| F2 | new tab | 0 / 0 of 37 | 0 / 0 of 4 | 36 of 36 | 20 rows, **111 of 111 (100%)** |
| F3 | new tab | 0 / 0 of 37 | 0 / 0 of 4 | 36 of 36 | 20 rows, **111 of 111 (100%)** |

Traffic: 12 joins, 40.61 participant-minutes, 6 transcripts; both test users deleted.

S3's one zero, read closely. Every one of the 7 reads in that window succeeded and read 0, so it
was a real level of 0, not a failed read. In the same sample the other participant's
instantaneous received level from the phone was 0.00003, the smallest non-zero level, against
0.35 and 0.58 in the samples on either side; the other side's packets and energy kept growing through
that interval. So at that moment the call side was near-silent as well as capture. That fits a
quiet moment at the phone's microphone or in the room, heard by both, rather than the call taking
sound from capture. It does not prove it: the received level is a single instant, read about a
second after the meter window, and the same near-silent value appears twice more with the meter
fine (S3 at 30 s, F1 at 130 s), so a near-silent instant on the call side is common and only once
coincided with a zero meter. Capture recovered at the next sample (5) and the cycle's transcript holds every script
word.

What this changes. The leftover-state lead is not supported: the same-tab cycles held three times
in a row (the zero in S3 did not silence capture). The failures of the third and fourth Criteria 1
attempts may be the same kind of single quiet window, but they were not measured for it: the
proof stopped at the first zero, read no received sound at that sample, and counted a failed
meter read as 0, so whether capture recovered there is not known. What the evidence now
supports: on this phone, with a call connected, capture kept transcribing the whole spoken script
in 9 of 9 three-minute cycles measured end to end (runs 1 and 2 of attempt 3, run 1 of attempt 4,
and S1 to F3), and in one of those 9 its meter read a single 1-second window of 0 while the call
side was near-silent too. The call-first order has still not been run.

The Criteria 1 ruling stays as recorded: a fail of the check as pre-registered. The diagnosis
suggests the check stops on a brief quiet moment that capture itself survives. Whether to change
how the check measures "the meter moves throughout" (for example, fail a sample only when capture
reads 0 while the call side still carries sound) is a change to the pre-registered protocol and is
the founder's to decide; the criterion is not restated here to fit. (Decided 2026-11-18: see Decision Criteria 1,
"Amended measurement".)

**Decision Criteria 1 under the amended measurement, 2026-11-18: capture first passed 3 of 3.
Call first, run 1 produced no result: the test hung after both people joined, before capture
started, until its 25-minute limit. The proof stopped there. The call-first order is not
measured.** Run with `P1688_ANDROID=1`, the filter "Order 1|Order 2|verdict" and a temporary
configuration on port 5700 (deleted after the run), from commit `659a222ab`, under `caffeinate`;
started 06:54:18 UTC, the process ended after 37.4 minutes. Before the start: call-pass answered
401 "signed_out" to a request carrying the public key and a made-up function name answered 500;
Chrome was the phone's foreground app; Wi-Fi the default network, no VPN network (USB tethering
was also connected, not as the default); both port forwards set again after the cable was
re-plugged (both had been cleared); the development machine's speakers at 50 (read at 56 and
set), the machine unlocked. Read about every 3 seconds in all 709 reads, 06:54:12 to 07:32:47
UTC: Chrome in front, the phone awake, Wi-Fi the default network, no VPN network, the
development machine unlocked.

From the progress lines the spec wrote (condensed; the "word errors" figures are left out, as
they compare a looped script with one copy of it and belong to Criteria 3):

- capture-first run 1: PASS, min meter 5, energy grew at every sample, no sample failed; quiet
  zeros 0, unread windows 0. **111 of 111 script words found (100%)** (16 rows from
  transcribe_messages of the run's own capture room, 729 words).
- capture-first run 2: PASS, min meter 5, quiet zeros 0, unread windows 0. **111 of 111 (100%)**
  (16 rows, 731 words).
- capture-first run 3: PASS, min meter 5, quiet zeros 0, unread windows 0. **111 of 111 (100%)**
  (16 rows, 719 words).
- call-first run 1: no progress line. The test stopped at its 25-minute limit ("Test timeout of
  1500000ms exceeded"). Not scored: capture never started, so no transcript exists for it. The
  verdict test did not run (the tests run in order and stop at the first failure).
- traffic: 8 pass requests, 8 joins, 3 transcripts started, 44.95 participant-minutes; both test
  users deleted.
- phone tab errors (1): "Failed to load resource: net::ERR_CONNECTION_CLOSED" (no timestamp).

Where call-first run 1 stopped. 8 joins were counted (6 in the capture-first runs), and a join is
counted only after the page reads "in call", so both people reached the call. 3 transcripts were
started, all in capture-first, and the counter is raised before the start button is pressed, so
capture was never started in call-first. The page snapshot at the timeout is the second
participant's, and its last observed state is: in the call and muted, with the phone's
participant present. The steps after both joins, in order, are the second participant's mute
click, two reads of its call statistics 4 seconds apart, then starting capture; if the statistics
check failed, the run's cleanup (ending capture, leaving the call on both sides) and a transcript
wait come next, and none of those wrote a line either. The second participant was still in the
call at the timeout, so its leave was never completed. The cleanup's waits are bounded (20 and 30
seconds) and so is the transcript wait (2 minutes), so a 25-minute stop needs a step without a
limit: the clicks (the configuration sets no action time limit) and the statistics reads have
none. Which one hung is not known: the run kept no trace. It is not known whether the phone's
error is related.

What this does and does not show. Under the amended measurement, capture-first held in 3 of 3
runs, each with every script word transcribed and no zero or unread sample. The amendment was
made after seeing data, so this is weaker evidence than a pass under the original check would
have been. Call-first ran once and stopped without a measurement: nothing in it compared call
and capture. By the stop rule the proof ends at the first order that did not pass, so Decision
Criteria 1 has not passed and Done-When 6 is unchanged. Whether the hang is a test-harness wait
with no limit or something in the call is not known. The founder decides the next step.

**Founder decision, 2026-11-18, on the hung run:** call-first run 1 is recorded as no measurement,
not as a fail, because call and capture never ran together in it. On both the phone tab and the
second participant's page, every click, fill and wait now gives up after 15 seconds unless it
names a longer limit of its own (joining 60, starting capture 45, ending capture 30, leaving 20;
page loads 60), and the two script reads on the call-first path that had no limit (whether the phone
page is visible, the second participant's call statistics) give up after 15 seconds, each with an
error naming the step. Visibility checks, which can hang on a frozen page whatever Playwright's
own limits say, give up after 5 seconds, and the phone tab's two setup reads after 30. The second
participant's level reads already had a 5-second cap. Known limit: a page frozen so hard that
every protocol call stalls can still hang the phone tab's setup and some cleanup calls; the
25-minute test limit then ends it, as before. A step that times out is a failed run, as any step that cannot be performed
already was. The call-first order then re-runs in full (3 runs); the capture-first result above
stands. Because the two orders run in separate processes, the "3 of 3 in both orders" verdict is
read from the two sets of progress lines, not from the proof's own verdict test.

**Call-first attempts, 2026-11-18 to 2026-11-19: a test defect, found, fixed; none of the
attempts measured call against capture.** With the step limits in place, four attempts ran:

- two stopped before any call: connecting to the phone's browser timed out at 30 seconds, twice,
  while the browser was handing over its tabs; restarting the browser on the phone cleared it.
- one stopped before any call: the test server answered every call-pass request with a server
  error (3 of 3), because another branch's deploy had replaced the server's shared function code
  (the run's own check reported "results untrusted"; the capture-first passes of 2026-11-18 ran
  under the same warning). The branch was rebased onto main (nothing pushed) and call-pass
  redeployed; the function test then passed 11 of 11 and the check read "match".
- one joined the call on both sides (2 joins) and stopped when starting capture: the test waited
  for the chat-id box, which the development call page shows only while it is not in a call. The
  same wait, then without a limit, is what hung call-first run 1 of 2026-11-18 for 25 minutes. The
  test now fills the box only when it is shown.

Caveat on the capture-first result above: it ran while the server's shared function code came
from another branch. Capture's own requests were answered and its transcripts were complete, but
which functions that other code affected was not checked, so the founder decides whether
capture-first is re-run on matching code.

All four are void by the founder's ruling for this order (2026-11-19: a failure of the test or the
test server before call and capture run together is no measurement). The call-first order re-runs
in full on the fixed test.

**Decision Criteria 1 passed, 2026-11-19: 3 of 3 in both orders, on matching server code.** Both
orders ran on the fixed test (commit `2ea148c62`), with the test server's functions matching the
branch ("match: 165 files") after the rebase and the redeploy of call-pass, each under its own
temporary configuration on port 5700 (deleted after the runs), the development machine kept
awake and unlocked, its speakers at 50. Read about every 3 seconds: Chrome in front, the phone
awake, Wi-Fi the default network, no VPN network, the development machine unlocked, in all 238
reads of the call-first set (02:08:38 to 02:21:29 UTC) and all 227 of the capture-first set
(02:21:49 to 02:34:03 UTC). Each run is scored on transcript rows from its own capture room; the
"word errors" figures are left out, as before.

| Order | Run | Result | Min meter | Quiet zeros / unread | Script words found |
|---|---|---|---|---|---|
| call first | 1 | PASS | 3 | 0 / 0 | **111 of 111 (100%)**, 13 rows, 587 words |
| call first | 2 | PASS | 4 | 0 / 0 | **111 of 111 (100%)**, 14 rows, 642 words |
| call first | 3 | PASS | 5 | 0 / 0 | **111 of 111 (100%)**, 14 rows, 635 words |
| capture first | 1 | PASS | 5 | 0 / 0 | **111 of 111 (100%)**, 16 rows, 743 words |
| capture first | 2 | PASS | 4 | 0 / 0 | **111 of 111 (100%)**, 16 rows, 735 words |
| capture first | 3 | PASS | 4 | 0 / 0 | **111 of 111 (100%)**, 16 rows, 727 words |

Traffic: call first 6 joins, 21.61 participant-minutes, 3 transcripts; capture first 6 joins, 19.96
participant-minutes, 3 transcripts; both test users deleted each time. Phone tab errors: none in
the capture-first set; three in the call-first set, all from capture's own requests and none
failing a run ("slice 13 failed: signal timed out"; "ending your capture got no response ...
timed out after 15000ms"; "end capture failed: The server did not respond"). Ending capture on
the phone has timed out before (2026-11-17), so it is carried to step two as a finding, not a
fail. The capture-first re-run replaces the capture-first set of 2026-11-18, which ran on the
other branch's shared code; that set passed too.

What this shows, and its limits. On this Android phone in Chrome, with a call connected, capture
kept hearing and transcribing the whole spoken script in 6 of 6 three-minute runs, in both
orders, and leaving the call neither ended nor silenced it (capture first). It is measured under
the amended meter check, which was changed after seeing data, so it is weaker evidence than a pass
under the original check would have been. One phone, one browser, one room, a looped synthetic
voice from a speaker; iPhone Safari is unmeasured. Decision Criteria 3 and 4 have not been run.

**Browser proof with founder decision B's cases, 2026-11-20: 17 of 17 passed (run 5).**
`e2e/p1688-calls.spec.ts` with `P1688_LIVE=1` and the run's functions check required, desktop
Chromium against the real engine on TEST, commit `3302c5cb9`: all 17 cases (1 to 15, S1, S2) passed
in 13.2 minutes, none retried, "FUNCTIONS: trusted (start match, end match)". S1, A muted in the
call: 5 whole slices sent, 5 stored, holding every distinct word of the script (77; repeats and order
not checked), none refused; B's inbound energy
while A was muted under 5% of the unmuted rate in every one of 312 windows (largest reported 0.00%). S2, capture first: before the
call 6 slices sent and 6 stored, in the call 5 and 5, after leaving it 5 and 5, each phase's stored lines together holding every
distinct word of the script (77; repeats and order not checked). Traffic is in "Cost Budget".

The four runs before it, the same day. Run 1: recording uploads were refused by the storage
buckets' allowed-origin lists, which lacked the worktree ports, and the test server's functions did
not match the branch; the functions were redeployed from the branch, and the slot origins added to
both buckets' lists (the first change went to the wrong bucket, the second fixed it; the audio
bucket has no checked-in list, filed as a follow-up). Run 2: case 8 still failed, the first change
having gone to the bucket that does not hold room audio. Run 3: cases 1 to 10 passed on matching
functions. Case 11 then failed once in four isolated or paired runs with nothing recorded (known
limit 19). Run 4: 14 passed, case 15 failed, 2 did not run: its join was refused (401) because case
14's sign-out had ended A's session on the server while the test helper kept reusing its cached
tokens; fixed by dropping the cached session on sign-out (known limit 21), then cases 14 and 15
passed together twice, and run 5 passed in full.

What this shows, and its limits. On desktop Chromium with stand-in devices, every step-one check
written as a regression test passes against the real engine and the real capture path, including
that audio from a muted stretch and from a call is transcribed and stored (read after each stretch,
not timed while it runs, known limit 22). Still open: two people on different networks,
and Decision Criteria 3 (transcript quality), both on the phone session. The founder settled the
other two on 2026-11-23: signing out counts for case 15, and text transcribed and stored after the stretch, not live, meets the
transcript criteria (known limit 22). Criteria 4 and the unplug choice are
carried to P1711 (on main).

**Decision Criteria 3 passed, 2026-11-23, on the phone.** `e2e/p1688-android.spec.ts`, test
"Criteria 3: the same script once with a call on and once with it off", on the Android phone (Samsung, Android 17, Chrome 158) over USB, at commit
`4648fa121` plus the tab change below, with the test server's functions matching the branch
("trusted"). This machine read the spoken script (111 words) aloud through its speakers at volume
50, once with the call connected and once without; the phone's capture transcribed each.

| Call | Word errors vs the script | Script words found | Transcript |
|---|---|---|---|
| off | **8** | 111 of 111 (100%) | 3 rows, 119 words |
| on | **11** | 104 of 111 (94%) | 3 rows, 109 words |

Pass rule: call off at most 15, and call on at most call off + 5. `8 <= 15` and
`11 <= 8 + 5 = 13`: **PASS**. Traffic: `2` pass requests, `2` joins, `1.69` participant-minutes, `2`
transcripts, both test users deleted; no errors in the phone tab. Read about every 3 seconds during the run
(07:59:22 to 08:02:42 UTC, 64 reads): Chrome in front on the phone, the phone awake, this machine on
Wi-Fi, in all 64. The phone's own default network was Wi-Fi during this run.

The first attempt that morning was void, not a measurement: the phone never drew the tab the test
had opened, so a click waited for it until the step's limit. Chrome 158 on Android keeps a tab opened
over the debugging connection off screen: it reports itself visible but draws 0 animation frames a
second, and no way of bringing it to the front worked. A tab already on screen, navigated over the
same connection, draws about 61 a second. So the phone proof now takes over the tab already on the
test address when there is one, checks that it draws (at least 10 animation frames in 1 s, or the
run stops with an instruction to open the address on the phone and leave it in front), and at the
end moves a taken-over tab to an idle page (accepting any leave-page dialog) instead of closing it.
Known limit: the tab diagnosis (`P1688_ANDROID_TABS=1`) opens its own tabs over the debugging
connection, so on Chrome 158 it cannot run; it is not needed again for this step.

What this shows, and its limits. With a call connected, capture on this phone transcribed a read
script with 3 more word errors than without one, inside the 5 the criterion allows. One phone, one
run each way, one room, a synthetic voice from a speaker at a fixed distance; iPhone Safari is
unmeasured.

Known limits of the two-network check's test code (`e2e/p1688-android.spec.ts`, test "Networks",
review rounds 2026-11-23). Each of these fails closed (NOT MEASURED), never as a pass, except where
said. (1) A call path through a relay, a server-reflexive address with no base address, or an mDNS
name cannot be matched to an interface, so the run reads NOT MEASURED. (2) A Mac whose output
volume reads `missing value` (some external speakers) reads NOT MEASURED; this Mac reads a number.
(3) The phone's own output volume and audio route are not read: "the phone hears" means sound
energy arrives and the call's audio element plays unmuted, not that the phone's speaker was loud
enough for a person. The test's PASS therefore says "in the browsers", and the criterion is ticked only
with the founder's report that the phone played B's tone in part 1. (4) Chrome in front is checked as the app before
the joins, at the start, middle and end of part 1, in the speech window and at the end, and the test's tab is checked to
draw frames when it is taken over and watched for drawing gaps from part 1 to the end of part 2 (a gap of 1 s or more is NOT MEASURED). (5) The call path is
read at the start, the middle of part 1, the middle of the speech window and the end; a switch away
and back between two of those reads is not seen. (6) "Sees" needs 2 new frames a second shown in each half by its
measured length (at least 12 per half), a picture that is not near black at the middle and the end,
and a 16 x 16 image that changes within each half: a floor for "the picture
moves", not a quality bar. A camera aimed at a perfectly still scene passes only through sensor noise. (7) If the test process is killed hard, the speech loop on
this Mac can keep running until it is stopped by hand (`pkill -x say`). (8) "This machine hears"
checks that the speech process ran and that the received sound is at least twice the room's own and
above the floor; it does not recognise the words, so a loud nearby voice during the speech window
could pass it. This machine's energy must clear the hearing floor (in proportion to each part's length) and twice the room in each 3 s part of the speech, and the phone's energy from B must clear the proportional floor in each 3 s part of part 1, not only over the whole window. The phone's playback (its audio element playing, no sound-blocked notice) is read at the end of part 1, while B's sound is what it plays. The speech loop stops at its first failed pass and its error is printed. In each direction, under 20% of the window's received audio may be made up by the decoder for lost packets (`concealedSamples` over `totalSamplesReceived`; for the speech, near-silent filler, `silentConcealedSamples`, is left out because the call sends nothing in a speech pause, while B's tone never pauses so all of it counts), and under 20% of its audio packets may be lost (`packetsLost` over packets received plus lost; this also catches a run of lost packets, whose filler fades to near-silence and so drops out of the first count, while a pause sends no packets and is not loss): speech chopped by loss fails, whatever its energy. An interval in which no packet arrived at all counts as fully lost. Both limits also hold in each 3 s part (on the speech side, packet loss counts in a part only from `25` packets, half a second of speech, or from `5` lost, since a part that is mostly pause carries few), so a dropout of a part's length cannot hide in the whole window. Each picture must be frozen (the browser's `totalFreezesDuration`) for under 20% of part 1's measured length; since the browser adds a freeze only when the next frame arrives, each tile must also show, and its receiver decode, a new frame in the second after part 1, and the freeze totals are read after that second. The speech window applies part 1's picture rules in each of its 6 s halves: frames decoded and shown on both pages, each image lit and changing, frozen for under 20% of the window, and a new frame decoded and shown in the second after it, so the pictures still move while the phone is heard. Each 3 s speech part must also carry at least 1 s of the phone's voice (`50` packets of 20 ms; a paused Opus stream sends about 7). A freeze that straddles either edge of a window (begun before it, or still running past its end and over in the second after) is charged in full against that window's allowance; the frozen seconds are printed. The phone tab's longest gap between animation frames, watched from the start of part 1 to the end of part 2, must stay under 1 s, or the run is NOT MEASURED: Chrome stops drawing when it leaves the screen, so a brief switch to another app between the six foreground reads shows there. This machine's console and page errors count from the creation of its page, sign-in and first load included, as the phone's do. A 3 s sound part squeezed under 2 s by slow device reads gives NOT MEASURED (it never passes a call, but it can void a healthy one; the part lengths are printed, and a re-run is the remedy). Sound that leaves the sender already chopped (packets sent, carrying silence) is not distinguished from pauses in speech by these counters. The speech process is looked for in the first 3 s and again at the end of the window (up to 3 looks 300 ms apart, since the loop starts a new process for each pass of the script). The founder is present for this run and confirms that the Mac spoke the script and no one else was
talking; that report goes into the result with the test's numbers. (9) Only one phone run may be
active at a time: the leftover sweep at its start removes every organisation carrying this spec's
names, an active run's included, and purges their users in one batch. There is one phone, so this has not arisen. (10) The sign-in helper's waits
between rate-limited attempts are fixed, with no jitter (existing helpers, `e2e/helpers/test-chat.ts`
and the profile check in `e2e/helpers/test-user.ts`, shared by every e2e file that signs in; filed as
INBOX-385 against metered-services rule 4, not changed here).
(11) On this Mac the route to each selected pair's remote address is read in that address's family
and must use the Wi-Fi port, so a VPN or a more specific route to the call server is refused. On the
phone only the local address's interface is read. (12) Each energy and frame count carries its
statistics report's own timestamp (the video tile: the page's clock at the read), and each rate uses
the interval between its own two reads; the 2-a-second frame floor and the hearing floor (`0.001`
per 12 s) are scaled to each measured interval. (13) The two audio directions are proven one after the other, not at the
same moment: B is muted while the phone's microphone is measured, because the phone would otherwise
play B's tone back into its own microphone. A fault that silences one direction only while the other
is active is not seen. (14) Counters are summed over each page's open connections; a statistics
report replaced mid-window on the same path shows only as a drop (refused) or not at all. (15) "Hears" is judged in 3 s parts (both directions), so sound that
stops for most of a part fails, but a gap shorter than a part inside an otherwise heard part is not
seen.


**Two people on different networks: overnight runs 10 to 26, 2026-11-23 to 11-24. Not passed; the
criterion stays open.** The phone on mobile data with Wi-Fi off, this machine on Wi-Fi, same commands
as above (`P1688_NETWORKS=1`; runs 15 to 18 with the phone's camera only, `P1688_DIAG_ONE_CAMERA=phone`).
No run reached PASS. What they found:

1. **An app defect, fixed.** On this phone's mobile link the server's "camera published" answer came
   after 14 to 22 s (runs 10, 15, 17, 19 to 25). The call engine waits a fixed 10 s, then drops the
   camera, and the user was told "the camera could not be opened", which was false: the camera had
   opened, and the sending had failed. Fix (`src/lib/calls/use-call.ts`): after the engine's own
   publish timeout, and only after it, the camera is asked for once more with a fresh copy of the
   same track (`CAMERA_PUBLISH_ATTEMPTS = 2`); any sending failure after the camera opened now reads
   "[copy] Your camera could not be sent to the call…" (placeholder; the founder writes the copy).
   Unit tests cover the retry, the limit, other errors, a camera that ended during the wait, a leave
   during either wait, a copy that cannot be made, and a rejoin clearing the message. On the phone the retry fired and the picture reached this machine in runs 19, 20,
   22 and 24; in runs 21, 23 and 25 the link dropped the signalling connection (WS 1006, negotiation
   timed out, one full reconnect) and the app showed the "could not be sent" alert, as designed.
   Runs 20, 22 and 24 each show exactly one incoming video stream on each side, so the dropped copy
   left no second, empty publication behind. Run 19 logged the engine's "missing track resolver"
   (the dropped request's late answer); the proof counts it as an error, so a run where the first
   answer arrives late cannot PASS as written.
2. **The phone's mobile link at night, not the app.** Requests to the call server from the phone
   took a median of 4.6 to 8 s with silences up to 18 s once the call was running, while the same
   requests from this machine took about 99 ms. A control request to an unrelated public address
   stalled together with them (run 18), so the whole link stalls, not the call server. The phone's
   own traffic during a call, read from its interface counters every 2 s (run 24): about 130 to 310
   kbit/s up and 500 kbit/s down, with 0 while idle; the same link carried a 49 Mbit/s burst down.
   So the call's own load is small and the uplink is weak at this hour. The phone's encoder sent only
   its 180 px layer (the larger layer paused), and in runs 22 and 24 up to 22% of a 3 s part of B's
   sound reaching the phone was made up for lost packets, over the 20% limit.
3. **A black scene, not a black picture.** This machine decoded the phone's video in every run that
   got that far, but drew it all black (mean 0, brightest pixel 0). Read on the phone with no call,
   the front camera's own picture had a mean of 11 and a brightest pixel of 16 of 255, with no pixel
   over 30: it faced a dark room at night. A daytime run (run 4) read 147. The proof now reads the
   brightest pixel of what each camera sends (160 x 120), once inside part 1 and once after the call.
   When only the picture check fails, both readings are under 40, and the receiving tile kept decoding and showing new frames (at least 12 in
   part 1, under the freeze limit, and more after part 1), the verdict is NOT MEASURED rather than
   FAIL. An unread brightness never sets the check aside, and neither does a picture that stalled.
4. **Readouts added for the next run** (`e2e/p1688-android.spec.ts`): every incoming video stream
   and which one the tile shows; every outgoing sender's track state, layers and own picture; the
   tile's brightest pixel. Diagnosis mode also samples the sender every 2 s and adds a 15 s audio-only
   baseline.
5. **Test server functions.** From run 19 on, the run-start check found the test server's functions
   matching this branch (`[P1312] match: 169 file(s)`). Earlier that night a deploy from main
   replaced the branch's functions on the test server, which this branch's calls depend on, and they
   had to be redeployed from the branch first (filed as INBOX-390).

Run 26 (after the review fixes, at night) checked the new part-1 brightness reading, but the
phone's link collapsed before part 1 (the camera confirmed after 15 s, pings to the call server
unanswered, the phone's connection to the call dropped), so it stopped before the verdict as NOT
MEASURED. The same way of reading a camera's picture on this phone read real pixels earlier (16 at
night, 147 in daylight), so the reading itself works on the phone.

**Daylight runs 30 to 33, 2026-11-24 morning** (phone on mobile data with Wi-Fi off, this machine on
Wi-Fi, a lit scene: the phone's own picture grey 152, against 16 at night).
- Run 30 (both cameras): the phone's link stalled from 1 s after the cameras came on (23 of 30
  requests to the call server slow or failed, the camera confirmed after 17 s, the phone's connection
  to the call dropped). NOT MEASURED. So the stall is not the night, and not the dark scene.
- Run 31 (diagnosis, the phone's camera only) and run 32 (diagnosis, this machine's camera only):
  both clean. The audio-only baseline answered every request (median about 0.5 s), and once the
  camera ran every request from the phone answered in a median of about 0.1 s, the camera was
  confirmed in 0.1 s (run 31), and the phone received a 640 px picture at about 0.6 Mbit/s (run 32).
  So each direction works on this link by itself.
- Run 33 (both cameras): **both sides see and hear each other, and every quality measure passes**:
  sound made up for lost packets 0.0% on the phone and 0.3% on this machine (limit 20%), longest
  freeze 0.43 s, both pictures moving and lit (brightest 175 and 117), speech heard (energy 6.8). It
  reads FAIL only for one error line: the engine's "missing track resolver", because the phone's
  first camera answer again came after 15 s and the retry sent the picture. This is the known
  limit below.
- Run 34 (both cameras, after the founder's decision below): **PASS.** Both sides see and hear each
  other: frames decoded and shown on both sides (241 and 238 in part 1, 640 px and 480 px), freeze
  0.00 s on both, sound made up for lost packets 0.0% on the phone and 0.1% on this machine, speech
  heard on this machine (energy 4.69), lit pictures (brightest 191 and 117). Errors counted: 0; the
  phone asked for its camera twice and its one late answer was set aside. The phone's page received
  this machine's tone (energy 0.0525); its loudspeaker is not read, as in every other criterion.
- An open pattern, not explained: in every two-camera run that got as far as the cameras (night and
  day), the phone's link stalled from about 1 s after both cameras were pressed, before any of its
  video could flow (runs 30, 33 and 34 in daylight: the camera confirmed after 14.5 to 17 s); in
  both one-camera runs it did not. Two one-camera runs are a small sample. Every timing here is
  read inside the phone's page, so a page that stopped running for those seconds would look the
  same as a stalled link; the control request does not tell them apart either.
  Step two should measure a call where the second camera is turned on a few seconds after the first.

**Known limits added with these runs** (recorded, not fixed):
- A run whose first camera answer arrives late logs the engine's "missing track resolver". **Founder
  decision 2026-11-24, after run 33:** that note alone does not fail the two-network proof when the
  same page asked for its camera again after the press (it sent more camera requests than there are
  such notes) and both sides see and hear each other. Any other error, an unread request count, or
  more notes than extra requests still fails (`lateAnswersExcused` in `e2e/helpers/p1688-proof.ts`,
  tested in `src/tests/p1688-late-answer.test.ts`; the run prints both counts). The count is of
  camera requests of any cause, so a full reconnect that publishes the camera again also counts as
  asking again. The note names no track kind, so a late answer to a microphone request would be set aside
  too when the camera was asked for again; the proof still requires both sides to hear, so a
  microphone that never arrived still fails. A note with no id, or broken by a carriage return or
  a trailing newline, is counted (the engine prints one line with the id, as in runs 33 and 34).
- The proof page's camera button stays busy for up to 20 s (two waits of 10 s) with no message while
  the retry runs. The proof page is not the product surface; the room's call bar (step two) owns it.
- The diagnosis readouts each have a time bound; on a stalled phone they can come back "unread",
  which is reported as such and never counts for or against the verdict.

**What would settle the criterion:** the same run in daylight, or with the room lit and the phone's
front camera facing something lit, at a time when the phone's mobile link is not stalling (the
signalling line in the output shows it: the phone's request median should be near this machine's).
The run then reads PASS, or a FAIL that is the app's.

## Carried to step two

Findings from the spec review that hold against the code and belong to the call in the room. Step
two's spec starts from these and from the proof's results.

- **"A call is on" needs a source.** The chat's realtime connection is one per person and carries
  only message and member-state changes; nothing records that a call is running. Step two names an
  authoritative source, how a late-opened room learns the state, and how a crashed tab's state
  clears, without polling.
- **Dictation and voice notes** in the composer open their own microphone on the same screen.
- **Leaving authority behind:** removal from the chat, a block, sign-out elsewhere or the switch
  going off must take a connected person out of the call.
- **Unattended calls:** two idle people spend minutes indefinitely; a size limit must be enforced
  by the server. The development page's two limits (30 minutes, 2 minutes hidden) are browser
  timers, and a tab the browser has frozen or suspended does not run them, so the duration limit
  needs a server side too (step-one review, 2026-11-17).
- **The call panel's controls:** "ask for the microphone again" shows no in-progress state, Leave
  is a filled primary button beside the transcript bar's own primary, and the camera control does
  nothing when pressed while the call is reconnecting (step-one review, 2026-11-17). Settled with
  the panel's design.
- **Mute while a lost microphone is being replaced.** Not reachable on the development page (the
  mute control is not shown while the microphone is lost), but open in the call logic: when the
  replacement goes out as a plain track, the engine waits on its own reconnect state and then
  switches that track on as it wraps it, so a Mute pressed in that wait can go out live until the
  publish settles; and the call logic writes the choice to the replacement only after the engine
  has answered. Step two either keeps mute unavailable during a replacement or always hands the
  engine an already-wrapped track and writes silence before waiting on the engine (step-one
  review, 2026-11-17; the engine behaviour was read in the client's source, version 2.23.0).
- **The transcript bar** sits above the page at a fixed layer; the call panel must not cover it,
  checked at 375 and 320 pixels.
- **The live site's headers:** the camera is forbidden today and no call host is allowed; whether
  remote video needs a media rule is unverified. Checked on a preview with production headers,
  with "no report at the site's policy-report address during a two-person video call" as the
  observation.
- **Privacy before anyone but the founder is in a call:** the processor named in the policy, plus
  region, what the engine retains, and what a caller is told.
- **The allowance:** account-wide protection, and the paid tier, before calls open.
- **Own server on cloud credits:** costed, not assumed.
- `[FOUNDER DECISION]` Other callers' voices can reach a microphone that is being transcribed. The
  consent rule (decisions.md 2026-10-02 [product], P1388) rests on a visible clip-on microphone,
  which a remote caller cannot see. Recommended: the call panel shows everyone when anyone in the
  call is transcribing. Criteria 4 measures how much actually bleeds.
- `[FOUNDER DECISION]` An unplugged microphone with a call and capture both running. Capture
  tries the default input once and carries on, saying it switched; the call says the microphone
  is lost and waits for a press. The unplug criterion in this spec says "neither reopens it
  without the person asking". Either capture stops trying the default input while a call is
  running, or the criterion is restated to what capture does; there is no test of the two
  together yet.
- `[FOUNDER DECISION]` Metered-services rule 3 says a hidden tab makes no requests. A call must
  stay connected while its tab is hidden. This needs a stated exception, with what a hidden tab may
  and may not do.
- `[FOUNDER DECISION]` Copy for every call label and message; who may turn calls on for a chat;
  whether P876 is closed as superseded; and whether online tables (which reverse "online events
  run a fishbowl with no breakouts", decisions.md 2026-09-28 [product]) go ahead.

## Open Questions

Open, for the founder:

1. The spend on the shared TEST transcription key (the `[FOUNDER DECISION]` under the Cost Budget).
2. The `[FOUNDER DECISION]` items in the section above.

Answered by the founder on 2026-11-23 (from browser proof run 5, detail under "Proof results so far"):

1. Case 15: signing out counts as abandoning a capture start and leaving the call; the criterion is
   reworded to say so, and no separate way to cancel a start during a call is needed.
2. The two transcript criteria: "keeps arriving" means the muted and in-call stretches are
   transcribed and stored (shown: every whole slice scored in each stretch stored, and those slices together holding all 77
   distinct words of the looped script); the text need not appear while the stretch is still going on
   (known limit 22 stays recorded).

Answered by the founder on 2026-11-16 (historical):

1. The engine account exists (created by the founder).
2. No iPhone is on hand; Android only. The iPhone cells of Decision Criteria 1 stay unrun, the
   proof passes or fails on Android and desktop, and step two is specified for those two until
   someone runs the iPhone cells. Until then no call is offered to an iPhone.

## Related

- P1709 (rejected 2026-11-23) is superseded by this spec: a one-to-one invitation is just the call link into a Clarity room; preparation and registration are optional and come after the call, not before it.
