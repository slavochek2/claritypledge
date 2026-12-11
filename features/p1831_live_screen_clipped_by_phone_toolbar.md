---
status: today
type: bug
rank: 1
workstream: live
created_date: '2026-12-11'
tags: [live, mobile, layout, viewport]
disclosure: public
delivery_stage: reproduce
pipeline_ran: [create-bug, reproduce]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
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

Hypothesis (confirmed by measurement on the device, above): fixed `100vh` heights inside a `100dvh` frame with
`overflow: hidden`. The fix is to size from the parent (`h-full` / `flex-1 min-h-0`) or from `dvh`, never from `vh`.

## Done-When

- [ ] On the real phone with the toolbar showing, the live session screen is no taller than `innerHeight`, and no
      session button sits below the visible viewport (canary `e2e/p1831-android-viewport.spec.ts`).
- [ ] Free mode and the event meeting room size from `dvh`/parent, not `vh`.
- [ ] The 280px bottom padding applies only in states that render the rating drawer.
- [ ] With the story picker open and the keyboard up, the story list keeps a usable height.
- [ ] Before and after phone screenshots, story picker open, keyboard up.
