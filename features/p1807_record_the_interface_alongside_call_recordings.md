---
status: week
type: story
rank: 394
workstream: live
created_date: '2026-12-09'
tags: [recording, calls, replay, demo]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: fc8ff699be69dee2f023a451d361e9aabbe288e937561c18aa915b4946f48942
spec_review_vendors: [gemini, openrouter]
---

# P1807: Record what each person saw in the chat panel, alongside a call recording, so a call can be shown working

## Problem

**Situation:** P1799 records each person's camera and microphone during a call, at studio quality, and combines
them into one file. It records nothing of the app itself. Much of what happens in a call is saved with timestamps
in the database (chat messages, listening rounds, checks and declines, clarify threads, points), but the moments in
between are not: a slider being dragged, a card opening and closing, a request on screen before anyone answers.
Nothing saves what each person's screen looked like.

**Complication:** The founder records calls to show how Clarity works. Faces and voices alone cannot show it. A
viewer has to see the listening request, the accept, the cards, the slider, the session history and the points
appear, and later who did each thing. Editing can arrange that afterwards only if it was recorded at the time.

**Question:** What do we record of the interface during a recorded call, in what form, so it can be replayed and
edited into a demo next to the people's video?

> Founder framing, verbatim: "The reason why I record it is to showcase how it works. And I can only showcase if I
> can show what happens. And I can show only what happens if people see what happens." · "the request, accept
> request, showing of the cards, the slider, the session history, the points, clicking on clarify, the creation of
> points, and also seeing in the future also seeing who it is" · "I know that some things can be done with editing
> and post-processing but if we don't record the data then we cannot even do that right. So we need to record the
> data and I don't know in which format is best to record." · "the right side basically, the chat" ·
> "it's the spec that we do right after" (after P1799).

## Appetite

- **Blast radius: medium.** Adds a second recorder on each recording desktop (of the chat panel's page structure,
  not the camera) and a replay page. The call itself is untouched; the recorder runs only while a P1799 recording
  runs.
- **Reversibility: high.** Switchable off; recordings expire with their P1799 recording.
- **Decision density: a few** (marked below).

## Solution

**Record the chat panel as data, per device, on P1799's clock.** While a P1799 recording runs, each recording
desktop also records **the call's chat panel as a DOM recording**: a snapshot of the panel's page structure and
styles, then every change to it (elements added, removed or changed, scrolls, the pointer and clicks), each with its
time. This is what session-replay tools record. It replays as the panel looked to that person, sharp at any size, at
kilobytes to a few MB per hour rather than gigabytes.

1. **What is recorded.** The call's chat panel only, the area the founder named ("the right side basically, the
   chat"): its messages, cards, listening requests and accepts, slider, session history, points and clarify. Nothing
   outside it: the chat list, other chats, notifications and the account menu stay off the recording, because every
   person present can open the replay (P1799's download rule), and those areas carry other conversations and the
   person's email. [FOUNDER DECISION: confirm the chat panel only. A wider area would need its own masking rules.]
   Inside the panel, the call's video tiles, any `<video>`, `<audio>` and `<canvas>` are blocked: the replay shows a
   placeholder box there, and the faces come from P1799's video. Each recording device's panel is recorded
   separately and named like its P1799 tile (person, plus device label when one person has two). Phones record
   nothing in Part 1, as in P1799.
2. **Masking.** Every typed value is masked until it is sent: drafts of messages, clarify text and points never
   appear in the recording; the same text appears once it is sent and shown in the panel. Any element showing a link
   with an access token (an invite, a letter or agreement link) is blocked. [FOUNDER DECISION: anything else to hide.]
   A session whose first page load carried a link token records nothing for the life of the tab: the flag is latched
   at boot, the same way `src/lib/sentry-replay-guard.ts` decides it (P1515, P1692), so a token removed from the
   address later still counts.
3. **Snapshots and spans.** A full snapshot is taken at the start and again every 60 s, so scrubbing anywhere, or a
   lost segment, costs at most 60 s of replay. One `ui` span per page load, like P1799's sound recorder: a reload
   starts a new span with a fresh snapshot, and the panel before the reload is lost back to its last snapshot.
   Stylesheets and fonts are captured into the snapshot so an old replay keeps its old look after the app's styles
   change; images are kept by address (avatars stay at their stored address). Size is measured with these settings.
4. **Timing.** Each event's local time is moved onto the server's clock with P1799's offset in force at that moment
   (P1799 §9), and event times are kept non-decreasing (an offset update never makes an event go back). The replay
   lines events up against the combined video using the server time of the combined video's first frame, which the
   combine job must record on the recording row; if P1799 has not added it, this spec adds it.
5. **Storage and upload.** Events are cut into 30 s segments, compressed, written to P1799's segment store under a
   new track `ui`, and uploaded through P1799's video upload queue under the same pacing caps (during the call only on
   a good, fast uplink; after the call at full speed). Queue order: first segments of any span (they carry the
   headers, P1799 §4), then `ui` segments, then the remaining picture and sound segments. A `ui` segment waits for any
   segment already being sent to finish; nothing is cut short for it. A `ui` segment is sent in one piece. P1799's
   finish report includes the `ui` counts, but P1799's combine does not wait for them.
6. **Edit markers from what is already saved.** For the recording's time window, the server lists that chat's saved
   events (messages, listening rounds, checks, declines, clarify threads, points) with their times. These become
   markers ("listening request", "accepted", "point created") to jump to. Nothing new is stored for them.
7. **Replay.** Opened from P1799's download list on the chat's call line ("Replay"), for the same people P1799's
   downloads are open to. The combined video on one side, one recording device's panel on the other (a switch lists
   the devices by tile name), one timeline with the markers, play and scrub in sync. Outside a device's `ui` spans
   (not yet joined, left, reloading, on a phone) the panel side shows "<name>'s screen was not recorded here"
   [FOUNDER DECISION: copy] rather than a frozen frame. The download signer signs all of one device's `ui` objects
   in one call.
8. **Cost to the laptop.** The recorder library is loaded only when this device starts recording, never in the app
   shell (the P1749 rule for the call engine). Pointer moves are sampled, and bursts of changes are throttled. While
   the page recorder runs, Sentry Replay's own buffer, which already runs on every page (on-error sampling at 1.0,
   `src/main.tsx`), is paused if its API allows (UNVERIFIED); if not, both run in the CPU measurement below.
9. **Recorder library.** [FOUNDER DECISION: add `rrweb` as a direct dependency (an install, so yours to approve).
   The app already ships it inside Sentry Replay, but that copy records into Sentry under Sentry's quota with all text
   masked, so it cannot serve here; whether its internals are reusable is UNVERIFIED and is not relied on.]
10. **Later, as its own spec:** render a chosen device's panel replay next to the faces into one publishable MP4 in
    the combine job, after the founder has used the replay on real calls and chosen the layout.

## Invariants

- **Never published without releases.** Nothing from this recording is posted anywhere until the people in it have
  given the release in P1022 (decisions.md ruling citing P1022 as the prerequisite for any recording).
- **Recorded only while the P1799 recording runs, and told by its notices.** No page recording outside a P1799
  recording; the existing notices and indicator cover it, with their wording extended to say the chat panel is
  recorded.
- **Private like the video.** Same bucket, same signed links, same 90-day expiry, same starter-only delete as P1799.
  No public URL.
- **The call never waits on it.** Its segments use P1799's video queue and pacing; nothing here is sent on the audio
  path or ahead of the call.
- **Nothing outside the chat panel, and no unsent typing, is recorded.**
- **Link-token sessions are never recorded** (P1515, P1692).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The page recorder costs CPU on a laptop already encoding the call and a 1080p recording | MITIGATE | Load only when recording, sample pointer moves, throttle bursts, pause Sentry Replay's buffer; the CPU AC below measures it |
| Text people did not mean to publish ends up in a recording | MITIGATE | Panel only, unsent typing masked, token links blocked; P1022 release before any publishing; starter can delete |
| An old replay renders oddly after the app's styles change | MITIGATE | Styles and fonts captured in the snapshot (Solution §3) |
| Recording size larger than estimated | MITIGATE | Measured per person-hour in /dev with the §3 settings; budget numbers below are UNVERIFIED until then |
| P1799 does not record the server time of the combined video's first frame | MITIGATE | This spec adds it if P1799 has not (Solution §4) |

**Non-Goals**
- Do NOT record screen pixels (no screen-share capture, no canvas of the page) for this.
- Do NOT record outside the chat panel, on phones in Part 1, or outside a P1799 recording.
- Do NOT render the replay into a video here (Solution §10, its own spec).
- Do NOT publish anywhere (P1022).
- Do NOT change Session History; its shape is P1797's.
- Do NOT add new database rows for the edit markers: they are read from what is already saved.
- Do NOT use Sentry Replay to store these recordings.

## Acceptance Criteria

Measurement rules as in P1799 (zero console and page errors in every browser proof).

- [ ] In a two-person desktop recorded call, the replay shows each device's chat panel as it looked to that person,
      including a listening request, its accept, a card opening and the slider moving; the call's video tiles show as
      placeholders
- [ ] Nothing outside the chat panel appears in the replay: a message arriving in another chat during the call, and
      the account menu opened during the call, are absent
- [ ] A message typed and then deleted without sending never appears in the replay; the same text sent appears once
      sent
- [ ] A tab whose first load carried a link token records nothing for the rest of its life, even after the token
      has left the address
- [ ] Sync: a scripted click whose effect makes the app's own sound (P1799's recording carries it) lines up within
      200 ms between the panel replay and the combined video, at the start and again after 30 minutes, on the two
      laptops with clocks 2 s apart from P1799's AC
- [ ] The replay's timeline shows markers for the chat's saved events in the recording window, and clicking one
      jumps both the video and the panel there
- [ ] Reloading a recording device mid-recording shows the not-recorded message for the gap and resumes the panel
      after the reload
- [ ] Only people present while it recorded can open the replay; after the starter deletes the recording or after
      expiry, the replay is gone with it
- [ ] With uplink throttled to 2 Mbit/s, `ui` segments send nothing during the call, the call's audio has no dropout
      longer than 1 s, and everything uploads after leaving (P1799's measurement rules)
- [ ] CPU: with Chromium's CPU throttled 4x and a scripted 2-minute run of panel actions, the call's median sent
      frame rate with the page recorder on is within 1 fps of the same run with it off
- [ ] The recorder library is absent from the app shell's first load (it loads only when recording starts)
- [ ] Measured size per person-hour is recorded in this spec, and the Cost Budget is updated with it

## Cost Budget

Prices from `docs/technical/metered-services.md` (GCS and Cloud Run rows carry their own provenance caveat; re-read
the pages before relying on them). Page recording size per person-hour is UNVERIFIED: assumed 5 MB compressed until
measured in /dev. Volume as in P1799: 10 recorded hours a month, 2 people, and assumed 5 replay opens a month.

| Measure | Per recorded hour (2 people) | Per month (10 h) | Per test run |
|---|---|---|---|
| Bytes stored | 5 MB x 2 = 10 MB | 100 MB new; steady state over 90 days 3 x 100 = 300 MB | 2 min: under 1 MB |
| Storage cost | 0.01 GB x $0.020 = $0.0002 a month | 0.3 GB x $0.020 = $0.006 a month | 0 |
| Upload writes (Class A) | one object per 30 s per device: 120 x 2 = 240; counted as 2 operations each (start and send): 480 x $0.05/1,000 = $0.024 | 4,800 = $0.24 | about 16 |
| Signing (edge calls) | 240 uploads, plus 1 per device per replay open | 2,400 + 5 x 2 = 2,410 a month, added to P1799's 14,400, against the plan's 500,000 | about 10 |
| Replay reads (Class B) | 240 objects per replay open of a 1-hour recording | 5 x 240 = 1,200 x $0.004/10,000 = $0.0005 | 0 |
| Replay egress | panel: 10 MB per open; the combined video is P1799's download, $0.22 per full view | panel 5 x 10 MB = 50 MB x $0.12/GB = $0.006; video views are P1799's line | 0 |
| Edit markers | one read of saved rows per replay open | 5 | a few |
| LiveKit | 0 added | 0 | 0 |

1. **Fits the plan limit today?** Yes: about $0.25 a month at 10 hours (writes $0.24, storage $0.006, panel egress
   $0.006, reads under $0.001). Edge calls stay far below the plan's limit.
2. **Fits at 10x?** Yes: writes 48,000 x $0.05/1,000 = $2.40, storage 3 GB x $0.020 = $0.06, egress and reads under
   $0.10; about $2.60 a month.
3. **Upgrade:** none; billed as used with P1799's bucket.

## Alternatives Considered

- **Record the screen or the chat panel as a video.** Rejected: a third video encoder on a laptop already encoding
  the call and a 1080p recording, a browser share prompt each time, gigabytes more to upload, and one fixed view at
  one window size that cannot be re-cropped or masked afterwards.
- **Log only meaning-level events (request sent, accepted, slider at 60) and redraw the interface from them.**
  Kept as the edit markers (Solution §6), rejected as the only record: every component would need a replay mode,
  and a replay would draw today's interface, not the one that was on screen when it was recorded.
- **Record the whole app page.** Rejected as the default: it would show other chats, notifications and the
  person's email to everyone present in the call.
- **Sentry Replay.** Rejected: stored by Sentry under its monthly quota, masks all text, and is not ours to export.

## Pre-deploy Checklist

- [ ] `rrweb` (or the chosen recorder) approved and added
- [ ] The upload and download signers accept the `ui` track (P1799's signers, redeployed)
- [ ] Privacy policy and the recording notices say the chat panel is recorded, in founder-approved wording

## Related

- P1799 (studio recording; this builds on its clock, store, queue, signers, retention and call line)
- P1022 (release needed before publishing anything)
- P1797 (Session History shape)
- P1515, P1692 (link-token sessions never recorded)
- P1749 (heavy libraries load only when needed, never in the app shell)
