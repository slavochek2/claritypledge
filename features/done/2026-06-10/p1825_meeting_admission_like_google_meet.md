---
status: all-done
type: story
rank: 403
workstream: clarity-chat
created_date: '2026-12-10'
tags: [clarity-chat, meetings, calls, p1748]
disclosure: public
depends_on: [p1748, p1820, p1787, p1793]
related: [p1748, p1820, p1787, p1793, p1826, p1827]
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: f6628443adad8af9f9528ec44ef7ee68fbad5b8fb9cc28fbc9b48bb7e8a7d1ba
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-12
---

# P1825: Letting people into a meeting works like Google Meet, and a host waiting alone is not cut off

## Problem

**Situation:** P1748 (meeting chats) and P1820 (meetings start and fill like Google Meet) are built on
`feature/p1748-meeting-mockups` and await the founder's test. A person with a meeting's copied link asks to
join and sees "Please wait until {host} lets you in". The host sees a small `1 waiting · Let in` bar above the
call controls and in the meeting chat, re-read every few seconds while the tab is in front, with no sound and
no other notice (P1748: "There is no push").

**Complication:** In founder UAT on 2026-12-10 two things went wrong:

1. **The host was thrown out of their own meeting after a few minutes.** The server's call sweep ends a group
   call once one person has been alone for 5 minutes (since P1711), and an ad hoc meeting is a group call. A
   host who starts a meeting and waits for a guest, or for a knock, is ended with "The call ended because you
   were alone." P1787 (built in w17, not shipped) adds "Are you still there? [Stay]" after 20 minutes, but its
   founder decision of 2026-12-09 limits it to event meetings, in the server sweep and in the browser dialog
   (`AloneCheckDialog` reads `call.eventMeeting`), so ad hoc meetings keep the 5-minute cut.
2. **Admission does not look or feel like Google Meet.** The founder compared it side by side with a real
   Meet call and annotated four screenshots: the guest waits on a screen with their own camera showing; the
   host gets a "1 guest waiting" chip at the top right; the People panel shows a section "Waiting to be
   admitted" above "In the meeting", with an Admit button per person.

> Founder, 2026-12-10: "when the person wants to join the call, he asks and then he waits and then the other
> one has to admit him. But I think the admission better done as in Google Meet, don't you think? … Should we
> copy them as much as possible? How do we do that?"

> Founder, 2026-12-10: "I was just a few minutes and already kicked out of my call, my own call."

**Question:** Make the admission flow match Google Meet's screens, placement and wording, and stop ending an
ad hoc meeting while its host waits alone, without changing who may get in.

## Appetite

Blast radius: medium. It touches the meeting call screen, the guest's waiting page and the server's call
sweep, which every group call passes through. Reversibility: low for the sweep (a migration replacing a
function that P1787 also replaces; landing order matters), medium for the client (git revert). Decision
density: low. The founder chose "copy Google Meet as much as possible" and said yes to 20 minutes with Stay
for every meeting on 2026-12-10; the remaining choices follow from those two rulings and the design system
(see Solution).

## Solution

**Build order (review fold, both reviewers).** P1825 is built on `main` **after** P1748 + P1820 and P1787 have
shipped. Reason: its client work rewrites P1748's waiting bar and guest page, and its sweep change replaces the
function P1787 also replaced. **Status at /dev (2026-12-11):** P1748, P1820, P1787 and P1796 are all on `main`
(`features/done/`). P1793 replaced the sweep again after this spec was written (`20261210094729`, one-on-one alone
5 minutes), and its header requires P1825 to start from that file's definition; P1826/P1827 raised the call cap to 30.

**How we copy Meet (founder ruling 2026-12-10, agent's recommendation accepted):** copy the screens, their
placement, the order of what appears and the wording. Do not copy Google's illustrations, colours or logo;
everything is drawn with our design system (blue actions, our components). Where Meet carries things that
serve Google's scale (abuse-report notices, enterprise host controls), skip them. The layout rules are in the
UI Contract below; the founder's annotated Meet screenshots (on the founder's machine, not in this public
repo) are for the founder's own side-by-side check at UAT.

### 1. A meeting with one person in it ends after 20 minutes and a Stay, not after 5 minutes

Founder decision 2026-12-10 (answering "every meeting gets 20 minutes plus Stay? Yes or no": "yes … go
forward"): **every meeting** uses P1787's alone check. "Every meeting" is an event meeting (P1787's
`v_is_event_meeting`) **or** a chat of kind `circle`, which P1748 created for meetings made by people only;
plain group chats are kind `group` and are not affected. The sweep's condition becomes "event meeting, or the
call's chat has `chat_conversations.kind = 'circle'`". After 20 minutes alone: "Are you still there?" with
one button, Stay, and a 60-second countdown; Stay restarts the 20 minutes; no answer ends the call; anyone
joining resets the clock; the server enforces it, so a closed laptop is also ended. One-on-one calls and `group`
calls keep 5 minutes alone (one-on-one since P1793, end reason `hung_up`).

Built as one migration on this spec's branch that replaces the sweep function from main's latest definition
(**P1793's**, `20261210094729`; the file header names it as the diff base) with the widened condition. The widening
is a **separate flag** used only by the alone branch (`event meeting OR kind = 'circle'`); `v_is_event_meeting` keeps
driving the event-hours (`ends_at`) block unchanged, so an ad hoc meeting never gets an event's close time (review
fold, GLM M5). P1787's Stay function (`chat_call_still_here`) has no event check (verified) and needs no change. In the
browser, P1787's `isAlone` (alone-check-model) shows the dialog only when `call.eventMeeting`; the call must also learn
that its chat is a meeting (kind `circle`) and `isAlone` read either. The sweep is tested like P1793's: an integration
test against TEST that backdates `chat_call_watch.alone_since` and calls `chat_call_sweep_call` directly (kept at 6 and
20 minutes, ended past 21 with no Stay, kept past 21 with a Stay inside the last 21 minutes, `group` still ended past 5).
P1787's spec is not edited; this spec and `docs/decisions.md` (via `/kdd`) hold the widened ruling.

### 2. The guest waits like in Meet

After "Ask to join", the waiting page shows:
- the guest's own video tile, camera **off** by default (their initials on a dark tile, as a call tile shows
  a camera-off person), with mic and camera toggles below it;
- the line "Please wait until a meeting host brings you into the call" (Meet's wording) and a spinner;
- Cancel.

The **mic** toggle starts **on** (review fold, Gemini 4; agent decision under "copy Meet": Meet's lobby defaults the
mic on). It is a choice only: the waiting page never opens the microphone, so waiting asks for no microphone
permission and a guest who touches nothing joins unmuted, exactly as a member joining today. If the browser already
reports the microphone refused (the Permissions API, which never prompts), the mic toggle shows off with "Blocked".

States (review fold, Gemini 6 and GLM M3): **waiting** is the only state with the tile, the toggles and Cancel.
**declined** keeps P1748's screen (host avatar, "{host} didn't let you in"); **full** keeps P1748's screen
("This meeting is full", no avatar); **gone** (the link stopped working while they waited) shows P1748's "This
meeting link no longer works". A failed **first** read keeps P1748's "We couldn't reach the meeting" with Try again
(no tile: nothing is known yet). A failed **action** while waiting (Cancel did not reach the server) keeps the waiting
screen, its tile and its tracks, with P1748's inline error, because the guest is still waiting on the server. This
replaces P1748's "Please wait until {host} lets you in" and its host avatar on the waiting state; the waiting line
names no person, so a host change while they wait changes nothing on the waiting screen.

Media rules:
- Turning the camera on asks the browser for permission then. Refused: the toggle shows off with "Blocked"; no
  camera: "No camera". Waiting carries on normally either way.
- Every track the page opened is **stopped** when the waiting state ends for any reason (Cancel succeeded,
  declined, full, gone, let in) and when the page unmounts, so the camera light never stays on.
- When let in, the page stops its own tracks first, then opens the call passing only the two choices (mic
  on/off, camera on/off); the call acquires the devices itself. Tracks are never handed over. This needs a
  `camera` choice on the call's join options next to the existing `muted` (the call turns the camera on after
  joining when it is chosen). A guest who becomes a member without ever seeing the waiting screen joins as today.
- While the guest's tab is hidden, reading pauses as today; when they come back the next read takes them in.

### 3. The host is told like in Meet, wherever they are in the meeting

Shown to the meeting's host only (P1748's host, including a member who became host after the creator left;
the existing re-check of who is host keeps running). Nobody else sees the chip, the popup or the waiting
section.

- A **chip at the top right of the call**: "1 guest waiting" / "{n} guests waiting"; hidden at 0. Pressing it
  opens the People panel. Our colour: the blue outlined (secondary) style, never green, because it is a
  control and green is for success only.
- A **popup** when someone new starts waiting: "{name} wants to join this call" with **Admit** and **View**
  (Meet's wording). If two new people arrive in the same read: "{name} and 1 other want to join"; three or more:
  "{name} and {n} others want to join"; both with **View** only. It closes on View, on a successful Admit, or after
  8 seconds. If Admit is refused, the 8-second timer stops and the popup stays with the refusal line P1748 uses
  ("{name} can't join", or "This meeting is full") until dismissed; if the request fails (network or server), the
  timer stops too and it shows "Couldn't update the list. Please try again." with Admit enabled again. If the person
  is no longer waiting (they cancelled, or were let in or denied elsewhere: Let in answers `gone`), the popup closes
  and the list re-reads. A refusal is also kept in the People panel's waiting section (Solution 4), so a popup
  replaced by a newer one loses nothing. One popup at a time; a newer one replaces it. A short chime plays once per
  popup (Meet plays one), never when the host's tab is hidden.
- **"New"** means a person who was not in the previous read. Someone who leaves the list (cancels) and asks again
  counts as new again (review fold, Gemini 9).
- A knock read while the host is away from the full call screen (call minimised, or floating window open with the
  main tab hidden) shows no popup and plays no chime then; when the host returns to the full call screen, one popup
  appears for anyone still waiting who has not had one (none if they return straight onto People).
- The popup has a close (×) too. While the People panel is open, no popup and no chime (the host already
  sees the list there). On phones, P1820's ready card hides while a popup shows. A chime the browser refuses
  to play is ignored; the popup still shows.
- The `1 waiting · Let in` bar is removed **from the call** (chip, popup and panel replace it). In the
  meeting chat outside a call the bar stays as P1748 built it, but reads the **same** waiting list as the call (one
  shared store, one read every few seconds, the stale-read guard from Solution 4), so a meeting chat open behind
  the call never polls a second time or shows a different list (review fold, Gemini 11).

### 4. The People panel lists waiters like Meet

The call's People panel (`CallPeoplePanel`, which already carries P1820's Add people row) gets a section
**"Waiting to be admitted"** with its count, above **"In the meeting"** with its count. Each waiter: avatar,
name, **Admit**, and a menu holding **Deny** (P1748's Decline, renamed to Meet's word). With two or more
waiting, **Admit all** at the section's head. The waiting section sits above the panel's search and is never
filtered by it; Admit all always means every waiter.

**Shape (review fold, Gemini 8).** The sections and their headings appear only to the host and only while someone
waits or a notice is shown; otherwise the panel is exactly as today. While they show, the panel's heading reads
"People" without a count (each section carries its own). The waiting section has its own scroll area capped at
about 40% of the panel's height, so many waiters never push the search and "In the meeting" off screen.

**Notices.** A refusal or failure shows as a line in the waiting section ("{name} can't join", "This meeting is
full", or "Couldn't update the list. Please try again.") until the next action, and keeps the section visible even
when nobody is left waiting. A refused person drops off the list (P1748's server declines a blocked ask), so the
notice lives on the section, not on a row. `gone` (no longer waiting) shows nothing and re-reads the list.

**One row's Admit or Deny:** that row's buttons are disabled while its request runs.

**Admit all:** disables every Admit and Deny in the section while it runs; admits one person at a time
through P1748's Let in; **stops at the first "full"** and shows "This meeting is full" once; also stops at the first request
failure (network or server) with "Couldn't update the list. Please try again."; collects every other refusal
and shows them together ("{name} can't join", one line each) instead of overwriting; a read that started
before a press never undoes that press's result. That guard exists on the guest page today (P1748 round 14);
the host's waiting bar has none, so the host side needs it new.

### 5. When the host learns about a knock

P1748 ruled no push and reads the waiting list every few seconds **while the tab is in front**. This spec
keeps the reading but changes where it runs: it runs for the whole call, including when the call is
**minimised** (the in-app small call pill) or **popped out** (the browser's floating window, P1796). While
the floating window is open the main page is often hidden, so for a host with the floating window open the
reading continues while hidden. The floating window shows the chip only (no popup, no panel); pressing it
brings the full call back with the People panel open (and asks the browser to bring the call tab forward). The
minimised pill shows "· {n} waiting" after its title; pressing the pill while someone waits opens the full call on
People, and while nobody waits it opens the call as today. Because the call screen unmounts when minimised, the
reading and the "open on People" request live above it (the call provider and a small store), not in the screen
(review fold, Gemini 7). Reading stays paused when the tab is hidden and no floating window is open, as today.
Push (Realtime) stays out of scope (Open Question 1).

### 6. The meeting call's top bar is one row (Open Question 4, folded in)

In a meeting call (chat kind `circle`) the top bar becomes one row, left to right: Minimise, Pop out, the title with
(i) (host only, as today) and the timer under it, then on the right the waiting chip (host, when someone waits) and the
people button. This frees the centre the title used to hold and gives the chip its place beside the people button
instead of colliding with it (review fold, Gemini 3). One-on-one, `group` and event calls keep their top bar
unchanged. Below the `sm` breakpoint (375px, 320px) the title truncates first and the chip shows an icon and the
number only, its full text ("1 guest waiting") kept as its accessible label, as Minimise already drops its word on
phones; so Minimise, Pop out, the chip and the people button never wrap or overflow. This is the founder's UAT note of 2026-12-11 ("a bit cluttered") with the
layout proposed in Open Question 4.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Widening the alone rule lets a forgotten meeting run 21 minutes instead of 5, spending free-plan minutes | ACCEPT | One person's minutes for 16 extra minutes at most, then Stay is needed; founder chose this 2026-12-10 |
| Two branches replace the sweep function and overwrite each other on TEST | MITIGATE | Built from main's latest definition, P1793's (Build order); re-checked against main before the migration is applied |
| This spec's client work collides with P1748's branch | MITIGATE | P1748 + P1820 shipped before /dev (Build order) |
| Reading while hidden (floating window open) adds server reads | ACCEPT | Only the host, only with the floating window open, one read every few seconds |
| The camera preview asks for permission before the person is let in | ACCEPT | Waiting works without it; Meet does the same |
| Camera light left on after cancel or refusal | MITIGATE | Tracks stopped on every exit (Solution 2) |
| A chime sounds during a live conversation | ACCEPT | Founder asked to copy Meet, which chimes; limited to one per popup, none while People is open |
| Copying Meet's layout too closely reads as imitating Google | MITIGATE | Our design system draws everything; no Google art or colours |
| Copying Meet's short UI phrases word for word | ACCEPT | Generic interface phrases the founder asked to copy; no logos or artwork |
| Admit all passes the meeting's cap (the call cap, 30 since P1827) | MITIGATE | One server call (`circle_let_in_all`, /finish round 1) that runs P1748's Let in for each person in order under its locks and stops at the first "full" |

## Cost Budget

Added at /finish round 1 (Opus and Codex, HIGH: the design reads Supabase from a timer, lengthens alone calls and
adds e2e users, and had no budget). Services: Supabase (registry row "Supabase, Free plan") and LiveKit (registry row
"LiveKit Cloud, Build plan"). One read of the waiting list (`circle_waiting`, at most 20 rows) is taken as 1.5 KB
egress (about 0.5 KB headers plus at most 20 rows of about 50 bytes); one Let in call as 0.5 KB.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | Host: 3600 s / 4 s = 900 waiting-list reads per hosted hour of a meeting call, plus 1 read when reading starts. Admit all: 1 call per press (was 1 per waiting person). Guest: unchanged from P1748 (one read every 4 s while waiting with the tab visible) | 900 x active meeting hosts in that hour | Admission e2e: 5 users created and 5 deleted, about 7 tests x 2 to 4 browser pages, about 300 reads (5 min x 15 reads/min x 4 pages). Alone integration: 2 users created and deleted, 6 sweep calls. Admit-all integration: 2 + 3 + (cap - 2) + 2 + 3 + 2 = cap + 10 users created and deleted (case b fills a meeting to one below the cap), 4 batch calls plus the reads that check them |
| Egress (bytes) | 900 x 1.5 KB = 1.35 MB per hosted hour | 1.35 MB x active meeting hosts | about 300 x 1.5 KB = 0.45 MB, plus page loads (unchanged from any e2e run) |
| Log lines | None provoked; a refused Let in returns a value (`full`, `blocked`, `gone`), not an error. A waiting-list read that keeps failing reports once per meeting per page load (P1730 cap), not once per 4 s read | at most 1 per failing meeting per page load | 0 provoked |
| Service unit: LiveKit participant-minutes | A host left alone in a meeting: up to 21 instead of 5 minutes before the sweep ends it, so at most 16 extra participant-minutes per unattended meeting, and 20 more for each Stay pressed | 16 x unattended meetings in that hour | Admission e2e: the host connects to the real call for the whole run (about 5 minutes) and 3 admitted guests for its last 2 or 3, so about 5 + 3 x 3 = 14 participant-minutes per run. Alone integration: no media; its synthetic connections join at the sweep's own now, so each of its 3 cases credits 1 minute to TEST's call meter (3 per run; a backdated join credited about 39 each until /finish round 2) |

1. **Fits the plan limit today?** Supabase egress per month = 1.35 MB x hosted meeting hours per month + 0.45 MB x
   e2e runs per month, against the 5 GB Free-plan egress on the organisation's own row (prod's and TEST's are
   separate since P1538). LiveKit = 16 x unattended meetings per month, against the 5,000 participant-minutes on
   the Build plan row, which P1711's pass refusal at 90% already guards. Verdict: **fits**. The current values come
   from each row's "Where usage is read" and stay out of this file.
2. **Fits at 10x?** Yes for Supabase egress (13.5 MB per hosted hour at 10x the hosts). LiveKit at 10x depends on
   the minutes calls already spend, which P1750 owns. P1825 adds at most 16 minutes per unattended meeting, and
   the P1711 refusal holds the cap.
3. **Upgrade if not:** Supabase Pro ($25/month) and LiveKit Ship ($50/month), as their registry rows give.

**Rule 2 (polling needs a written reason):** P1748 chose polling over push for the waiting list. Realtime on
`chat_circle_requests` would need a host-only filtered channel with RLS. Open Question 1 keeps push out of scope,
and a knock answered 4 seconds late is acceptable.

**Rule 3 (a hidden tab makes no requests):** Solution 5 reads while the main tab is hidden when the floating
window is open. Founder decision (2026-12-11): keep it, recorded as rule 3's third exception: the host of a meeting
call with the floating window open, at most 900 waiting-list reads per hosted hour plus one meeting-info read when
the call goes live (decisions.md 2026-12-11 [product], P1825).

Other requests now need a visible tab: the meeting-info re-read after a change heard while hidden waits until the tab
is shown, and the alone check's still-here write is skipped in a hidden tab (sending it later would push the sweep's
end out by up to 20 minutes).

**Rule 1 (bulk operations as one batch):** Admit all is one server call, `circle_let_in_all`. Each P1825 test lane
deletes its users in one `deleteTestUsers` batch.

**Rule 5 (error-driven control flow is counted):** none is used. A failing waiting-list read is retried by the next
tick (bounded: one read in flight, one per 4 s), and reports once per meeting per page load (decisions.md 2026-11-25).

**Rule 6 (tests count as traffic):** counted in the table above. The browser run's minutes come out of the one LiveKit allowance the whole account shares (registry row), so it runs only when asked (`P1825_LIVE=1`), never in a plain e2e run.

**Non-Goals**
- Do NOT change who may ask, the meeting's cap, blocks, the link, email invites or Add people (P1748, P1820).
- Do NOT add a push channel for the waiting list (Open Question 1).
- Do NOT change one-on-one or `group` call ending rules.
- Do NOT restyle the rest of the call screen beyond the chip, the popup, the People panel section and the meeting
  call's top row (Solution 6); one-on-one, `group` and event call screens are untouched (Open Question 2).
- Do NOT edit P1787's or P1748's spec files; the widened ruling lives here and in `docs/decisions.md`.

## Acceptance Criteria

- [x] A host alone in an ad hoc meeting is still in the call after 6 minutes; at 20 minutes "Are you still
      there?" appears with Stay and a 60-second countdown; Stay keeps the call; no answer ends it; the server
      also ends it with the tab closed (the 6-, 20- and 21-minute server values and Stay are asserted by an
      integration test against TEST that backdates `alone_since` and calls the sweep directly; the browser
      dialog for a meeting chat is asserted by a component test with fake timers).
- [x] An event meeting behaves as P1787 specifies; a one-on-one call ends after 5 minutes alone as `hung_up`
      (P1793); a `group` call still ends after 5 minutes alone (tested, same integration test).
- [x] A guest who asks to join sees their own tile (camera off), the toggles (mic on), the waiting line and
      Cancel; camera refused or missing shows the hint and they still wait; every track the page opened is
      stopped after Cancel, declined, full, gone and unmount; once let in, the call opens with the mic and
      camera they chose (component tests with a stubbed media API).
- [x] While in the call, with its tab in front, the host sees "1 guest waiting" at the top right on the read
      after the guest asks (reads every 4 seconds), and the popup "{name} wants to join this call" with Admit
      and View and one chime; Admit lets the person in; View opens the People panel; two knocks in one read show
      one combined popup ("{name} and 1 other want to join"); a refused Admit keeps the popup with the refusal
      and stops its timer (component tests; the end-to-end look is the browser check below).
- [x] The People panel shows "Waiting to be admitted" above "In the meeting", each waiter with Admit and Deny
      in the menu; Admit all admits up to the cap, stops at full and lists every refusal in the section.
- [x] In a meeting call the top bar is one row (Minimise, Pop out, title, then chip and people button); other
      calls' top bars are unchanged (component test).
- [x] A member who is not the host sees no chip, popup or waiting section; when the host leaves, the new host
      starts seeing them without reloading.
- [x] With the call minimised the pill shows the count; with the floating window open and the main tab
      hidden, the chip appears in the floating window and pressing it opens the full call on People.
- [x] P1748's server-side refusals (full, block, not the host) still hold through the new buttons: the
      integration tests for those pass unchanged; component tests that asserted the in-call bar are updated
      to the chip and panel.
- [x] Browser check owed: guest waiting page, host chip, popup, People panel and minimised pill at desktop, — seen 2026-12-12 in live e2e screenshots (guest waiting 320–1280, host chip+popup 1280, People panel 320/375/1280, minimised pill 375/1280), 7/7 passed, FUNCTIONS: trusted
      375px and 320px; the floating window's chip at desktop.

## UI Contract

| Element | Value |
|---|---|
| Guest waiting line | "Please wait until a meeting host brings you into the call" |
| Guest tile | Camera off by default: initials on a dark tile; mic (on by default) and camera toggles below; at 375px and 320px the tile is full width, 4:3, toggles centred below |
| Guest permission hints | "Blocked" (refused), "No camera" / "No microphone" (no device) |
| Host chip | "1 guest waiting", "{n} guests waiting"; hidden at 0; top right of the meeting call's top row, left of the people button; blue outlined style; below `sm` an icon and the number, the full text as its label |
| Popup (one) | "{name} wants to join this call"; Admit (primary, blue) and View (outline, blue-bordered) |
| Popup (several) | "{name} and 1 other want to join" (two); "{name} and {n} others want to join" (three or more); View only |
| Popup placement | Desktop: below the chip, right aligned. 375px and 320px: full width above the call controls; P1820's ready card hidden while it shows |
| Popup timing | Closes on View, a successful Admit, or 8 seconds; the timer stops and the popup stays on a refusal or a failed request |
| Chime | Once per popup; never in a hidden tab, never while People is open; a refused play is ignored |
| Popup close | × at its top right |
| Minimised pill | "· {n} waiting" after the title; pressing opens the full call on People while someone waits |
| Floating window | The chip, top right; pressing returns to the full call on People |
| People panel sections | Host, while someone waits or a notice shows: heading "People", then "Waiting to be admitted" (count, own scroll area capped near 40%), then "In the meeting" (count). Otherwise unchanged |
| Per-waiter actions | Admit (blue text button); menu: Deny |
| Waiting notices | One line each in the waiting section: "{name} can't join", "This meeting is full", "Couldn't update the list. Please try again." |
| Admit all | At the waiting section's head when 2+ wait; refusals listed one line each; "This meeting is full" once |
| People panel at 375px and 320px | The existing phone drawer of `CallPeoplePanel`, unchanged in shape |
| Alone dialog | P1787's "Are you still there?" with Stay, unchanged |

## Invariants

- Admission never bypasses the server: every Admit, Admit all and Deny goes through P1748's host-only
  functions with their locks, cap and block checks (P1748 decisions; P1800 review: no way in puts two people
  who blocked each other into one chat, and a refusal never says who blocked whom).
- The alone sweep stays server-enforced: a closed tab with one person in a meeting still ends (P1787
  Solution 6).
- The sweep function is replaced from main's latest definition only, never from a branch copy that main has
  moved past.

## Open Questions

1. Push for the waiting list (Realtime) so the host is told instantly, also on the chat list? P1748 ruled
   no push for its scope; revisit only if the founder finds the few-second delay noticeable.
2. A wider "call screen like Meet" pass (top bar with time and meeting name, control order, side panels)?
   The founder said "the interface doesn't look yet as in Google Meet"; this spec covers admission only.
   Proposed method: a screen-by-screen copy, adapt or skip table built from Meet screenshots.
3. Meeting names. Every meeting chat is titled "Meeting" today. Options: "{host}'s meeting" with rename, Meet's
   code (`abc-defg-hij`), or keep "Meeting". [FOUNDER DECISION: naming] Raised in UAT 2026-12-10.
4. Call top bar layout (founder, UAT 2026-12-11: "a bit cluttered", and it gets worse once more is running). The
   title with (i) sits centred and the people count floats alone top-right. Proposed: title and (i) on the left beside
   Minimise and Pop out, with the people button in the same row. Folded in here because §3 reworks the same bar for
   Let in. Host only: guests get no (i) and no Add people (unchanged). **Resolved at /dev:** built as Solution 6
   (meeting calls only).

**Founder UAT of P1748, 2026-12-10 (confirms this spec's direction):** Let in sitting in the chat rather than in the
call "is weird" — §3 moves it into the call. Who is in a meeting, group or channel is not visible from the chat header;
that is a separate spec (all chat kinds), not this one.

## Related

- P1748: meeting chats, link, Let in, email invites (shipped).
- P1820: centred New meeting choice, ready card, Add people (shipped).
- P1787: call limits and the alone check with Stay (shipped).
- P1793: one-on-one alone 5 minutes; holds main's latest sweep definition (shipped).
- P1826/P1827: one call size, 30 people (shipped).
- P1796: the floating call window ("popped out").

## Post-ship note

- 2026-12-14 (P1830): asking to join, the waiting page, being admitted and the call checked on a real Android phone (Galaxy S25 Ultra, Chrome 159, production build against TEST). Every main button, including Cancel on the waiting page and Leave in the call, sits inside the visible area (644 px of a 700 px `100vh`).
