---
status: week
type: bug
rank: 440
severity: high
workstream: calls
date_reported: 2026-12-21
created_date: 2026-12-21
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [calls, camera, video, race]
disclosure: public
delivery_stage: create-bug
pipeline_ran: [create-bug]
---

# P1890: In a call, a person's camera picture turns black while the camera is on

## Summary

During a direct video call, a camera picture sometimes goes black and stays black until the call ends, while the app
still shows the camera as on. Filed from INBOX-590; found during P1857 (D88, R1), and main has it too.

## Root Cause

Under investigation. What is known (P1857 spec, "The black picture (D88)" and "The black camera (R1)"):

- **Made to happen in a test (2026-12-19):** two windows of one Chromium test browser, sharing Chrome's stand-in
  camera, the caller's camera on from the ring (`chat-call-video`). Black in 6 of 33 calls on main and 10 of 90 on the
  P1857 branch, with a window hidden or both showing.
- **While it is black:** the camera's track reads `live`, not muted, and sends no frames. A camera opened afresh with
  `getUserMedia` in that browser also gets no picture. A canvas-drawn video still plays, so drawing is not the cause:
  the browser's camera has stalled. It lasts until the call ends, and the next call is fine.
- **Without a call:** the same open/stop/reopen sequence on a bare page (one or two windows, same millisecond or 300 ms
  apart, new camera opened before the old one stops) gave 0 black in 700 tries. A real call is needed.
- **Seen by the founder three times** on a computer with the built-in camera (2026-12-17, 2026-12-18 14:26, and the
  07:54-08:02 run in P1857), two windows on one computer, with Google Meet possibly holding the camera too. At 07:56
  one picture stayed fine while the other was black, which the test runs have not shown.
- **Hypothesis to test first:** when the call connects, `use-direct-call-flow.ts` stops the ringing preview's camera
  (`stopStream(heldCam.current)`) and calls `turnCameraOn()` in the same tick, so the engine opens a second camera
  while the first is still being let go.
- **First question:** can one person on one device get this, or only two windows sharing one camera?

## Reproduction Steps

1. TEST server, two test users in one DM with calls enabled. One Chromium test browser, two windows, Chrome's stand-in camera (`.private/docs/p1857-black-picture-probe.spec.ts`, a copy of `e2e/p1847-hidden-window-call.spec.ts`).
2. Window A presses the video call button (`chat-call-video`); A's camera preview shows while it rings.
3. Optionally minimise A (`PROBE_HIDE`, on by default).
4. Window B presses Accept.
5. Observe: within 20 s, B shows A's picture playing. In about 1 call in 6 to 9 it never does.

**Reproduction rate:** intermittent (about 11-18% in the test above; rare for a person).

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

- [ ] It is known, from runs, whether one person on one device can get the black picture or only two windows sharing a camera.
- [ ] The cause is named from a run that shows it, or this is closed with the runs that rule out a real-user cause.
- [ ] If fixed: the probe gives 0 black in 100 calls with the fix, against its earlier rate without it.
- [ ] If fixed: a video call still opens the camera on connect, and the preview from the ring still shows while ringing.
- [ ] If fixed: the call suites touching the camera still pass (`e2e/p1847-hidden-window-call.spec.ts` among them).
