---
status: all-done
type: story
rank: 336
workstream: live
created_date: '2026-12-08'
tags: [recording, calls, video, upload]
disclosure: public
pipeline_ran: [create-spec, dev, dev.2, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 177bc9afea731adef09d5f4aecef685e0825a9c187f85ccb33d64b01dd2e7870
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-15
superseded_by: p1853
---

# P1799: Studio-quality recording of calls, recorded in each person's own browser

## Problem

**Situation:** Calls run on LiveKit and are open to every signed-in person (P1711, P1750). In a
call, one person can start transcription for everyone: each device records its own microphone in
30 s chunks and uploads them to our GCS audio bucket (`src/app/contexts/call-auto-transcribe.ts`,
`room-capture-*.ts`). Those chunks wait in an **in-memory** queue (`room-capture-handles.ts`
`uploadQueue`). A closed tab loses whatever has not uploaded yet. Only a small record of the
running capture is persisted (`room-capture-storage.ts`). The IndexedDB chunk store
(`src/lib/chunk-store.ts`, P566) is used only by the `/live` session page, and its keys carry no
user id. **Video is recorded nowhere,** and the call's camera is opened at 640x360 at most
(`src/lib/calls/call-config.ts`, P1711 D5), so even a copy of the call's own camera would not be
studio quality.

**Complication:** The founder wants recordings of calls they can reuse and publish, without
buying separate screen-recording software. LiveKit's own recording (Egress) is metered. The free
plan's monthly allowance is a hard cap of roughly one hour-long call (livekit.com/pricing, read
2026-12-08), and beyond it there is a paid plan plus a per-minute video fee. The founder ruled
that out: *"That's not good, so what are our options? Can we have all the quality without paying
for LiveKit?"*

**Question:** How can we record calls at studio quality at no vendor cost, without degrading the
live call?

> Founder framing, verbatim: "we can record in very good quality, right? Like Riverside does it,
> so it could be like studio recording" · "make sure that if there is a struggling connection, that
> audio is prioritized and video streaming is prioritized, and then the video upload is only if
> there is still bandwidth and finishes at the end" · "after they exit, whatever it is, we can show
> the loading bar and say, keep it open for a while."

## Appetite

- **Blast radius: high.** It adds the app's first `MediaRecorder` beside the call's camera and mic
  on every recorded call, raises the camera's capture size while recording, and adds the first
  multi-GB upload path from browsers.
- **Reversibility: medium.** The feature can be switched off. Already-uploaded recordings need the
  retention rule below.
- **Decision density: several.** See the founder decisions in Solution.

## Solution

Riverside's model: **each participant's browser records its own camera and mic locally**, at a
higher resolution than the call sends. It uploads that recording in the background, finishing
after the call if needed. A post-call job combines the people into one file.

**Two parts, one spec (founder, 2026-12-08):**
- **Part 1: laptops and desktops.** Everything below. It ships on its own. On a phone or tablet
  (any Android browser or the Android app; iPhone and iPad cannot join calls at all,
  `CallControl.tsx` `isIOSDevice`), the Record panel says
  [FOUNDER DECISION: copy, e.g. "Recording isn't available on phones yet"]. Phone users can still
  join a recorded call, see the indicator and press Stop. **Their phone records nothing: their face
  and voice are absent from the file, which shows a name card for them, and their notices say so**
  (founder, 2026-12-08: "Leave them out, tell them"). A device counts as a phone or tablet when
  `navigator.userAgentData` reports `mobile` or the Android platform (Chrome on an Android tablet
  reports `mobile: false`), or its user agent names Android, Mobile, iPhone or iPad. An Android
  device in "Desktop site" mode still counts. One shared helper decides it everywhere.
- **Part 2: phones, straight after Part 1 ships, proof first.** Run the pre-registered phone proof
  in Decision Criteria below. Pass: turn phone recording on (same design) and remove the message.
  Fail: phones keep the message, and the result is recorded here. Either way Part 2 closes this
  spec; a later fix and re-run is a new spec that cites this result.

1. **Starting and stopping follow call transcription's model** (P1711, founder 2026-11-27) but
   with its own Record button: one person starts it for the call after a confirm, every desktop
   device in the call joins automatically, and anyone pressing Stop stops it for all. The server
   holds the truth (data model below); the starter's device also tells the call at once over the
   call's own data channel, so others see the notice within a second rather than at the next 15 s
   read, which remains the fallback. **Each device's 3 s countdown starts when that device shows the
   notice**, and it records only after its own countdown, so nobody records before seeing it.
   Stop pressed during the countdown cancels at once, with no confirm, and ends the recording for
   everyone; a recording in which no device recorded anything is discarded and never listed. A
   device keeps one id per browser profile, so a device that reloads during a recording rejoins
   the same recording under the same device row as a new span of the same tile, and its stored
   segments resume uploading through the same queue at once.
2. **The camera is opened larger while recording; the call's data does not change.** The tab keeps
   **one camera opening** (the source). From now on the call publishes a **copy** of it held at
   640x360 and at most 500 kbit/s, exactly as P1711 D5 estimates, so the call's data and LiveKit
   usage are unchanged whatever the source does. While this device records, the source is raised to up
   to 1920x1080, or 1280x720 when the laptop cannot keep up (the call's sent frame rate falls or the
   browser reports CPU pressure), and the recording takes a second copy at the source's size. When
   recording ends the source returns to 640x360. A camera that cannot reach 1280x720 records at its
   own maximum.
   **How it is resized (corrected 2026-12-14 on a real camera):** Chrome gives 640x480 when a camera
   is asked for more while any copy of it is live, and a recorder writes the camera's own size, not
   its copy's. So each resize lets every copy go, changes the source, makes new copies and swaps the
   call's sent one. Measured: raw file 1920x1080, sent copy 640x360, the call's picture still for
   about 0.35 s when recording starts and 0.28 s when it ends. Opening large for every call instead
   cost 21% of a core against 17%, and the same camera opened twice gave 640x480: both rejected.
3. **Two recorders per device, no drawing stage.**
   - **A sound recorder** runs for the whole recording, from its own copy of the microphone (the
     single owner, P1688) through an audio graph (source, then a gain set to zero while the call is
     muted, then a destination track the recorders read). A microphone switch (P1777) reconnects
     the graph's source, so the recorders never see a track change. If the audio graph cannot run
     (suspended and not resumable), this device does not record and says so.
   - **A picture-and-sound recorder** runs while the camera is on, from the recording's own copy of
     the camera plus the same gated sound, so lip sync is inside one file. Each camera-on period is
     a new span. When the camera goes off, is switched or the call releases it, the recording's
     copy is stopped **in the same step as the call's** (the light goes off) and the span ends; a
     new span starts when the camera is back.
   - No canvas or frame-drawing stage, so nothing freezes when the tab is hidden. The combine job
     fills camera-off time with a black frame or name card and uses the sound recorder there.
   - Format: the first the browser offers of WebM VP9, WebM VP8 (Firefox), each with Opus, and
     MP4 (H.264 with AAC; Safari). Picture at 4 Mbit/s (1080p) or 2.5 Mbit/s (720p), sound at
     128 kbit/s. The sound recorder writes sound only (Opus or AAC).
4. **Segments, persisted before upload.** Each recorder hands over a segment every 10 s. The
   segments of one span are consecutive pieces of one file, with the container header in the
   first. Each is written to a **new IndexedDB store** (not P566's), keyed by user id, recording,
   device, span and segment number, before it is queued. A crash loses at most the last 10 s. A
   missing middle segment costs that segment plus the picture up to the next keyframe, and the rest
   decodes (proved in /dev: WebM, 7 segments of 2 s, one removed from the middle, 203 of 250 frames
   decode). The first segment carries the header, so it is uploaded before any other segment of its
   span and retried first. An MP4 recorder that ignores the 10 s slice (Chromium did, 2026-12-08)
   is not offered where WebM is available. **Safari offers MP4 only:** /dev measures its slice
   lengths and whether a missing middle segment still decodes. If either fails, Safari spans are
   cut every 10 minutes (a new recorder, accepting a short gap at each cut) and the loss bound
   for Safari is stated as that span. Stopping and restarting a recorder every 10 s is ruled out
   because it drops media at every boundary. Where IndexedDB is missing or full, segments wait in
   memory up to 500 MB; beyond that this device stops recording and says so, so the call never runs
   out of memory.
5. **A separate video upload queue that never delays audio.** Video does not join the in-memory
   audio queue. Each segment is one object, sent as a resumable upload in pieces of 256 KiB (the
   storage service's smallest piece) up to 8 MiB. **During the call** the queue uploads only while
   the call's connection quality is good, **the sound segments first** (160 KB every 10 s, whatever
   the uplink). The picture tries one 256 KiB piece, then twice as much each time, up to 4 MiB, while
   each piece proves fast enough and takes about 2.5 s or less; one slow piece stops it for two minutes, and a piece still
   on its way after six seconds is cut short. Sound recorded meanwhile goes between two pieces.
   (Corrected 2026-12-14, measured on the founder's uplink: the storage service adds up to about a second
   to every piece, so the 160 KB sound pieces measured 0.4 to 1.4 Mbit/s on a 7 to 15 Mbit/s uplink, and a
   rule that let the picture go only after one reached 2.5 Mbit/s never did.) After each piece the queue waits three times what the piece took, at least 1 s, so it
   fills at most a quarter of the uplink and a hidden tab's slowed timers only make it slower.
   (Corrected 2026-12-14: the rule was an `availableOutgoingBitrate` of 8 Mbit/s or more. Chrome caps
   that figure at about twice what the call may send, 996 kbit/s here, so nothing ever left during a
   call.) **After
   the call** there is no call to protect, so it sends at full speed in 8 MiB pieces, each starting
   when the last finishes, with no timers between them. Uploads continue while the tab is hidden:
   founder exception to metered-services rule 3, 2026-12-08 (bounded below).
6. **Leaving.** Every exit with video still uploading leads to a progress screen: "keep this tab
   open" plus a progress bar. The exits are: Leave, the host ending the call for all, being
   removed, the last other person leaving, navigating elsewhere in the app, the server's
   180-minute end (P1787), the tab's own call limits, reconnecting giving up, and **sign-out** (sign-out
   with uploads pending first asks, and the segments wait for the same person to sign in again).
   Where it shows: founder 2026-12-14, "After the test call" below (it replaces the 2026-12-11 bottom-left card).
   Closing the tab asks the browser to show its leave warning; browsers may skip it, so the
   guarantee is the next point. Leftover segments resume uploading next time the same user opens
   the site **in the same browser**. A different user signing in on that browser never uploads
   them.
7. **What stays on the device.** A segment is deleted locally once the server confirms it. All of a
   recording's segments are deleted when the server says the recording was deleted or has expired.
   Anything still local after 14 days is deleted.
8. **Server data model.** A recording row per start (the chat and call, who started it, server
   start and stop times, who pressed Stop, deleted and expiry times, combine state). A row per
   device that recorded (its person, a label such as "laptop" when one person has two, whether it
   has finished, its spans with server start times and segment counts). A row per person who was
   in the call while it recorded, phones included. Row-level security lets people read the
   recordings they were present for.
   - **At most 3 recording devices per person per recording** (founder, 2026-12-09). The call
     admits one device per person at a time (its identity is the account, `call-pass/handler.ts`;
     a second device ends the first with `DUPLICATE_IDENTITY`), so a second or third device comes
     only from switching computers mid-recording. A 4th is refused when it joins
     (`too_many_devices`) and that device records nothing and says so, like any device that
     cannot record; the recording goes on for everyone else.
   - A **new upload signer** (edge function) issues a resumable upload for one named segment only
     to the device row's own person, and refuses once the recording is deleted or expired, telling
     the device to delete its local copy.
   - **Finishing:** once its last segment has uploaded, a device sends one finish report with its
     segment counts per span. The combine trigger lists the device's objects in the bucket and
     marks the device finished only when every reported segment is there. Nothing is reported per
     segment.
   - A **download signer** issues a signed link valid for six hours (a slow download of a 2 GB file
     takes about two) only to someone present while it recorded; pressing Download again signs a
     new one.
   - Delete is allowed to the starter only.
   - The existing transcribe-room signer is not changed: a recording without transcription has
     its own rows.
9. **Clock.** Each device measures its offset from the database server's clock with a small
   function returning the server time: on joining a recording and every 60 s, keeping the sample
   with the shortest round trip in each window. Each segment records, in server time, when its data
   arrived. The combine job fits each span's media time to those arrival times: the fit gives the
   span's start (so the recorder's start delay does not matter) and its drift, and the job stretches
   the span's sound and picture when the drift exceeds 20 ms over the span. Client wall clocks are
   never used.
10. **Combining.** A Cloud Run **job** builds the combined MP4: side by side for 2, a grid for 3 or
    more, a name card while a person is absent or on a phone, black while a camera is off. One tile
    per recording device, named for its person (two devices of one person are two tiles, the second
    labelled with its device). The per-device tracks (picture and sound, gaps filled) are kept too.
    Tracks are placed as Solution §9 says. The job reads its inputs through a mount of the bucket
    rather than its in-memory disk, writes its outputs as fragmented MP4 to its output stream, which
    is uploaded to the bucket as it is produced (never through the mount), and has a 12 h timeout
    (calls run up to 180 minutes since P1787; three encodes of a 180-minute call at the assumed
    0.5x realtime take about 4.5 h). vCPU, memory and speed are measured on a 4-person
    hour in /dev before the budget's assumption is trusted. Raw segments are kept until expiry, so
    a re-run can rebuild.
    - **When it runs:** when the recording has stopped and every expected device has finished, or
      24 h after the recording stopped, and again if a late device finishes after that, unless the
      recording was deleted. Late finishes within the same hour are combined in one re-run.
      "Expected" is every device that recorded; a phone never is. A recording with no recording
      device is discarded.
    - **What starts it:** a scheduled database job checks once a minute, through the pattern the
      call sweep uses (pg_cron, then a SQL gate, then pg_net to an edge function), and that edge
      function starts the job. The check is local to the database and costs no request when there
      is nothing to do.
11. **Where the download lives.** Under the chat's call line, one Recording row per recording (see
    "Call line redesign", 2026-12-14); while devices upload it says "Uploading (n of m done)", then that the video is being put together. Session History is
    P1797's to shape. Today it lists a call only when it was transcribed (through its transcribe
    room); P1797 decides whether recordings join it.
12. **Retention.** Each recording's expiry is its stop time plus 90 days (set on the recording row,
    so it never depends on the call's end being recorded). The minute check deletes its objects at
    expiry and marks it purged, so the call line no longer offers it, and drops its rows 8 days
    later (after any upload session still open has expired). The check takes the current time as an
    argument (off production only), so tests run it as of a later date. A bucket
    lifecycle rule at 120 days is only a backstop. The signer refuses uploads for an expired
    recording.
13. **Disclosure.** While recording, everyone in the call sees the "Recording" pill (the indicator,
    with its own Stop, as in the 2026-12-08 pairing decision) next to the existing transcription
    bar, styled the same (founder, 2026-12-09). The privacy policy's voice-recording paragraph is extended to video.

**Founder decisions, 2026-12-08:**
- **Own Record button**, separate from transcription: notes without being filmed.
- **Everyone in the call can download** the combined file and all per-person tracks. "In the
  call" means present at any point while it recorded.
- **Kept 90 days, then deleted.** The person who started a recording can delete it earlier.
- **Uploads continue in a background tab** (metered-services rule 3, third exception), during the
  call and after it, until that recording's segments are sent. The exception also covers what the
  recording needs to keep working while hidden: signing each segment, the clock sample once a
  minute while it records, and the finish report.
- **Phone callers are left out of the file in Part 1 and told so.**

- **Consent works like Google Meet plus our transcription rule:** (a) starting asks "Make sure
  everyone is ready" first; (b) someone joining a call that is already recording sees "This call is
  being recorded" (plus "and transcribed" when it is) with Join / Leave before entering;
  everyone already in the call sees "<name> started recording" with Stop, and recording begins
  3 s later; (c) **anyone in the call can stop the
  recording for everyone**, as with transcription, behind a one-tap confirm so a misclick does not
  end it. No per-person "don't record me". On a phone each notice adds that the phone itself is not
  recorded.
- **Recording and transcription are separate but paired** (founder, 2026-12-08, modelled on Meet's
  "Also start a transcript"):
  - The Record start panel has "Also transcribe", ticked by default. Shown as already on, and
    locked, when transcription is running.
  - Recording without transcribing is allowed.
  - The top bar shows two pills side by side, "Recording" and "Transcribing", in the same style,
    each with its own Stop.
  - Stopping the recording asks "Also stop transcribing?" (default: keep transcribing). Stopping
    transcription never stops the recording.
  - Starting again after a stop makes a new recording; the call line lists the parts in order.

**Founder decisions, 2026-12-09:**
- **The indicator label is "Recording"**, next to the transcription bar and styled the same. The
  phone notice, the exit screen and the privacy policy line stay just as minimal; their wording is
  shown to the founder as short drafts before it is used.
- **No fake-indexeddb install.** The IndexedDB segment store is tested in a real browser with
  Playwright, as `e2e/offline/p1369-regressions.spec.ts` does.
- **The cap of 3 recording devices per person per recording stays** (as built in the foundation's
  join function; behaviour in Solution §8). A call already allows one device per person at a time,
  so extra devices come only from switching computers mid-recording.
- **The storage bucket and the Cloud Run combine job are created on the TEST setup only.** Prod
  spend (the Cost Budget's $9 to $20 a month at 10 recorded hours) needs the founder's OK at deploy.
- Account erasure: decided 2026-12-12, below.

**Founder decisions, 2026-12-10 (UAT, Google Meet side by side: "reflect on Meet"; approved
recommendation "Clarify in the bar, the rest as Meet"):**
- **Record leaves the bottom bar** for a "More options" (⋮) button there, from sm up, whose menu
  holds Record. Record opens a **Record panel** at the side (desktop; a dialog below 1024 px):
  our own illustration, one line on what is recorded and where it goes, "Also transcribe", and
  "Start recording". Start recording asks "Make sure everyone is ready" with Cancel / Start; the
  recording starts on Start. While recording, the panel says so and holds Stop recording. On a
  phone or tablet the menu's Record opens the not-available message, as before. Below the sm width
  (a phone held upright) the bar has no ⋮, as it had no Record button before: such a phone cannot
  record, and sees the indicator and its Stop like everyone else.
- **The status labels shrink, as in Meet.** "Transcribing" and "Recording" sit on the right of
  the top row, Recording to the right of Transcribing (founder's arrow, 2026-12-10). The group
  shows in full whenever what it shows changes (a label starts or stops, a warning or note comes or
  goes), then 5 s later shrinks to icons. Pressing the icons opens "Call activity": one row each,
  with its Stop; with a mouse, hovering opens it and leaving closes it unless it was pressed. The
  group never shrinks while it has something to say: a transcription warning, Reconnect mic, the
  3 s countdown, or a note ("Not recorded on this device").
- **Clarify must stay visible, so it moves to the bottom bar.** While transcribing and Clarify is
  available, the bar's Transcribe button becomes Clarify (blue, the call's one primary action);
  Stop transcribing lives in the label and in Call activity, as Meet's does. This replaces P1711's
  "Stop transcribing" in the bar while Clarify is offered; when Clarify is not offered the bar
  keeps its Transcribe or Stop transcribing as before. The label no longer carries Clarify.
- **Speaking shows on the Mute button** (Meet's moving bars): while this person speaks and is not
  muted, the button shows a small moving level.
- Google's illustration and words are theirs: we draw our own (the panel's picture is drawn in
  code, approved with the copy below) and write our own (drafts below).
- **What this replaces**, where the earlier bullets differ: the "own Record button" is now the
  menu's Record, the "Record start panel" is the Record panel, the pills read Transcribing then
  Recording (not Recording first), and each label's Stop is also in Call activity.

[FOUNDER DECISION: Record panel and confirm copy (2026-12-10), shown as drafts in
`recording-copy.ts`: menu "More options"; panel title "Record this call"; panel line "Each
person is recorded on their own computer and the recording is put together after the call.
Everyone in the call can download it for 90 days."; confirm line "Everyone in the call is told it
is being recorded. Ask them before you start."; "Call activity" as the shrunk labels' list title.]

[FOUNDER DECISION: exit-screen copy, phone notice wording (including the Record panel's phone
message in "Two parts" above), privacy policy wording — drafts shown before use (2026-12-09).]
**Founder decisions, 2026-12-12:**
- **Account deletion removes that person's recorded files at once and rebuilds the shared video
  without them.** Their tracks and the shared video leave the download list in the same step as the
  deletion; the minute check deletes the files (again 8 days later, for an upload signed before);
  the recording is then combined again from the others' segments, unless nobody else recorded, when
  the whole recording goes. While a combine is running the files wait for it to end (at most 13 h)
  and its result is thrown away. Someone who was only present is named on a tile, so their deletion
  rebuilds the video too. What others' microphones picked up of them stays in the others' tracks.
- **The upload message also shows on the "You left the call" screen** (since 2026-12-14 inside it, under its buttons).

## Invariants

- **Audio upload and the live call never wait on video.** Video has its own queue, capped at a
  share of the call's measured outgoing bitrate and paused on a poor connection.
- **One microphone and one camera opening per tab.** The recording takes copies of the call's
  tracks (the microphone through P1688's owner) and **stops its copies in the same step as the
  call stops its own**, so muting, switching off or switching a device is never outlived by the
  recording.
- **Muted means not recorded.** A muted mic or switched-off camera is never captured into the
  video recording. This rule is the recording's own; transcription keeps P1688's rule that muting
  the call never silences its capture.
- **Capture's other rules hold:** re-check the world after every await, never reopen a lost mic
  on its own (decisions.md 2026-10-02 [technical], P1388).
- **Nobody is recorded without being told.** Whenever the page is visible during a recording,
  everyone in the call sees the indicator; nobody's device records before they have seen the
  start or join notice.
- **Recordings are private.** No public URL or bucket. Downloads only through signed links valid
  for six hours, to people present while it recorded (P1385 rule: no new public media buckets in
  Supabase Storage).
- **Stored segments belong to one user.** A segment is uploaded only under the account that
  recorded it, and is deleted locally once confirmed, deleted or expired.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| On a phone, a second video encoder (call plus recorder), the audio tap and the recorder share one microphone and a limited hardware encoder | MITIGATE | Part 1 is desktop only. Part 2's proof runs exactly this load before phones get it |
| Encoding the call and a 1080p recording at once overloads slow laptops and hurts the call | MITIGATE | Fall back to 720p when the call's sent frame rate falls or CPU pressure is reported; measure on a low-end laptop |
| An upload saturates a slow uplink before the quality signal reacts | MITIGATE | During the call, one piece at a time, filling at most a quarter of the uplink; the picture in pieces that grow only while each proves fast, and stop for two minutes after a slow one |
| IndexedDB quota, or Safari evicting or lacking it (private browsing) | MITIGATE | Upload during the call when possible. On a quota error or no IndexedDB, say "recording may not survive closing this tab", never silently |
| Someone never returns, so a device never finishes | ACCEPT | Combine after 24 h with what exists; re-run if it arrives later |
| Phones record nothing, so a phone caller's face and voice are absent while they see the indicator and can Stop | ACCEPT | Founder ruling 2026-12-08; their notices say so; until Part 2 passes |
| Only the starter can delete early, so someone who pressed Stop cannot remove what was captured of them | ACCEPT | Founder ruling 2026-12-08; privacy policy says so |
| The browser may skip the leave warning when the tab is closed | ACCEPT | The resume-on-return path is the guarantee |
| Late joiners and leavers make the layout complex | MITIGATE | Layout rules in Solution §10 |
| The combine job's Python tests (the real-bytes gap test and its mutants) run only by hand: no CI workflow, pre-commit step or npm script runs `services/recording-combine/tests` | DEFER | Follow-up: run them in pre-commit when a file under `services/recording-combine/` is staged, as P1626 does for `transcribe-room-batch`. Done when a staged combine change with a failing test is blocked |

**Non-Goals**
- Do NOT use LiveKit Egress or any paid recording service (founder ruling above).
- Do NOT publish anywhere. Publishing other people needs the release in **P1022**.
- Do NOT restructure Session History; its shape is P1797's.
- Do NOT change how audio transcription records or uploads (video gets its own queue).
- Do NOT record a shared screen (P1780) in Part 1.
- Firefox desktop runs the same code but is not separately tested.

## Acceptance Criteria

Measurement rules for every criterion below: "audio has no dropout" means the receiving side's
inbound audio energy (connection statistics) keeps growing in every 1 s window while the sender
speaks; every browser proof asserts zero console and page errors (decisions.md 2026-11-17
[process]).

- [x] In a two-person desktop call, starting recording on one device starts it on both. Both see
      the indicator whenever the page is visible, and Stop on either stops both
      (evidence 2026-12-11: e2e/p1799-studio-recording.spec.ts, 3 passed with FUNCTIONS: trusted, against TEST; two
      Chromium browsers on one machine with fake camera and mic, not two laptops)
- [x] After the call, every participant can download a combined MP4 (both people side by side)
      and per-person tracks
      (evidence 2026-12-11: e2e/p1799-studio-recording.spec.ts, 3 passed with FUNCTIONS: trusted, against TEST; two
      Chromium browsers on one machine with fake camera and mic, not two laptops)
- [x] Every exit path listed in Solution §6 with upload pending shows the progress screen
      Evidence (machine check 9, TEST, Chromium, 2026-12-14): seen after the server ended the call, after leaving from the
      call's bar on another page, and after a reload; after Leave in check 5. Not staged one by one: the host ending for all,
      being removed, the last other person leaving, the time limits and reconnecting giving up. The message depends only on
      what is left to upload and on the call screen being closed or over, not on why the call ended. Sign-out asks first
      (p1799-recording-consent).
- [x] Closing the tab mid-upload and reopening the site as the same user in the same browser
      completes the upload. Signing in as a different user there uploads nothing
      Evidence (machine check 5, e2e/p1799-machine-checks.spec.ts (temporary, uncommitted), TEST self-hosted, Chromium, 2026-12-12): A closed mid-upload, B signed in in that browser (session asserted as B) made 0 sign requests and A's device stayed unreported; reopened as A (asserted) it made 3 sign requests and the device reported.
- [x] Uploads continue while the tab is hidden, during and after the call
      Evidence (machine check 8, TEST, Chromium with the window really minimised, 2026-12-14): 4 pieces sent while hidden in the
      call, 7 after it, and the device reported 25 s after Leave without being shown again.
- [x] Reloading a recording device mid-recording keeps its tile, resumes its stored segments at
      once and continues recording after the notice
      Evidence (machine check 7, 2026-12-14): the same one device row before and after, its spans [0, 1]; the first stored piece
      was asked for 0.4 s after the reload, before rejoining through the notice.
- [x] Stop pressed during the 3 s countdown cancels with no confirm, nothing is recorded and
      nothing is listed (evidence 2026-12-11: p1799-recording-controller, p1799-recording-ui, p1799-recording-migration, 238 tests passed)
- [x] Muting the mic or switching off the camera during recording leaves silence or a blank frame
      in that person's track for that span, and switching the camera off turns its light off
      Evidence (machine check 7, 2026-12-14): 20 s of silence and, over the same 20 s, the name card in that person's video; no
      camera track stays live after switching off (fake camera; the light itself was not looked at).
- [x] Transcription of the same call is unaffected: its word count matches a control call of the
      same script without recording, within 5%
      Evidence (machine check 10, TEST, Chromium, 2026-12-14): the same spoken script for 2 minutes each, 407 words without a
      recording and 410 with one, in one call.
- [x] Starting a recording with "Also transcribe" ticked starts both; unticked records with no
      transcript; stopping transcription leaves the recording running; stopping the recording asks
      whether to stop transcribing too
      Evidence (machine check 2, e2e/p1799-machine-checks.spec.ts (temporary, uncommitted), TEST self-hosted, Chromium, 2026-12-12): ticked started recording and transcribing; stopping transcription kept recording; Stop asked about transcribing and stopped both; unticked recorded only.
- [x] Someone joining a call already recording sees the notice with Join / Leave before entering (evidence 2026-12-11: p1799-recording-consent, 238 tests passed)
- [x] A recording past its expiry (stop time plus 90 days; the minute check run as of 91 days
      later) is gone from the bucket and its download is no longer offered, not left as a dead link
      Evidence (machine check 7, TEST, VPN off, 2026-12-14): expiry is set to the stop time plus 90 days; with this recording's
      expiry moved into the past, the minute check removed it, every earlier signed link answered 404, no new link was signed
      and the chat no longer offered it. The date was moved instead of running the check as of 91 days later, which would
      have expired every recording on TEST.
- [x] A person's fourth device in one recording records nothing and says "Not recorded on this
      device" (founder 2026-12-09: the cap of 3 stays)
      Evidence (machine check 3, e2e/p1799-machine-checks.spec.ts (temporary, uncommitted), TEST self-hosted, Chromium, 2026-12-12): devices 1-3 each added a device row (3 rows); device 4 showed "Not recorded on this device" and added none.
- [x] The indicator reads "Recording" and is styled like the transcription pill (founder 2026-12-09)
      Evidence (machine check 2 screenshot and p1799-meet-controls, 2026-12-14).
- [x] The segment store is proved in a real browser's IndexedDB, not a fake
      (`e2e/offline/p1799-segment-store.spec.ts`; founder 2026-12-09: no fake-indexeddb).
      Evidence: 8 passed in Chromium at dd49b7a15; with the IndexedDB backend's `get` returning
      nothing, tests 1 and 2 fail (2 failed, 6 passed)
- [x] A device whose tab is hidden when a recording starts does not count down or record until
      the tab is shown and the notice is on screen (review round 1) (evidence 2026-12-11: p1799-recording-controller test 1b, 238 tests passed)
- [x] Accepting a direct (ring) call that is already recording shows the Join / Leave notice
      first; Leave hangs up (review round 1) (evidence 2026-12-11: p1799-direct-connect, 238 tests passed)
- [x] The starter can delete a recording from the call line, after a confirm; a combine that
      failed says so instead of "still arriving" (review round 1) (evidence 2026-12-11: p1799-recording-ui, 238 tests passed)
- [x] With no IndexedDB (private browsing) or a full one, the indicator says the recording may not
      survive closing the tab (Risks, review round 1) (evidence 2026-12-11: p1799-recording-ui, p1799-recording-foundation, 238 tests passed)
- [x] A late-arriving track triggers a re-run, and the download updates
      Evidence (machine check 4, e2e/p1799-machine-checks.spec.ts, TEST self-hosted, Chromium, 2026-12-12): B's uploads and report were blocked, the first combine ran with A's track only; B came back, reported and was verified; the re-run (reruns 1) produced the combined file plus one track per person, and the signed downloads name track-<A>-... and track-<B>-....
- [x] After the starter deletes a recording, another participant's leftover segments are refused
      and deleted locally (evidence 2026-12-11: p1799-uploader test 7, call-recording handler sign-upload 410, 238 tests passed)
- [x] (Part 1) On a phone, the Record panel shows the not-available message; a phone user in a
      recorded call sees the indicator and can Stop, and is told their phone is not recorded
      (evidence 2026-12-11: real Android phone, Galaxy S22 Ultra Chrome over adb/CDP, against TEST: join notice
      "This call is being recorded / This phone is not recorded" with Join and Leave; in the call the pill reads
      "Recording · This phone is not recorded" and its Stop ended the recording for the desktop recorder too; upright
      (360 px) the bar has no ⋮ as the spec says, at the 800 px sm width the ⋮ Record shows "Recording isn't
      available on phones yet". Temporary spec run once, then deleted)
- [x] (2026-12-10) The bottom bar has no Record button; its ⋮ More options menu holds Record,
      which opens the Record panel (at the side on desktop, a dialog below 1024 px) with the
      picture, its line and "Also transcribe"; Start recording asks "Make sure everyone is
      ready", Cancel starts nothing and Start starts the recording; while recording the panel
      offers Stop recording (evidence 2026-12-11: p1799-meet-controls, p1799-recording-ui, 238 tests passed)
- [x] (2026-12-10) The Transcribing and Recording labels sit on the right, Recording after
      Transcribing; 5 s after what they show last changed they shrink to icons, and pressing the
      icons (or hovering them with a mouse) opens Call activity with a Stop for each. A warning,
      Reconnect mic, the countdown or a note keeps them full size
      Evidence for the rest (p1799-meet-controls, 2026-12-14): a warning, the countdown and a note keep them full size. Since
      the founder's one top row the people button stands after Recording.
      Partial (machine check 2, e2e/p1799-machine-checks.spec.ts (temporary, uncommitted), TEST self-hosted, Chromium, 2026-12-12): order and right placement seen (Transcribing x269, Recording x523-828, stage edge 840); shrink and the hover/press list seen. Not yet seen: a warning or Reconnect mic keeping them full size.
- [x] (2026-12-10) While transcribing with Clarify offered, the bar shows Clarify, blue, in
      Transcribe's place, also while the labels are shrunk, and the label has no Clarify; Stop
      transcribing works from the label and from Call activity; with Clarify not offered the bar
      is as before
      Evidence for the rest (p1799-meet-controls, p1783-call-pill, 2026-12-14): Stop from the label and from Call activity; the
      bar as before with Clarify not offered.
      Partial (machine check 2, e2e/p1799-machine-checks.spec.ts (temporary, uncommitted), TEST self-hosted, Chromium, 2026-12-12): Clarify in the bar, blue, no Transcribe button. Not yet seen: Stop from the label vs Call activity separately, and the bar with Clarify not offered.
- [x] (2026-12-10) While this person speaks unmuted (the call room's speaking signal for this
      person), the Mute button shows a moving level; muted or quiet, it does not (evidence 2026-12-11: p1799-meet-controls, 238 tests passed)
- [x] The privacy policy states that video may be recorded, in the founder-approved wording
      Evidence: "Call recordings" in src/app/content/privacy.md, wording approved 2026-12-14. The sentences it made untrue
      ("We do not record calls", "nothing deletes recordings on a schedule", what account deletion reaches) are corrected too.
- [x] Browser check owed: a call on a phone, Record pressed — the not-available message, and the
      phone notice a phone user sees in a recorded call
      (seen 2026-12-11 on the real phone, screenshots of the join notice and the in-call pill; see the Part 1 phone
      criterion above)
- [x] Browser check owed: a call with the start or stop request failing — the dialog stays open
      and shows its failure line (`record-start-failed`, `record-stop-failed`)
      (seen 2026-12-12: e2e/p1799-machine-checks.spec.ts check 1, Chromium against TEST, two people in a call; the start
      and stop requests answered 500 by the test: each dialog stayed open with "Couldn't start the recording. Try
      again." / "Couldn't stop the recording for everyone. Try again.", and pressing again after the fault was lifted
      started and stopped the recording; screenshots 1-start-failed.png, 1-stop-failed.png)
- [x] Browser check owed: the call line during a late device's re-run — the earlier downloads stay
      listed and each downloads its own person's track
      Seen (machine check 4, e2e/p1799-machine-checks.spec.ts, TEST self-hosted, Chromium, 2026-12-12): during the re-run (combine_state running) the call line still listed "Download MachA ...'s track"; after it, both people's track downloads. Screenshots test-results/p1799-machine/4-call-line-*.png.
- [x] (2026-12-11) A recording as long as a 180-minute call (1,080 segments a track) finishes; a span
      over 1,200 segments or a track over 2,400 is refused as invalid (e2e/integration/p1799-db-schema
      test 6b, 13 passed on self-hosted TEST)
- [x] Browser check owed: the "Sending your recording" card after a call at 320, 375, 768 and desktop
      — above the bottom navigation and the chat composer below lg, bottom-left at lg
      Seen (machine check 5, e2e/p1799-machine-checks.spec.ts (temporary, uncommitted), TEST self-hosted, Chromium, 2026-12-12): after Back to chat, at 320/375 the card (y528 h96) sits above the composer (y638), at 768 above it (y728/y838), at 1280 bottom-left (x16 y788); no sideways scroll; nothing covers it (centre and corners). Screenshots test-results/p1799-machine/5-card-*.png. Right after Leave the "You left the call" screen covered the card; since 2026-12-12 the card shows over it (founder decision).

- [x] (2026-12-14) The five screen changes of "After the test call" (evidence: p1799-recording-ui, p1825-host-admission,
      p1711 suites; seen in Chromium against TEST at 320, 375, 768 and 1280: the row, the list with both Stops at the same x,
      the menu and its question, the card under the buttons, the bar above the chat with the composer still on screen)
      The six machine checks and the studio e2e passed with the VPN off on 2026-12-14 (check 2 after the labels got more room
      in the row); check 6, which had failed once with the VPN on, passed.

### Not tested before launch (founder accepted, 2026-12-14)

The founder chose to launch with these unproven: no second laptop, Safari desktop, slow computer or slow uplink was at
hand. The first calls with guests are the test. Owner: the founder, with whoever reads those calls' raw files. None of these is
done; phone recording (Part 2) was never part of this launch and phones keep the not-available message.

- On a camera that supports 1280x720, each per-device track is at least 1280x720 and larger
      than the 640x360 the other person received in the call (stats from both, attached), and the
      call's sent video stays at or under 640x360 and 500 kbit/s while recording
      Seen so far: raw segments 1920x1080 from a real camera (founder test 2026-12-14). Not attached: what the other person
      received and the call's sent size and rate in that same call.
- With the laptop's CPU throttled until the call's sent frame rate falls, the recording drops
      to 720p and the call's sent frame rate recovers
      Not provable by emulation (machine check 6c, 2026-12-12): Chrome's 20x CPU throttle left the sent rate at 19-20 fps (640x360, no CPU limitation reported), so the 720p fallback never triggered. Needs the founder's two-laptop call or a genuinely slow machine.
- With uplink throttled to 2 Mbit/s, the call's audio has no dropout longer than 1 s and the
      queue sends at most 768 KB of picture in any two minutes of the call, the sound always (its own byte
      counter and the network log). On a fast uplink the picture goes too and the queue fills at most a quarter of the uplink
      (changed 2026-12-14 with Solution 5). Upload completes after leaving, with the progress screen
      shown
      Emulation only, weaker than real hardware (machine check 6b, 2026-12-12): with Chrome's 2 Mbit/s network emulation the worst audio gap was 222 ms and no segment was sent in the call, but that emulation does not throttle WebRTC itself, so it is not ticked. Needs a real throttled uplink.
- A clap recorded on two physical laptops whose clocks are set 2 s apart lines up within
      100 ms in the combined file, at the start and again at the end of a 30-minute call
- One Safari desktop participant's track arrives and combines, and Safari's slice lengths and
      missing-segment result are recorded here
- (Part 2) The phone proof ran and its result is recorded here. On pass, a phone records into
      the combined file and the message is gone; on fail, the message stays

### Known limitations (accepted in review, 2026-12-12)

- The upload percentage can read too high after an upload has to start again (an expired upload session).
- Leaving the call or signing out mid-recording can lose the last 10 s at most without a question, if the tab closes at once.
- While the 3 s countdown names who started it, the labels may take two lines beside the open Record panel.
- Joining takes about twice the recording's length, so an hour may take two hours (2026-12-14, one measurement).
- A connection that dies without closing holds the upload queue until the browser gives up on it.
- Call or Join shows nothing until the recording read answers: about 0.2 s measured, 3 s at most.
- Leave in the join question also cancels an earlier switch between calls that is still under way. Rejoin answered Leave
  lands in the chat, which offers Join.
- A direct call accepted and overtaken, within its recording read, by another call or ring is left as well.
- Downloads are signed by position: a page open while someone deletes their account may fetch another track of the same
  recording until its next read. Every file is one that person may download.
- Deleting an account can deadlock with the same person's own join on another device (read in the SQL, not reproduced):
  nothing changes and a retry works.
- After the starter deletes their account nobody has the Delete button; the recording goes at its 90-day limit.
- If the person who deletes their account had the only video in a recording others were in, an entry with nothing to
  download can stay in the chat until the 90-day limit. Their files are deleted.
- A video segment being written at the moment of the account deletion can stay in that browser for up to 14 days if the
  tab is closed within that instant. Nothing uploads or shows it.
- Not shown to happen: a combine job that runs although its start was reported failed could write a deleted person back.
- On a stalled connection, Record or Stop waits for the routine read and one more; the others learn it from their own
  read, 15 s at most.
- Deleting the account during a recorded call can show "storage full" for a moment before the sign-out.
- Signing out in another tab while a direct call's recording question is open: the hang-up may not be sent; the server's
  sweep ends that call.
- In a desktop window about 320 px wide the control bar is wider than the window, so Mute and Leave are cut at the edges.
  Main has the same seven buttons; phones have no Share screen.
- For the two-laptop test the second laptop must open the site as `localhost`, through an SSH forward of the worktree's
  port: TEST's functions and the recordings bucket accept only listed dev addresses, so a Tailscale web address is refused.

## Founder test 2026-12-14: results and the remaining work

One Mac, the real FaceTime camera, Chrome and Brave signed in as two people, TEST self-hosted, a direct call of 1 min 58 s,
recording `58a0ce1d-86d2-4257-8f7f-8d7809fb345c`. The founder has one laptop, so "two physical laptops" stays open and is
checked on the first real call with a guest.

**Worked.** Both devices recorded; every segment arrived (10 and 9 a track); the joined video and both tracks downloaded
from both browsers, byte-identical to the stored files. Sound offset between the two tracks 9 to 35 ms (limit 100 ms) by
cross-correlation of speech and claps. Muting left silence in that person's track. Joining took about 3 minutes.
Timing on longer calls (simulated with `fit_span` and 5 to 60 ms arrival jitter): worst error 50 ms at 1.4 min,
9 ms at 10 min, 7 ms at 30 min, 5 ms at 180 min.

**Found, in the order to fix:**

1. **Picture is 640x480, not 1080p (blocks launch).** The finished files are 1920x1080 only because the job scales them up:
   `ffprobe` on the raw segments reads 640x480 on both devices. Cause reproduced on the same camera in Chrome: raising a
   camera with `applyConstraints` while a clone of it is live gives 640x480 (Solution 2's design); without a clone it gives
   1920x1080; opened at 1920x1080 first, the original stays 1920x1080 and a clone held to the call's constraints gives
   640x360. So Solution 2's "raised in place" does not work on a real camera in Chrome, and the 2026-12-08 proof with
   the fake camera did not show it. Not yet tried: releasing the call's copy, raising, then making a new copy and
   swapping the published track; a second opening of the same camera; the CPU and battery cost of opening large for every
   call, recorded or not. The fix must also hold after a camera switch, off and on, and the 720p fallback. A fake
   camera cannot prove it: check on a real camera, and read the raw segments, not the finished file.
   **Fixed 2026-12-14** (Solution 2; `call-camera-size.ts`, `p1799-camera-size.test.ts`): the way it is done was measured
   on the real camera; the finished code still has to be seen on it, 1080p and the 720p fallback, in the next founder call.
2. **Joining never starts by itself.** The minute check needs the vault entries `call_recording_url`,
   `call_recording_cron_secret` and `call_recording_anon_key`. TEST has none, so each tick skips with only a warning; the
   e2e suites call the tick themselves and cannot see it. This call was joined by calling the tick by hand. Add them on
   TEST, then prove that a recording is joined with nobody calling the tick. Prod: added to the checklist below.
   **Added on TEST and proven 2026-12-14**: `e2e/p1799-studio-recording.spec.ts` no longer calls the tick, and its recording
   was verified and joined by the minute check alone.
3. **Recording must be Premium only.** `/pricing` (live) already sells "Video recording" as Premium, with a dash for
   Free, and P1822 item 6 names recording as a limit, but `call_recording_start` checks no plan. Refuse a new recording
   when `_plan_limited(_plan_call_host(call))` is true: the host's plan counts, as for the other call limits (decisions.md
   2026-12-12). The server refuses and the Record panel shows the upgrade message. Show the wording to the founder
   first; no "kicked out" or "you didn't pay" (P1822 D6), and no upgrade link in the Android app (P1840).
   **Fixed 2026-12-14** (migration `20261214090000`, db-schema test 0, studio e2e step 1b). Founder-approved wording: the
   host, "Video recording is part of Premium." with "Upgrade to Premium"; anyone else, "The host's free plan doesn't
   include video recording." A recording already running goes on and can be joined.
4. **The second person started about 6.6 s after the first** (spans start 05:38:47.4 and 05:38:54.1). Expected about 1 s
   plus the countdown. Not investigated: the data-channel nudge may not have arrived, or its window was in the background.
   **Checked 2026-12-14, no change:** with both windows on screen the second starts 139 ms after the first (studio e2e, now
   asserted under 3 s). A window that is hidden or fully covered waits until it is shown, on purpose, so nobody is recorded
   before seeing the notice; that is the likely cause on one Mac, not proven for that call.
5. **First uploads left about 85 s into the recording.** In fact nothing left before the call ended (first object stored
   2.6 s after it): the uplink estimate can never reach the old threshold. **Fixed 2026-12-14**: Solution 5.

**Call line redesign (founder, 2026-12-14, with a screenshot).** Verbatim: "The download buttons are weird as hell" ·
"delete recording is a very different one than download the rest" · "what do you mean by track?" · "now it looks like five
different functions, and they're weirdly arranged" · "maybe they should be like one download as zip file" · "do we need to
display the size of it" · "I guess I trust you to do it well". Replaces the download list in Solution 11:

- One row per recording, the same shape as the chat's Transcript row beside it: icon, **Recording**, date and length, and
  one link, **Download video** with its size. It is its own row, not inside the transcript: a call can have either without
  the other.
- **Changed the same day** (founder, after seeing it: "which video?", "the three dots is barely visible", "it should be maybe
  download ... and then I select all the options that I want, including everything in one zip"): the link is **Download**
  and opens one list, **Everyone together** with its size, then **Separate videos** by person. There is no
  more button: the starter has a quiet **Delete** beside Download (founder: the dots are hard to discover), not in the
  list, where nobody looks for it and a slip would hit it. "Everything (zip)" joins the list with P1807, when there are screen and metadata files
  to keep together. The next line is what it replaced.
- A "more" button on the row holds the rest: a **Separate videos** group with one entry per person, named by the person
  only, with its size; then, apart from those and for the starter only, **Delete recording**.
- The word "track" appears nowhere a person can read it.
- Files are named for people: other person or meeting title, date, and the person for a separate video. Today they are
  `call-recording-combined.mp4` and `call-recording-track-1.mp4`.
- No zip: MP4 does not get smaller, a zip doubles what is stored and sent, and most people want one video.
- Uploading, being put together, could not be put together, and download failed keep their lines, in the same row.

**What was on screen is not in these files.** The founder asked "where are the metadata? We discussed metadata that need to
be present". That is [P1807](../../p1807_record_the_interface_alongside_call_recordings.md) (decided 2026-12-09, built right after
this). Until it ships, calls record faces and voices only, and the panel as it looked cannot be recovered later.

### After the test call (founder, 2026-12-14): results and five screen changes

**Result** (one Mac, real camera, Chrome and Brave, a 2 min 15 s recording, VPN off): the raw camera segments are
1920x1080 at about 30 frames a second from both windows; one window uploaded nearly all its video during the call, the other
its sound, then its video within 1 min 45 s of the stop. The joined video and both separate videos are 1080p with no gap in
picture or sound. Joining took about twice the recording's length (4.5 minutes).

**Changes** (founder: "let's do what you suggested"), each replacing what an earlier bullet says:

1. **One-on-one and group calls have the meeting's one top row:** Minimise, Pop out, name and timer on the left; the
   activity labels and the people button on the right. On a phone the labels take a second line, as in a meeting.
2. **Call activity:** the two Stop buttons stand in one column; opening the transcript stays after its Stop.
3. **The menu says what a press does:** "Start recording", and while recording "Stop recording", which asks, then stops
   (in the 3 s countdown it cancels at once). It no longer opens the Record panel while recording.
4. **The upload message covers nothing and needs no press:** under the buttons of "You left the call"; after that a bar at
   the top of the page that pushes the page down (the card in the corner covered Log out). It says "Uploading your recording",
   the percentage, about how many minutes are left once 5 s of uploading can tell, and that closing the tab only postpones the rest:
   "Keep this tab open. If you close it, the upload continues next time you open Clarity Pledge in this browser."
   A pop-up to acknowledge was weighed and left out: the message is already in the middle of the screen at that moment, and
   the browser itself asks when the tab is closed.
5. **The chat's Recording row:** "Uploading (1 of 2 done)", then "Putting the video together. This can take a while." It
   used to say "Still arriving (2 of 2)" while the server was joining the video.

## Cost Budget

Prices from the registry in `docs/technical/metered-services.md` (GCS and Cloud Run rows carry
their own provenance caveat; re-read the pages before relying on them). Bitrates and ffmpeg speed
are UNVERIFIED until measured in /dev. Assumed volume: 10 recorded hours a month, 2 people each.
Recording adds no LiveKit minutes or data: the call would run anyway, and its sent video is
unchanged (Solution §2).

**Recording length (founder 2026-12-11):** a recording runs for the whole call, up to the
180-minute call limit P1787 brought in. Every number below is per recorded hour, so the monthly
figures depend on the hours recorded, not on how long one call may run. A single 3-hour recording
costs three times the hour column (about 28 GB stored, 4,320 signing calls, 86,400 vCPU-s), well
inside each limit. The finish report accepts 1,200 segments a span and 2,400 a device per track
(a 180-minute call is 1,080 segments of 10 s), migration `20261211100000`.

| Measure | Per recorded hour (2 people) | Per month (10 h) | Per test run |
|---|---|---|---|
| Bytes stored | raw, both recorders: (4.0 + 0.128 + 0.128) Mbit/s / 8 x 3600 = 1.9 GB per person x 2 = 3.8 GB (kept until expiry for re-runs); per-device tracks re-encoded at 4 Mbit/s: 1.8 GB x 2 = 3.6 GB; combined 1.8 GB; total 9.2 GB | 92 GB new; steady state under 90 days: 3 x 92 = 276 GB | e2e: 2 people x 2 min, all outputs = about 0.3 GB, deleted after |
| Storage cost | 9.2 GB x $0.020 = $0.18 a month | 276 GB x $0.020 = $5.52 a month | under $0.01 |
| Upload writes (Class A) | objects: 2 recorders x 360 segments x 2 people = 1,440. If each resumable piece counts as one operation (UNVERIFIED), worst case all pieces 256 KiB: 1.9 GB / 0.25 MB = 7,600 x 2 = 15,200; x $0.05/10,000 = $0.08; if one operation per object: 1,440 x $0.05/10,000 = $0.01 | worst 152,000 x $0.05/10,000 = $0.76; best 14,400 = $0.07 | about 2,000 = $0.01 worst |
| Signing | one edge call per segment: 1,440, plus a finish report per device and a few per recording | 14,400 a month projected, against the plan's 500,000 limit | about 60 |
| Combine job (Cloud Run job) | three 1080p encodes (combined plus two per-device tracks), assumed 0.5x realtime on 4 vCPU, 8 GiB: 7,200 s x 4 = 28,800 vCPU-s; 7,200 x 8 = 57,600 GiB-s. A late device adds at most one re-run per hour of lateness window, budgeted as one re-run per recording at worst | 288,000 vCPU-s and 576,000 GiB-s; worst case with one re-run each 576,000 and 1,152,000 | 2 min: 4 min x 4 = 960 vCPU-s, 1,920 GiB-s |
| Download egress | 1.8 GB x $0.12 = $0.22 per combined download | depends on downloads; 10 downloads = $2.20 | 0 (test downloads stay in region or are skipped) |
| Database checks | once a minute, local SQL: 43,200 a month, no request when idle | same | none |
| Log lines | one per failed upload try (bounded retries), one per combine run | tens | a few |
| LiveKit | 0 added | 0 added | proof: 3 x 20 min x 2 = 120 participant-minutes; throttle AC 10 min x 2 = 20 |

1. **Fits the plan limit today?** Supabase edge invocations: 14,400 a month added to the current
   count (Supabase row, 500,000) fits. Cloud Run: 288,000 vCPU-s a month is over the 180,000 free
   tier on its own (Cloud Run unit-price row), before any other workload on the billing account:
   (288,000 - 180,000) x $0.000024 = $2.59 plus (576,000 - 360,000) x $0.0000025 = $0.54, about
   $3.13 a month; worst case with a re-run per recording (576,000 - 180,000) x $0.000024 = $9.50
   plus (1,152,000 - 360,000) x $0.0000025 = $1.98, about $11.48. GCS has no cap: storage $5.52
   plus writes $0.07 to $0.76 plus downloads ($2.20 for 10). LiveKit: nothing added. Verdict: does not fit the
   free tiers; it bills as used, about $9 to $20 a month at 10 recorded hours.
2. **Fits at 10x?** No: storage 2,760 GB x $0.020 = $55.20; writes up to $7.60; Cloud Run
   (2,880,000 - 180,000) x $0.000024 = $64.80 plus (5,760,000 - 360,000) x $0.0000025 = $13.50;
   about $141 a month plus downloads.
3. **Upgrade:** none to buy; GCS and Cloud Run bill as used at the registry prices. The founder
   accepts this spend at deploy (Pre-deploy Checklist), and at 10x volume decides whether about
   $141 a month is accepted or per-device tracks become optional.

## Alternatives Considered

- **LiveKit Egress (room composite).** Rejected: the free allowance is a hard cap of about one call
  a month, then a paid plan plus per-minute video (livekit.com/pricing, read 2026-12-08).
- **One browser composites everyone's received video into one recording.** Rejected: it records
  only the compressed stream received in the call (not studio quality) and fails with that one tab.
- **A drawing stage (canvas) feeding one recorder, to keep one file across camera toggles.**
  Rejected: frames are drawn by timers that browsers slow or stop in a hidden tab, and people
  routinely look at another tab during a call.
- **Two overlapping recorders per segment boundary.** Rejected: doubles the video encoding on the
  laptop already encoding the call.
- **Self-hosted LiveKit Egress.** Not pursued: as far as I know (UNVERIFIED) it needs our own
  LiveKit server, which decisions.md rejected for calls.

## Pre-deploy Checklist

Founder decision 2026-12-09: the bucket and the job are created on TEST only; prod needs the
founder's OK at deploy.

- [x] TEST: bucket `claritypledge-recordings-test` with CORS (Range, Content-Range) and a 120-day
      lifecycle rule; Cloud Run job `recording-combine-test`; migrations applied; the minute check
      scheduled. Its vault entries are missing, so it does nothing (founder test 2026-12-14, item 2)
- [x] Prod (founder OK first): private recordings bucket, CORS for prod and preview origins, the
      120-day lifecycle rule as a backstop (founder OK 2026-12-15; `gs://claritypledge-recordings`, US-CENTRAL1,
      `--check` reports no drift)
- [x] Prod: combine job deployed as a Cloud Run job, service account limited to the recordings bucket
      (2026-12-15: job `recording-combine` in us-central1, runs as `cp-recording-combine`, objectUser on that bucket only;
      the function's account `cp-call-recording` holds run.developer on the job. Its key and the function secrets are
      set at push)
- [x] metered-services.md rule 3 carries the third exception (this branch's docs change)
- [x] Founder accepts the projected GCS and Cloud Run spend (Cost Budget, line 1) (accepted 2026-12-14)

## At push (after merge)

These need the merged code on main: `/push` applies the migrations and deploys stale functions; the
secrets and vault entries are set by hand in the same push session, then one recording is joined on prod.

- [x] Prod: the `call-recording` and `call-pass` edge functions deployed and stamped (2026-12-15: `call-pass` by /push at
      b348df9ae; `call-recording` by hand, health PASS, manifest stamped; its four secrets set with the secrets-only key)
- [x] Prod: migrations (recording tables, the minute check with its expiry) applied (/push step 2.5, 2026-12-15;
      `call_recording_tick` runs every minute, status succeeded)
- [x] Prod: vault entries `call_recording_url`, `call_recording_cron_secret`, `call_recording_anon_key` written (2026-12-15)
      and the chain proven: one hand-triggered tick reached `call-recording` and got 200 with `errors: 0`, so the address,
      the tick secret and the function's settings all match. Not yet seen on prod: a real recording joined with nobody
      calling the tick; that needs two people and a Premium host, so it is the founder's next real call
- [x] Browser check owed: the founder's first real recorded call on prod becomes one video by itself. Seen 2026-12-15:
      recording 6e8e17ba stopped 13:46:03, `combine_state: done` at 13:47:00 with nobody calling the tick; one track,
      since both windows were the founder's. Screen notes from that call: INBOX-553

## Decision Criteria

**Part 2 phone proof (pre-registered; founder approved the 90% bar, 2026-12-08).**
- **What runs it:** a flagged test build with the Part 1 recorder switched on for phones. Running
  that build is the proof, not building phone recording.
- **Where:** one real Android phone in Chrome (and the store app too, once P1738 ships), against a
  desktop peer.
- **Each run:** a 20-minute call with recording and transcription on. A fixed script is read aloud
  throughout. The run switches to another app for 30 s and back, twice, and stops and starts the
  recording once in the same tab without reloading (the same-tab second run is where the
  2026-11-17 failure appeared). Run 3 times.
- **Pass** = all 3 runs give, outside the two 30 s switch windows and the following 20 s for the
  camera to return:
  - (a) the phone's combined track has sound energy above the silence floor in every 10 s window,
    and a non-black picture whenever the camera was on;
  - (b) the phone's transcript holds at least 90% of the script's words;
  - (c) the desktop's inbound audio energy from the phone never stops growing for more than 1 s;
  - (d) no call drop, and zero console and page errors on the phone;
  - (e) the phone's track is at least 1280x720, or the phone camera's own maximum when lower.
- **Fail** = any run misses any of these. No re-running a failed proof until a named fix is in
  place, in a new spec.

## Related

- P1022 (recording and publishing release): needed before publishing anything
- P1738 (Android app): the proof also runs there once it ships
- P1797 (Session History shape)
- P1684 (chunks carry their recording time)
- P1688, P1711, P1750, P1777, P1780 (calls; mic owner; open to all; device switch; screen share)
- P566 (IndexedDB chunk store, `/live` only)
