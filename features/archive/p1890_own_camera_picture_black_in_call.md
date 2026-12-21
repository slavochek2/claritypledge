---
status: rejected
type: bug
rank: 440
severity: high
workstream: calls
date_reported: 2026-12-21
date_resolved: 2026-12-21
root_cause: "Chrome's camera stalls when two windows of one browser share it in a call; not seen with one person per browser (0 of 249)"
created_date: 2026-12-21
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [calls, camera, video, race]
disclosure: public
pipeline_ran: [create-bug, reproduce]
reproduce_artifact:
  test_file: .private/docs/p1890-black-picture-probe.spec.ts
  root_cause: "Chrome's camera stalls when two windows of one browser share it in a call; one person per browser 0 of 249"
  confidence: medium
  reproduced_at: 2026-12-21
  fix_shape: open
  fix_shape_why: "close as a two-windows-on-one-computer setup vs hand the ringing camera to the call (0 of 299)"
---

# P1890: In a call, a person's camera picture turns black while the camera is on

**Closed by the founder 2026-12-21, not fixed:** the black picture needs two windows of one browser sharing the camera,
which a person on their own device does not have. The measured handover (0 of 299) is kept as an option in
`.private/docs/p1890-handover-gap-knobs.diff` should two-window testing or call e2e flakes make it worth building.

## Summary

During a direct video call, a camera picture sometimes goes black and stays black until the call ends, while the app
still shows the camera as on. Filed from INBOX-590; found during P1857 (D88, R1), and main has it too.

## Root Cause

**Chrome's camera stalls when two windows of one browser share it in a call; one person in their own browser does not
get it** (measured 2026-12-21, worktree w7 at `0f31f496a`, which is main plus this spec). While it is black the
camera's track reads `live` and sends no frames, a camera opened afresh in that browser gets none either (or fails with
`NotReadableError`), and a drawn video still plays. It lasts until the call ends. The stall is inside the browser; the
app's part is how often it opens the camera.

Runs (probe `.private/docs/p1890-black-picture-probe.spec.ts`, a copy of the P1857 probe with switches; Chrome's
stand-in camera; TEST; caller's window minimised):

| Setup | Black |
|---|---|
| Two windows, one browser (as before) | 11 of 580 |
| Same, 500 ms between stopping the ringing camera and opening the call's | 4 of 150 |
| Same, an audio call, both cameras turned on after it connects (no ringing camera at all) | 1 of 150 (no camera could open) |
| Same, the ringing camera handed to the call instead of a second one opened | **0 of 299** |
| Two browser processes, one person each | **0 of 249** |
| Bare page, two windows of one browser, each sending its camera through a local peer connection | 0 of 200 |

- **First question (one person, one device):** not seen. Two browsers gave 0 of 249 against about 2% in one; 0 of 249
  at 2% happens by chance about 6 times in 1000. All three of the founder's sightings were two windows of one Chrome
  (one private) sharing the built-in camera, the same condition.
- **Same-instant hypothesis: refuted.** A 500 ms gap does not lower the rate, and a call with no ringing camera at all
  still broke.
- **Handover:** with the ringing camera handed over, each person opens the camera once per call instead of twice
  (counted in each window: 1 and 1 against 2 and 2), and no picture went black in 299 calls. It removes the second
  opening, which is the moment the shared camera stalls; it does not fix the stall, so a camera turned off and on in a
  call still opens afresh. Experiment patch: `.private/docs/p1890-handover-gap-knobs.diff` (not production code).
- Not covered: the founder's 07:56 case, where one picture stayed fine while the other went black; Chrome's capture
  service logs nothing about the stall at normal log levels (checked with `--vmodule` on capture files).

## Reproduction Steps

1. TEST server, two test users in one DM with calls enabled. One Chromium test browser, two windows, Chrome's stand-in camera (`.private/docs/p1857-black-picture-probe.spec.ts`, a copy of `e2e/p1847-hidden-window-call.spec.ts`).
2. Window A presses the video call button (`chat-call-video`); A's camera preview shows while it rings.
3. Optionally minimise A (`PROBE_HIDE`, on by default).
4. Window B presses Accept.
5. Observe: within 20 s, B shows A's picture playing. In about 1 call in 6 to 9 it never does.

**Reproduction rate:** intermittent: about 2% of calls with two windows of one browser (11-18% on 2026-12-19); 0 of 249 with one person per browser.

## Expected Behavior

While a person's camera is on in a call, their picture shows live frames for as long as the call lasts.

## Actual Behavior

The picture is black for the rest of the call. The app's camera control still reads on, and nothing tells the person.

## Affected Files

Suspected (not yet shown):
- `src/app/contexts/use-direct-call-flow.ts:214-224`: on `in-call`, the held camera is stopped and `turnCameraOn()` is called in the same tick.
- `src/app/contexts/use-held-media.ts`: the ringing preview camera (`heldCam`, `takeMedia`, `releaseHeld`).
- `src/lib/calls/call-mic.ts:344` (`cameraOnSteps`) and `src/lib/calls/call-session.ts` (`publishCamera`): the engine's own camera open, clone and publish.

## Severity

**High** — the video in a video call is lost until the call ends, and turning the camera off and on cannot bring it back (a new camera in that browser is also black).

## Fix Approach

Answer the first question, then test the hypothesis against the probe. Two candidate changes: (a) leave time between stopping the preview's camera and opening the call's, or (b) hand the preview's camera track to the engine instead of opening a second one. If the cause turns out to be only the shared stand-in camera in a test browser, say so and propose closing this rather than building a fix.

## Acceptance Criteria

- [x] It is known, from runs, whether one person on one device can get the black picture or only two windows sharing a camera.
- [x] The cause is named from a run that shows it, or this is closed with the runs that rule out a real-user cause.
- [ ] (not applicable, closed without a fix) If fixed: the probe gives 0 black in 100 calls with the fix, against its earlier rate without it.
- [ ] (not applicable, closed without a fix) If fixed: a video call still opens the camera on connect, and the preview from the ring still shows while ringing.
- [ ] (not applicable, closed without a fix) If fixed: the call suites touching the camera still pass (`e2e/p1847-hidden-window-call.spec.ts` among them).
