---
status: in-progress
type: bug
rank: 1
workstream: live
created_date: '2026-12-11'
tags: [live, mobile, layout, viewport]
disclosure: public
delivery_stage: fix
pipeline_ran: [create-bug, reproduce, fix]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
reproduce_artifact:
  test_file: e2e/p1831-android-viewport.spec.ts
  root_cause: "shell class 'h-screen h-dvh': Tailwind emits .h-screen after .h-dvh, so the shell stayed 100vh; the session wrapper's own h-screen did the same"
  confidence: high
  surfaces_in_scope: [live-session, live-free-mode, event-meeting-room, chats-shell]
  reproduced_at: 2026-12-11
---

# P1831: On phones, the live session screen hides its bottom buttons behind the browser toolbar

## Problem

On a phone, the live practice session screen is sized `h-screen` (100vh) inside the shell's `h-dvh overflow-hidden`
frame (P1388). On mobile Chrome, 100vh is the height *without* the toolbar, so whenever the toolbar is showing the
screen is taller than what is visible, the frame clips the overflow, and the bottom action buttons cannot be reached:
the frame does not scroll.

Measured 2026-12-11 on the founder's phone (S22 Ultra, Chrome 158): `innerHeight` 643, `100vh` 699, `100dvh` 643,
so 56px of the screen bottom is cut off. DevTools emulation at the same size reports 643/643/643: emulation cannot
reproduce this; only a real phone can.

## Sites

| Site | Today | In prod? |
|---|---|---|
| `src/app/pages/clarity-live-page.tsx` session wrapper | `h-screen` | yes, every /live session |
| `src/app/components/partners/free-mode-view.tsx` root | `h-[calc(100vh-120px)]` | yes, free mode |
| `src/app/prototypes/events/components/EventMeetingRoom.tsx` active room | `h-[calc(100vh-4rem)]` / `lg:h-[calc(100vh-5rem)]` | yes, `/events/:slug/room` (App.tsx route) for `online_cp` events |
| `live-mode-view.tsx` `CONTENT_LAYOUT` | 280px bottom padding in all 13 states | needed only in the 4 states that show the rating drawer |
| `live-mode-view.tsx` clean-idle split | `flex-[2]` / `flex-[3]` | the story picker gets 3/5 of an already short screen; with the keyboard up the list is a sliver |

Grep of `src/` for other fixed `100vh` heights (`h-screen`, `h-[100vh]`, `calc(100vh…)`): the only other `h-screen` is
`landing-v4.tsx`, a DEV-only route (`tree-routes.tsx`, `import.meta.env.DEV`), not in scope. `min-h-screen` uses grow
with content and scroll the page, so they do not trap controls.

## Root Cause

Two layers, both measured on the phone through the canary's ancestor-height probe:

1. **The shell was never `dvh`.** `clarity-landing-layout.tsx` gives /live and /chats `h-screen h-dvh`, meant as a vh
   fallback followed by dvh. Class order in markup decides nothing: the stylesheet decides, and Tailwind emits
   `.h-screen` after `.h-dvh`, so `height: 100vh` won. The shell, `main`, `body` and `html` all measured 699px in a
   643px viewport. P1388's dvh fix has therefore never taken effect, on /live **and** on /chats.
2. **The session wrapper also used `h-screen`**, so fixing only the shell would still leave it 699px.

Fix: shell `h-dvh` alone; session wrapper `h-full`; free mode `flex-1 min-h-0`; event room `calc(100dvh-…)`.

## Evidence (real phone, Chrome 158, toolbar showing)

| | main (before) | this branch (after) |
|---|---|---|
| session screen height / innerHeight | 699 / 643 | 643 / 643 |
| buttons below the visible viewport | Open mode, Guided mode (y=679) | none |
| story list zone, picker open | 314px | 398px |
| canary | **fails** ("Expected <= 644, Received 699") | **passes** |

Before screenshots: the mode switch is missing entirely from the idle screen. After screenshots were not captured:
another app came to the front of the phone during the after run (the DOM measurements came from the test's own tab and
are valid).

## Done-When

- [x] On the real phone with the toolbar showing, the live session screen is no taller than `innerHeight`, and no
      session button sits below the visible viewport (canary `e2e/p1831-android-viewport.spec.ts`).
- [x] Free mode and the event meeting room size from `dvh`/parent, not `vh`.
- [ ] Browser check owed: free mode and `/events/:slug/room` on the real phone (code changed, not yet seen on a device); /chats composer with the toolbar showing (the shell fix changes it too).
- [x] The 280px bottom padding applies only in states that render the rating drawer.
- [x] With the story picker open and the keyboard up, the story list keeps a usable height (314px to 398px on the phone).
- [ ] Before and after phone screenshots, story picker open, keyboard up. (Before: done. After: owed, phone was taken by another app.)
