---
status: rejected
type: bug
rank: 394
workstream: calls
created_date: '2026-12-09'
tags: [calls, video, android, listening-game]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: sonnet
exec_effort: medium
driver: anomaly
spec_review_hash: 6e996aebe5e50c870c40588e10f333f208edf3ea85b595af8f016333045c1f62
spec_review_vendors: [gemini]
---

# P1806: A phone held upright looks pixelated in a call's grid tile

> **Closed unshipped 2026-12-18 (founder).** [P1857](../p1857_calm_call_screen_phone_and_desktop.md) D60 covers upright
> pictures on a desktop and rewrote the code this fix patches. The code stays on branch
> `feature/p1806-portrait-call-video-cropped` (de42a57b7). Handed to P1857: the people beside a shared screen, the phone's
> own crops, and the real-phone check with the received frame size (H2).

## Problem

> Founder report, 2026-12-09, verbatim: the phone's video seen on the Mac is "very bad and very pixelated".

**Situation:** A one-on-one call on TEST between a Mac browser and the Android app (Samsung S22 Ultra, Android 16
WebView). The call had the Listening Game on, so it used the meeting room stage (decisions.md 2026-12-04, P1776): two
equal 16:9 tiles side by side. Screenshot: the founder's `Screenshot at Dec 09 13-54-23.png` (kept in their local
screenshots folder). The phone's face fills its tile, cap and chin cut off, visibly blocky.

**Cause (H1, confirmed by code, browser source and geometry; not yet by live call stats):**

1. The phone app runs upright: its WebView reported `screen.orientation.type = portrait-primary` (read over the
   app's debug connection on 2026-12-09).
2. Every camera is captured at most 640x360 (`CALL_CAMERA_CONSTRAINTS`, P1711 D5). Chromium applies that limit
   "as if the device was never rotated" and swaps width and height back afterwards
   (`third_party/blink/renderer/modules/mediastream/video_track_adapter.cc`, `CalculateDesiredSize`, read on Chromium
   main 2026-12-09). An upright phone therefore sends at most **360 wide x 640 tall**.
3. Grid tiles are always 16:9 (`fitTileSize` in `src/app/components/calls/call-stage-listening.ts`) and draw every
   video with `object-cover` (`src/app/components/calls/call-tile.tsx`, `TileMediaAndStatus` and `CompactPinnedTile`).
4. Cover fills a 16:9 box from a 9:16 picture by keeping only a 360x202 strip, **68% of the frame thrown away**, and
   magnifying the rest. In the screenshot the tile is about 731x410 CSS px at device pixel ratio 2, so each source pixel
   is drawn about 4 device pixels wide. A Mac camera (640x360, landscape) in the same tile is drawn about 2.3 device
   pixels wide and loses nothing.

The one-on-one stage without the game (`DirectStage` in `CallStage.tsx`) already shows the other person with
`object-contain`, so this only happens on the grid stage, which P1776 made the default for game calls.

**Ruled out:**
- *The receiver asks for a low-quality layer:* there is one layer only (`simulcast: false`, `CALL_ROOM_OPTIONS`).
- *A media server bandwidth cap:* the call engine is LiveKit Cloud, not the self-hosted TEST server. app-test's
  served `connect-src` (read 2026-12-09) allows the engine only at `*.livekit.cloud`; its one other `wss` host is the
  self-hosted Supabase. No per-track limit is configured beyond our own 500 kbit/s.

**Still open (H2, UNVERIFIED):** the phone's encoder may have lowered the resolution further on its uplink (WebRTC
reduces frame size under bandwidth or CPU pressure). It cannot be read after the call. The UAT step below reads it.

## Appetite

Blast radius: normal. Every grid-stage tile (game calls of any kind, group calls, online event rooms) draws its video
through the changed code. Only a picture whose shape differs from its tile changes. Reversibility: git revert, nothing
stored. Decision density: zero for this fix. Raising the capture cap is a separate founder decision (Open Questions).

## Invariants

- **Tiles keep their size and position.** Every game call uses the meeting room stage with equal tiles
  (decisions.md 2026-12-04, P1776), and P1776's e2e compares one-on-one and event tile boxes in whole pixels. This
  fix changes how a picture sits inside its tile, never the tile.
- **No change to what is sent or received.** Capture size, bitrate, simulcast and codec stay as P1711 D5 set them,
  so the data estimates in `docs/technical/metered-services.md` stay true.

## Solution

A grid tile shows the whole picture when the picture is upright: a video taller than it is wide is drawn with
`object-contain` (bars at the sides, in the tile's existing background). A landscape video keeps `object-cover`
exactly as today. The choice follows the video's own reported size and updates when it changes (a phone turned
sideways mid-call sends landscape again). It is read from whichever video element the track is attached to: switching
into or out of a live round's pinned card replaces that element, and the new one must get the right fit too.

What this buys, honestly: contain does not add detail. An upright 360x640 picture in the Mac tile above draws about
230x410 CSS px, about 1.3 device pixels per source pixel instead of about 4, with the whole head shown, but it fills
about a third of the tile. A picture both large and sharp needs more source pixels, which is the founder decision
below.

This applies to everyone's tile in the grid, your own included: on the phone, your own upright camera is cropped the
same way today.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Bars beside an upright picture look emptier than a filled tile, and the face is smaller | ACCEPT | The same trade `DirectStage` already makes; the founder judges it at UAT against the cap decision below |
| The video's size is unknown until its first frame, so the first frame could draw cropped | ACCEPT | Cover until the size is known, then switch; at most one frame |
| H2: the phone's encoder also lowers resolution, so the picture is still soft after this fix | MITIGATE | The UAT step reads the received frame size; if it is below 360x640, a follow-up spec covers the sender |

**Non-Goals**
- Do NOT change `CALL_CAMERA_CONSTRAINTS`, `CALL_VIDEO_MAX_BITRATE`, simulcast or the codec (P1711 D5; cost).
- Do NOT change tile sizes, the grid arrangement, or the 16:9 tile shape.
- Do NOT change the pinned card tiles of a live round on a phone (`CompactPinnedTile`, portrait cards), the
  minimised floating window, or the self-view in `DirectStage`. The cards and the floating window shrink the picture
  rather than magnify it. Known limit: they still crop an off-shape picture.

## Acceptance Criteria

- [ ] In a game call between a Mac and the Android app with the phone upright, the Mac shows the phone's whole
      picture in its tile (head and shoulders, nothing cut at top or bottom), with bars at the sides.
- [x] In the same call, the phone shows the Mac's landscape picture filling its tile, as before. _Evidence (2026-12-09):
      the gate fixture at 375x667 and 320x640 with a real 640x360 canvas stream in the tile's video element computes
      `object-fit: cover`, no horizontal overflow (`test-results/p1806-shots/mobile-375-…`, `mobile-320-…`). Until
      this ships, the phone app itself runs the deployed TEST build, which already fills._
- [ ] With the phone's auto-rotate on (the app does not lock orientation), turning the phone sideways mid-call makes
      its picture fill the Mac's tile again; turning it back shows it whole.
- [x] Tile sizes and positions are unchanged: P1776's one-on-one vs event fixture e2e still passes. _Evidence:
      `e2e/p1776-listening-chat-calls.spec.ts -g "one-on-one call layout on the gate fixture"`: 30 passed (2.4m);
      `FUNCTIONS: started-on-other-code` (TEST holds other branches' functions; this branch changes none and the
      fixture uses fake members)._
- [x] A component test renders a tile with a video, reports an upright size on the video element's own resize event,
      and sees it drawn whole; a landscape size stays filled; the test fails when the fit rule is removed. _Evidence:
      `src/tests/p1806-portrait-video-fit.test.tsx` 5/5; before the fix 3 failed (upright drawn with cover); with the
      hook's element key removed from its dependencies, the pinned-card replacement test fails. In a real browser the
      tile's own events switch a 360x640 stream to `contain` and keep 640x360 on `cover` at 1280, 375 and 320 px._
- [ ] Browser check owed: a real call with the game on, the Mac on this branch (`http://localhost:5600`, TEST) and the
      Android app with the phone upright — the phone's whole picture on the Mac (AC 1), sideways and back (AC 3), and
      the `webrtc-internals` reading (below).
- [ ] UAT stats (H2): during the call, `chrome://webrtc-internals` on the Mac shows the phone's inbound video
      `frameWidth` x `frameHeight`. Recorded here: 360x640 closes H2; anything smaller opens a sender follow-up.

## Open Questions

1. [FOUNDER DECISION: capture quality vs data. P1711 D5 caps every camera at 640x360 and 500 kbit/s as a cost
   estimate (5 MB a minute per camera received). An upright phone's picture is then 360 px wide. A higher cap
   (for example 1280x720 at about 1.2 Mbit/s) would look sharper and cost about 2.4 times the video data on the
   metered plan. Not part of this fix.]

## Related

- [P1711](../done/2026-06-10/p1711_in_app_calls_in_rooms_step_two.md): D5 capture and bitrate caps; D24 the call screen
- [P1776](../done/2026-06-10/p1776_listening_game_in_chat_calls.md): every game call uses the meeting room stage
- [P1746](../done/2026-06-10/p1746_meeting_rooms_for_online_events.md): the grid arrangement
