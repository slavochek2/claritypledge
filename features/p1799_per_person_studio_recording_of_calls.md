---
status: backlog
type: story
rank: 336
workstream: live
created_date: '2026-12-08'
tags: [recording, calls, video, upload]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: e4f28d015555ed9c6cce4023e5562e08b59e39f5c0666953a9669692011183fd
spec_review_vendors: [gemini, openrouter]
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
user id. **Video is recorded nowhere.**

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

- **Blast radius: high.** It adds a video `MediaRecorder` beside the call's camera and mic on every
  recorded call. Call plus capture already failed an Android proof once (decisions.md 2026-11-17
  [product]). It also adds the first multi-GB upload path from browsers.
- **Reversibility: medium.** The feature can be switched off. Already-uploaded recordings need the
  retention rule below.
- **Decision density: several.** See the founder decisions in Solution.

## Solution

Riverside's model: **each participant's browser records its own camera and mic locally**, at the
camera's capture resolution, rather than the scaled layers the call sends. It uploads that
recording in the background, finishing after the call if needed. A post-call job combines the
people into one file.

**Two parts, one spec (founder, 2026-12-08):**
- **Part 1: laptops and desktops.** Everything below. It ships on its own. On a phone (website,
  installed web app or Android app, which all share the browser engine), the Record panel says
  [FOUNDER DECISION: copy, e.g. "Recording isn't available on phones yet"]. Phone users can still
  join a recorded call, see the indicator and press Stop.
- **Part 2: phones, straight after Part 1 ships, proof first.** Run the pre-registered phone proof
  in Decision Criteria below on a real Android phone. Pass: build phone recording (same design) and
  remove the message. Fail: phones keep the message, and the result is recorded here. Either way
  Part 2 closes this spec.

1. **Starting and stopping follow call transcription's model** (P1711, founder 2026-11-27) but
   with its own Record button: one person starts it for the call after a confirm, every desktop
   device in the call joins automatically, and anyone pressing Stop stops it for all.
2. **Local recording, persisted.** Each desktop device records camera and mic into segments that
   can be decoded on their own, so a lost segment or a reload never makes the rest unreadable.
   Segments are written to a **new IndexedDB store** (not P566's, whose keys carry no user id),
   keyed by user id, call, device and recording part, before upload. This is new persistence;
   call capture has none today. Each segment carries its own header (for example fragmented MP4,
   or WebM with the header written to every segment), or two recorders overlap at the boundaries.
   Stopping and restarting one recorder every 30 s is ruled out because it drops media at every
   boundary. The combine job normalizes Chrome and Safari output. The mic comes from the existing single owner (P1688);
   the camera from the call's camera track (one camera opening).
3. **Mute and camera-off are honoured.** While a person is muted, their recording carries silence.
   While their camera is off, it carries a black or placeholder frame. If the call releases the
   camera (light off), the recorder keeps running on a synthetic frame rather than ending. `/dev`
   proves this toggle sequence first. This deliberately differs
   from transcription's rule that muting the call never silences capture.
4. **A separate video upload queue that never delays audio.** Video does not join the in-memory
   audio queue. It is paced by sending small parts with gaps (a browser cannot throttle one
   upload), sized to a share of measured upstream bandwidth, and **pauses while the call's connection is poor**. The call's connection-quality signal
   is not read anywhere in `src` today; this spec wires it up. On a poor connection, video uploads
   only after the call.
5. **Leaving.** Every exit (Leave, host ends for all, removed, the last other person leaving,
   navigating elsewhere in the app) with video still uploading leads to a progress screen: "keep
   this tab open" plus a progress bar. Closing the tab triggers the browser's leave warning. Leftover
   segments resume uploading next time the same user opens the site **in the same browser**. A
   different user signing in on that browser never uploads them.
6. **Combining.** A server job (a Cloud Run **job**, not an HTTP service, with its timeout raised
   above the longest call, inputs streamed from the bucket rather than held in its in-memory disk;
   memory and speed measured on a 4-person hour in `/dev`) builds the combined MP4: side by side for 2, a grid for 3 or more, black or a
   name card while a person is absent. Per-person tracks are kept. Tracks are aligned with a
   server-clock offset measured repeatedly during the call, so drift is corrected as well. Client wall clocks alone are not trusted (they can
   differ by seconds). The job runs when every expected track has arrived, or after a timeout, and
   **re-runs if a late track arrives**, unless the recording was deleted. The timeout is 24 h. "Expected" means every device that joined the recording.
7. **Session History.** The call's entry shows "Recording: still arriving (n of m people)", then
   downloads through short-lived signed URLs. UNVERIFIED: whether call sessions appear in Session
   History today (`my-sessions-page.tsx`); if not, the download lives on the chat's call entry,
   to be settled in `/dev` against P1797.
8. **Disclosure.** While recording, everyone in the call sees a "Recording" indicator next to the
   existing transcription bar. The privacy policy's voice-recording paragraph is extended to video.

**Founder decisions, 2026-12-08:**
- **Own Record button**, separate from transcription: notes without being filmed.
- **Everyone in the call can download** the combined file and all per-person tracks.
- **Kept 90 days, then deleted.** The person who started a recording can delete it earlier.

- **Consent works like Google Meet plus our transcription rule:** (a) starting asks "Make sure
  everyone is ready" first; (b) someone joining a call that is already recording sees "This call is
  being recorded" (plus "and transcribed" when it is) with Join / Leave before entering;
  everyone already in the call sees "<name> started recording" with Stop, and recording begins
  3 s later; (c) **anyone in the call can stop the
  recording for everyone**, as with transcription, behind a one-tap confirm so a misclick does not
  end it. No per-person "don't record me".
- **Recording and transcription are separate but paired** (founder, 2026-12-08, modelled on Meet's
  "Also start a transcript"):
  - The Record start panel has "Also transcribe", ticked by default. Shown as already on, and
    locked, when transcription is running.
  - Recording without transcribing is allowed.
  - The top bar shows two pills side by side, "Recording" and "Transcribing", in the same style,
    each with its own Stop.
  - Stopping the recording asks "Also stop transcribing?" (default: keep transcribing). Stopping
    transcription never stops the recording.
  - Starting again after a stop makes a new recording; Session History lists the parts in order.

[FOUNDER DECISION: exit-screen copy, indicator label, privacy policy wording.]

## Invariants

- **Audio upload and the live call never wait on video.** Video has its own queue, rate-limited
  and paused on a poor connection.
- **One microphone and one camera opening per tab.** Recording takes copies from the existing
  owners (P1688 Invariants).
- **Capture's existing rules hold:** re-check the world after every await, never reopen a lost mic
  on its own (decisions.md 2026-10-02 [technical], P1388).
- **Muted means not recorded.** A muted mic or switched-off camera is never captured into the
  video recording.
- **Nobody is recorded without seeing it.** Every participant sees the indicator for the whole
  time their device records.
- **Recordings are private.** No public URL or bucket. Downloads only through short-lived signed
  URLs to authorized people (P1385 rule: no new public media buckets in Supabase Storage).
- **Stored segments belong to one user.** A segment is uploaded only under the account that
  recorded it.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| A second `MediaRecorder` breaks call plus capture on Android (decisions.md 2026-11-17; 2026-09-03 "`MediaRecorder` starves `SpeechRecognition` on Android") | MITIGATE | Part 1 is desktop only. Part 2 tests phones with a pre-registered proof before building |
| Encoding the call and a local recording at once overloads slow laptops and hurts the call | MITIGATE | Measure CPU on a low-end laptop. Lower the recording resolution before the call suffers |
| An upload saturates a slow uplink before the quality signal reacts | MITIGATE | A bandwidth-share cap and small parts, not pause alone. AC below throttles to a fixed uplink |
| IndexedDB quota, or Safari evicting or lacking it (private browsing falls back to memory) | MITIGATE | Upload during the call when possible. On a quota error or no IndexedDB, say "recording may not survive closing this tab", never silently |
| Someone never returns, so a track never arrives | ACCEPT | Combine after timeout with what exists; re-run if it arrives later |
| Phones record nothing, so they appear only as a name card while still seeing the indicator and able to Stop | ACCEPT | Until Part 2 passes. Join notice says so |
| Only the starter can delete early, so someone who pressed Stop cannot remove what was captured of them | ACCEPT | Founder ruling 2026-12-08; privacy policy says so |
| Late joiners and leavers make the layout complex | MITIGATE | Layout rules in Solution §6 |

**Non-Goals**
- Do NOT use LiveKit Egress or any paid recording service (founder ruling above).
- Do NOT publish anywhere. Publishing other people needs the release in **P1022**.
- Do NOT restructure Session History; its shape is P1797's.
- Do NOT change how audio transcription records or uploads (video gets its own queue).

## Acceptance Criteria

- [ ] In a two-person desktop call, starting recording on one device starts it on both. Both see
      the indicator for the whole call, and Stop on either stops both
- [ ] After the call, every participant can download a combined MP4 (both people side by side)
      and per-person tracks
- [ ] Each per-person track's resolution is at least that of the camera's capture setting and
      higher than the video the other person received in the call (stats from both, attached)
- [ ] With uplink throttled to 2 Mbit/s, the call's audio has no dropout longer than 1 s and video
      upload pauses or slows. Upload completes after leaving, with the progress screen shown
- [ ] Every exit path listed in Solution §5 with upload pending shows the progress screen. Closing
      the tab shows the browser's leave warning
- [ ] Closing the tab mid-upload and reopening the site as the same user in the same browser
      completes the upload. Signing in as a different user there uploads nothing
- [ ] A clap recorded on two laptops whose clocks are set 2 s apart lines up within 100 ms in the
      combined file
- [ ] Muting the mic or switching off the camera during recording leaves silence or a blank frame
      in that person's track for that span
- [ ] Transcription of the same call is complete and unaffected
- [ ] One Safari desktop participant's track arrives and combines
- [ ] Starting a recording with "Also transcribe" ticked starts both; unticked records with no
      transcript; stopping transcription leaves the recording running; stopping the recording asks
      whether to stop transcribing too
- [ ] Someone joining a call already recording sees the notice with Join / Leave before entering
- [ ] A recording older than 90 days (from the call's end) is gone from the bucket and its Session
      History entry is removed, not left as a dead link
- [ ] A late-arriving track triggers a re-run, and the download updates
- [ ] (Part 1) On a phone, the Record panel shows the not-available message; a phone user in a
      recorded call sees the indicator and can Stop
- [ ] (Part 2) The phone proof ran and its result is recorded here; on pass, phone recording
      meets the same criteria as desktop, on fail the message stays
- [ ] The privacy policy states that video may be recorded, in the founder-approved wording

## Cost Budget

Bitrate, GCS prices and ffmpeg speed are UNVERIFIED assumptions, to be checked in `/dev` against
the registry in `docs/technical/metered-services.md`. Assumed volume: 10 recorded hours a month,
2 people each.

| Measure | Per recorded hour (2 people) | Per month (10 h) |
|---|---|---|
| Upload requests | paced in parts of about 0.5 MB: 1.125 GB / 0.5 MB = about 2,250 PUTs per person x 2 = about 4,500, plus signing; retries add more | 4,500 x 10 = about 45,000 |
| Stored bytes | 2.5 Mbit/s: 2.5e6 / 8 x 3600 = 1.125 GB per person x 2 = 2.25 GB, plus combined about 2 GB = about 4.3 GB | steady state 3 months x 43 GB = about 129 GB under the 90-day rule |
| Storage cost | 4.3 GB x about $0.02/GB-month = about $0.09 a month | 129 GB x $0.02 = about $2.60 a month at steady state |
| Combine job (Cloud Run job) | assumed 1x realtime, 2 vCPU, 8 GiB: 3600 s x 2 = 7,200 vCPU-s; 3600 s x 8 = 28,800 GiB-s | 72,000 vCPU-s (40% of 180,000 free); 288,000 GiB-s (80% of 360,000 free) |
| Download egress | 2 GB per combined download x about $0.12/GB = about $0.24 | depends on downloads |
| LiveKit | 0 (no Egress) | 0 |

## Alternatives Considered

- **LiveKit Egress (room composite).** Rejected: the free allowance is a hard cap of about one call
  a month, then a paid plan plus per-minute video (livekit.com/pricing, read 2026-12-08).
- **One browser composites everyone's received video into one recording.** Rejected: it records
  only the compressed stream received in the call (not studio quality) and fails with that one tab.
- **Self-hosted LiveKit Egress.** Not pursued: as far as I know (UNVERIFIED) it needs our own
  LiveKit server, which decisions.md rejected for calls.

## Pre-deploy Checklist

- [ ] Private recordings bucket (or prefix) exists, CORS includes prod and preview origins
- [ ] Combine job deployed as a Cloud Run job, service account limited to the recordings bucket
- [ ] Any new signer or edge function deployed to prod and stamped
- [ ] Retention rule (bucket lifecycle) deletes recordings after 90 days

## Decision Criteria

**Part 2 phone proof (pre-registered).** On one real Android phone (the store app) against a desktop
peer, a 20-minute call with recording and transcription on, including switching to another app for
30 s and back twice. Run 3 times in fresh sessions. **Pass** = all 3 runs give (a) a complete phone
track whose only gaps are the two app switches, (b) a complete phone transcript, (c) no call drop
and no audio dropout over 1 s while the app is open. **Fail** = any run misses any of these. No
re-running a failed proof until a named fix is in place. An iPhone run follows the same rule if
one is available; if not, iPhone stays on the message and that is stated.

## Open Questions

1. Are call sessions listed in Session History today? Decides where the download lives.

## Related

- P1022 (recording and publishing release): needed before publishing anything
- P1797 (Session History shape)
- P1684 (chunks carry their recording time)
- P1688, P1711, P1750 (calls; mic owner; open to all)
- P566 (IndexedDB chunk store, `/live` only)
