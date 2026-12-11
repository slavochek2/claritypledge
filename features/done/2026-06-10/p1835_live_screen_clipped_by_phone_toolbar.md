---
status: all-done
type: bug
rank: 1
workstream: live
created_date: '2026-12-11'
tags: [live, mobile, layout, viewport]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
reproduce_artifact:
  test_file: e2e/p1835-android-viewport.spec.ts
  root_cause: "shell class 'h-screen h-dvh': Tailwind emits .h-screen after .h-dvh, so the shell stayed 100vh; the session wrapper's own h-screen did the same"
  confidence: high
  surfaces_in_scope: [live-session, live-free-mode, event-meeting-room, chats-shell]
  reproduced_at: 2026-12-11
completed_at: 2026-12-11
---

# P1835: On phones, the live session screen hides its bottom buttons behind the browser toolbar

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
| story list visible above the keyboard (picker open) | 158px | 162px |
| canary | **fails** ("Expected <= 644, Received 699") | **passes** |

Screenshots (2026-12-11): before, the mode switch is missing from the idle screen; after, it shows. With the keyboard
up, the first version of the fix showed only 82px of list (the page fit exactly, so the header and Speak took the
space above the keyboard). **Founder decision:** while the story search box has focus, Speak steps aside (CSS
`:has()` on the idle root) and returns on pick or blur; measured 162px visible after that. A global
`interactive-widget=resizes-content` viewport setting was tried and rejected: the page shrank to 255px and the list
got 10px.

## Cost Budget (tests count as traffic, metered-services rule 6)

The only new traffic is the opt-in real-phone canary (`e2e/p1835-android-viewport.spec.ts`, `P1835_ANDROID=1`); CI never
runs it, and the unit guard makes no requests.

- **Target:** the active TEST server, self-hosted today (`scripts/lib/active-test.sh` prints `selfhosted`): the
  fixed-price Compute Engine VM in the metered-services registry. A run adds no per-request charge there; its only
  cost is a few seconds of the VM's already-paid CPU and a few hundred KB of egress. If TEST is flipped to hosted, the
  same counts apply against the Supabase free-plan row.
- **Per invocation** (Playwright allows 1 local retry, so up to 2 attempts; numbers are for 2 attempts):
  - users: 2 created + 2 deleted per attempt = up to 4 + 4;
  - setup writes: 2 profile inserts, 6 story inserts, 1 session insert per attempt = up to 18, plus the same 18
    deletes in cleanup;
  - password sign-ins: the host helper tries up to 5 times and the partner helper up to 6 on rate limits, so
    2 x 11 = up to 22; `setTestSession` profile reads: up to 5 per attempt = 10;
  - app traffic: two live clients for about 70 seconds, the same reads and realtime messages as one two-party /live
    e2e run (tens of requests, well under 1 MB of egress);
  - logs: one line per failure.
- **Runs:** manual, about 5 per change to these screens and a handful of changes a month: about 25 a month. Worst case
  25 x 22 = 550 sign-ins, 100 users, 25 x 36 = 900 writes and deletes. 10x is 5,500 sign-ins and 1,000 users a month.
- **Against the limits:** on hosted TEST, 1,000 users is 2% of the 50,000 MAU row, and the CLI's auth limit
  (`supabase/config.toml` `sign_in_sign_ups = 30` per 5 minutes per IP) fits one invocation's 22, so runs are spaced
  5 minutes apart (one takes about 2 minutes). On self-hosted TEST these are counts against a VM, not a quota.

## Done-When

- [x] On the real phone with the toolbar showing, the live session screen is no taller than `innerHeight`, and no
      session button sits below the visible viewport (canary `e2e/p1835-android-viewport.spec.ts`).
- [x] Free mode and the event meeting room size from `dvh`/parent, not `vh`.
- [x] Browser check owed: seen on the real phone (S22 Ultra, Chrome, toolbar showing: innerHeight 643, 100vh 699, 100dvh 643), every button and input hit-tested reachable, screenshots read: free mode (slider and Speak freely visible); `/events/:slug/room` online room (Join meeting and Back to event visible, page scrolls); `/chats` list and a conversation (composer at y=630 of 643); `/transcribe` join page and the joined room (Pause and Stop visible, recording).
- [x] The 280px bottom padding applies only in states that render the rating drawer.
- [x] With the story picker open and the keyboard up, the story list keeps a usable height (162px visible above the keyboard on the phone; main 158px).
- [x] Before and after phone screenshots, story picker open, keyboard up.
