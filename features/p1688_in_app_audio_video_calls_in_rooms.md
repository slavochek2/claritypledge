---
status: in-progress
type: story
rank: 341
created_date: '2026-11-16'
tags:
  - calls
  - video
  - chat
  - live
disclosure: public
delivery_stage: dev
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

Ticked on 2026-11-17 only where an automated assertion proves every clause (the one exception,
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
- [ ] Turning the microphone off and on is seen and heard by the others; with it off, that
      person's transcript keeps arriving.
      Proven: seen and heard (browser proof test 4: the mute mark, inbound energy under 5% of the
      unmuted growth while muted, growth again after unmute). Open: no test runs capture while the
      call is muted and checks that the transcript still arrives; unit tests show only that muting
      never touches capture's own copy of the track.
- [ ] Turning the camera on asks for the camera once; turning it off, or leaving, releases the
      camera (every video track has ended, so the browser's camera indicator goes off), and the
      others see the avatar and name.
      Proven: asked once (unit); off and Leave end every video track (browser proof test 5, unit);
      the others see the avatar (test 5). Open: no test checks that the name is shown.
- [ ] Capture first, then join and leave the call: the level meter keeps moving and the transcript
      keeps arriving (desktop Chrome, automated with stand-in devices).
      Proven: the meter moves before, during and after the call, and capture still holds a live
      microphone track after the call is left (browser proof test 8). Open: nothing asserts the
      transcript itself (text or a stored row); the stand-in voice is a tone.
- [ ] Pausing capture during a call does not mute the person in the call.
      Open: no test pauses capture during a call.
- [ ] Refusing the microphone shows a message and leaves a running capture untouched.
      Proven: the refusal shows its message (unit, page test). Open: no test refuses the
      microphone while capture is running.
- [ ] Signing out ends the call and releases the camera and the microphone.
      Proven: signing out ends the call, ends the microphone track and disconnects (unit). Open:
      not asserted with the camera on (it shares the Leave path, which is tested with the camera
      on).
- [ ] Two people on different networks (Wi-Fi and mobile data) hear and see each other.
      Open: not run (needs two networks and a second device).
- [ ] Decision Criteria 1 and 3 are run and their results are written into this spec
      (Criteria 4 is carried to P1711 by name, below).
      Proven: criteria 1 passed 3 of 3 in both orders on 2026-11-19 (see "Proof results so far").
      Open: criteria 3 (transcript quality) has not been run.
- [ ] Starting capture during a call and abandoning the start, then leaving the call, leaves no
      microphone open.
      Open: no test runs this sequence end to end; its parts are tested separately (an abandoned
      capture start, a call left while its microphone is opening).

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
| The free allowance is one hard cap across every free project on the account, so test calls and any later live calls spend the same 5,000 minutes | ACCEPT | Step one is the founder's testing only; the budget below counts it. Step two decides the paid tier before calls open to anyone |
| iPhone silences the microphone when the page is hidden | ACCEPT | Known and unfixable for a web page (decisions.md 2026-10-02 [technical], "Browser audio capture fails by writing silence"). Runs keep the page in front; step two designs the notice |
| No iPhone is on hand (founder, 2026-11-16), so iPhone behaviour stays unmeasured | DEFER | Unblocked by anyone running the iPhone cells of Decision Criteria 1. Until then step two offers no call on an iPhone |
| A service worker left on the phone's development address blocks the engine's connection | MITIGATE | Confirm none is registered there before the phone runs |
| The engine's client changes often and has open iPhone audio issues | MITIGATE | Exact version pins |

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
| Service unit | `1 participant-minute per person per minute`, visible or hidden | `60 per person` | Default automated runs (unit tests, the function test): `0`. The opt-in browser proof, measured over two runs, per run: `20 joins`, `1.2 to 1.3 participant-minutes` counted from "in call" to Leave; with about 4 s of joining per person, `1.3 + 20 x 4 s = about 2.6`. Re-measured on 2026-11-17 with the mute case also measuring silence: `2.15` counted, so `2.15 + 20 x 4 s = about 3.5` per run. Phone proof, once: criteria 1 `1 platform (Android) x 2 orders x 3 runs x 3 min x 2 people = 36`; criteria 3 `2 runs x 2 min x 1 person = 4`; criteria 4 `3 min x 2 = 6`; relay and two-network checks `2 x 3 min x 2 = 12`; total `58 participant-minutes` |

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
`58 min x 15 MB = about 0.9 GB` of 50 GB.

Downstream data with the amended run: `about 168 participant-minutes x 15 MB = about 2.5 GB` of
50 GB (the same 2 megabits a second assumption).

1. **Fits the plan limit today?** `monthly participant-minutes = phone proof (58) + browser proof
   runs per month x 3.5 + build-time manual testing (people x minutes, read from the account's
   usage page) + other projects on the account (same page)`, against 5,000. Fits provided that
   page shows the account is otherwise unused. Checked against the private account reading on
   2026-11-17 (Done-When 2): the verdict is confirmed.
2. **Fits at 10x?** Yes for this step: `10 x 58 = 580`, and `100 browser proof runs x 3.5 = 350`.
3. **Upgrade if a later step does not fit:** Ship plan, $50 a month, 150,000 participant-minutes.

**Rule 2:** two local timers, neither making a request: the 30-minute and hidden-page limits
above, which exist to bound engine minutes. **Rule 3:** a hidden development page leaves the call
after 2 minutes; the standing exception a live call needs is carried to step two. **Rule 4:** Done-When 3.
**Rule 6:** counted above. Tests run by default spend no engine minutes. The browser proof spends
about 3.5 per run and starts two real transcripts, so it never runs unless asked for by name.

## Pre-deploy Checklist

Nothing below runs until the proof has passed; a failed proof ships nothing to the live project.

### Secrets to provision
- [ ] The engine's key, secret and address as edge function secrets on the **test** project,
      registered in the edge-function secrets registry (P834).
- [ ] The same three on the **prod** project before this ships to main: the deploy guard refuses a
      project that lacks a secret the function reads.
- [ ] No `VITE_*` variable is added: the address reaches the browser in the pass response.

### Deploy commands
- [ ] The migration (the chat's switch column, default off, and the database function that checks
      posting rights and the switch) applied to test, then to prod with the push. It only adds;
      it carries `-- client-safe`.
- [ ] The pass function deployed to test, then to prod with the push.

### Post-deploy verification
- [ ] On the live project, a signed-in member's direct request for a pass is refused (no chat has
      the switch on). A pass being returned is a failure: turn the function off and report.
- [ ] Sentry shows no new error type from the pass function or room capture in the first 10
      minutes. Any new one is reported before anything else is done.

## Proof results so far

The latest results are last in this section, from "Decision Criteria 1, 2026-11-17" to
"Decision Criteria 1 under the amended measurement, 2026-11-18". Entries are kept as they were written, so "not yet run" in an earlier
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

None open. Answered by the founder on 2026-11-16:

1. The engine account exists (created by the founder).
2. No iPhone is on hand; Android only. The iPhone cells of Decision Criteria 1 stay unrun, the
   proof passes or fails on Android and desktop, and step two is specified for those two until
   someone runs the iPhone cells. Until then no call is offered to an iPhone.

## Related

- P1709 (rejected 2026-11-23) is superseded by this spec: a one-to-one invitation is just the call link into a Clarity room; preparation and registration are optional and come after the call, not before it.
