---
status: week
type: story
rank: 403
workstream: clarity-chat
created_date: '2026-12-10'
tags: [clarity-chat, meetings, calls, p1748]
disclosure: public
depends_on: [p1748, p1820, p1787]
related: [p1748, p1820, p1787]
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: a804fda334cebd0aeea337dae6ed66355b389375b231487276db0f506b3fd4f7
spec_review_vendors: [gemini, openrouter]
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
shipped. Reason: its client work rewrites P1748's waiting bar and guest page, which exist only on the
unshipped P1748 branch, and its sweep change replaces the function P1787 also replaces. Building it earlier
on either branch would have two branches editing the same files and the same server function on shared
TEST. Until P1748 ships, no production user has an ad hoc meeting (P1748's first migration,
`20261208135956`, is absent from the prod list in `supabase/deploy-manifest.json`), so nobody in production
is cut off meanwhile.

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
joining resets the clock; the server enforces it, so a closed laptop is also ended. One-on-one calls keep 60
seconds and `group` calls keep 5 minutes.

Built as one migration on this spec's branch that replaces the sweep function from main's latest definition
(P1787's) with the widened condition. P1787's Stay function (`chat_call_still_here`) has no event check and
needs no change. In the browser, P1787's `isAlone` (alone-check-model) shows the dialog only when
`call.eventMeeting`; the call must also learn that its chat is a meeting (kind `circle`) and `isAlone` read
either. Part 1 can ship as its own change once P1748 and P1787 are both on main, ahead of parts 2 to 5. P1787's spec
is not edited; this spec and `docs/decisions.md` (via `/kdd`) hold the widened ruling.

### 2. The guest waits like in Meet

After "Ask to join", the waiting page shows:
- the guest's own video tile, camera **off** by default (their initials on a dark tile, as a call tile shows
  a camera-off person), with mic and camera toggles below it;
- the line "Please wait until a meeting host brings you into the call" (Meet's wording) and a spinner;
- Cancel.

States the page already has stay, restyled to the same layout: **declined** keeps P1748's wording, **full**
(the meeting filled while they waited) keeps P1748's wording, **failed** (the read failed) keeps "Try again".
This replaces P1748's "Please wait until {host} lets you in" and its host avatar on the waiting state; the
new line names no person, so a host change while they wait changes nothing on screen. The end states
(declined, full, failed) show no tile and no toggles: the host's avatar and text as P1748 shows them today.

Media rules:
- Turning the camera or mic on asks the browser for permission then. Refused or no device: the toggle shows
  as off with a small "Blocked" / "No camera" hint, and waiting carries on normally.
- Every track the page opened is **stopped** on Cancel, declined, full, failed and when the page unmounts, so
  the camera light never stays on.
- When let in, the page stops its own tracks first, then opens the call passing only the two choices (mic
  on/off, camera on/off); the call acquires the devices itself. Tracks are never handed over.
- While the guest's tab is hidden, reading pauses as today; when they come back the next read takes them in.

### 3. The host is told like in Meet, wherever they are in the meeting

Shown to the meeting's host only (P1748's host, including a member who became host after the creator left;
the existing re-check of who is host keeps running). Nobody else sees the chip, the popup or the waiting
section.

- A **chip at the top right of the call**: "1 guest waiting" / "{n} guests waiting"; hidden at 0. Pressing it
  opens the People panel. Our colour: the blue outlined (secondary) style, never green, because it is a
  control and green is for success only.
- A **popup** when someone new starts waiting: "{name} wants to join this call" with **Admit** and **View**
  (Meet's wording). If two or more new people arrive in the same read: "{name} and {n} others want to join"
  with **View** only. It closes on View, on a successful Admit, or after 8 seconds. If Admit is refused, the
  popup stays and shows the refusal line P1748 uses ("{name} can't join", or full) until dismissed; if the
  request fails (network or server), it shows "Couldn't update the list. Please try again." with Admit enabled
  again. A refusal also stays on that waiter's row in the People panel, so a popup replaced by a newer one
  loses nothing. One popup
  at a time; a newer one replaces it. A short chime plays once per popup (Meet plays one), never when the
  host's tab is hidden.
- A knock read while the host is away from the main page (floating window open, main tab hidden) shows no
  popup then; when the host returns to the main page, one popup appears for anyone still waiting.
- The popup has a close (×) too. While the People panel is open, no popup and no chime (the host already
  sees the list there). On phones, P1820's ready card hides while a popup shows. A chime the browser refuses
  to play is ignored; the popup still shows.
- The `1 waiting · Let in` bar is removed **from the call** (chip, popup and panel replace it). In the
  meeting chat outside a call the bar stays as P1748 built it.

### 4. The People panel lists waiters like Meet

The call's People panel (`CallPeoplePanel`, which already carries P1820's Add people row) gets a section
**"Waiting to be admitted"** with its count, above **"In the meeting"** with its count. Each waiter: avatar,
name, **Admit**, and a menu holding **Deny** (P1748's Decline, renamed to Meet's word). With two or more
waiting, **Admit all** at the section's head. The waiting section sits above the panel's search and is never
filtered by it; Admit all always means every waiter.

**One row's Admit or Deny:** that row's buttons are disabled while its request runs; a refusal or failure
shows on that row ("{name} can't join", "The meeting is full", or "Couldn't update the list. Please try
again.") until the next action.

**Admit all:** disables every Admit and Deny in the section while it runs; admits one person at a time
through P1748's Let in; **stops at the first "full"** and shows "The meeting is full" once; also stops at the first request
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
brings the full call back with the People panel open. The minimised pill shows "· {n} waiting" after its title; pressing
the pill opens the full call on People. Reading stays
paused when the tab is hidden and no floating window is open, as today. Push (Realtime) stays out of scope
(Open Question 1).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Widening the alone rule lets a forgotten meeting run 21 minutes instead of 5, spending free-plan minutes | ACCEPT | One person's minutes for 16 extra minutes at most, then Stay is needed; founder chose this 2026-12-10 |
| Two branches replace the sweep function and overwrite each other on TEST | MITIGATE | Built only after P1787 ships, from main's latest definition (Build order) |
| This spec's client work collides with P1748's unshipped branch | MITIGATE | Built only after P1748 + P1820 ship (Build order) |
| Reading while hidden (floating window open) adds server reads | ACCEPT | Only the host, only with the floating window open, one read every few seconds |
| The camera preview asks for permission before the person is let in | ACCEPT | Waiting works without it; Meet does the same |
| Camera light left on after cancel or refusal | MITIGATE | Tracks stopped on every exit (Solution 2) |
| A chime sounds during a live conversation | ACCEPT | Founder asked to copy Meet, which chimes; limited to one per popup, none while People is open |
| Copying Meet's layout too closely reads as imitating Google | MITIGATE | Our design system draws everything; no Google art or colours |
| Copying Meet's short UI phrases word for word | ACCEPT | Generic interface phrases the founder asked to copy; no logos or artwork |
| Admit all passes the 8-person cap | MITIGATE | One Let in at a time through the server's locks; stops at the first "full" |

**Non-Goals**
- Do NOT change who may ask, the 8-person cap, blocks, the link, email invites or Add people (P1748, P1820).
- Do NOT add a push channel for the waiting list (Open Question 1).
- Do NOT change one-on-one or `group` call ending rules.
- Do NOT restyle the rest of the call screen beyond the chip, the popup and the People panel section (Open
  Question 2).
- Do NOT edit P1787's or P1748's spec files; the widened ruling lives here and in `docs/decisions.md`.

## Acceptance Criteria

- [ ] A host alone in an ad hoc meeting is still in the call after 6 minutes; at 20 minutes "Are you still
      there?" appears with Stay and a 60-second countdown; Stay keeps the call; no answer ends it; the server
      also ends it with the tab closed (verified on TEST; the 20- and 21-minute values are asserted by a test
      of the sweep function, however the run is sped up).
- [ ] An event meeting behaves as P1787 specifies; a one-on-one call still ends 60 seconds after the other
      person leaves; a `group` call still ends after 5 minutes alone (tested).
- [ ] A guest who asks to join sees their own tile (camera off), the toggles, the waiting line and Cancel;
      camera refused or missing shows the hint and they still wait; the camera light is off after Cancel,
      declined and full; once let in, the call opens with the mic and camera they chose.
- [ ] While in the call, with its tab in front the host sees "1 guest waiting" at the top right within 5 seconds of the guest pressing Ask to join, and
      the popup "{name} wants to join this call" with Admit and View and one chime; Admit lets the person in;
      View opens the People panel; two knocks in one read show one combined popup; a refused Admit keeps the
      popup with the refusal.
- [ ] The People panel shows "Waiting to be admitted" above "In the meeting", each waiter with Admit and Deny
      in the menu; Admit all admits up to the cap, stops at full and lists every refusal.
- [ ] A member who is not the host sees no chip, popup or waiting section; when the host leaves, the new host
      starts seeing them without reloading.
- [ ] With the call minimised the pill shows the count; with the floating window open and the main tab
      hidden, the chip appears in the floating window and pressing it opens the full call on People.
- [ ] P1748's server-side refusals (full, block, not the host) still hold through the new buttons: the
      integration tests for those pass unchanged; component tests that asserted the in-call bar are updated
      to the chip and panel.
- [ ] Browser check owed: guest waiting page, host chip, popup, People panel and minimised pill at desktop,
      375px and 320px; the floating window's chip at desktop.

## UI Contract

| Element | Value |
|---|---|
| Guest waiting line | "Please wait until a meeting host brings you into the call" |
| Guest tile | Camera off by default: initials on a dark tile; mic and camera toggles below; at 375px and 320px the tile is full width, 4:3, toggles centred below |
| Guest permission hints | "Blocked" (refused), "No camera" / "No microphone" (no device) |
| Host chip | "1 guest waiting", "{n} guests waiting"; hidden at 0; top right of the call, right of the call's title row; blue outlined style |
| Popup (one) | "{name} wants to join this call"; Admit (primary, blue) and View (outline, blue-bordered) |
| Popup (several) | "{name} and {n} others want to join"; View only |
| Popup placement | Desktop: below the chip, right aligned. 375px and 320px: full width above the call controls, above P1820's ready card |
| Popup timing | Closes on View, a successful Admit, or 8 seconds; stays with the refusal line if Admit is refused |
| Chime | Once per popup; never in a hidden tab, never while People is open; a refused play is ignored |
| Popup close | × at its top right |
| Minimised pill | "· {n} waiting" after the title; pressing opens the full call on People |
| Floating window | The chip, top right; pressing returns to the full call on People |
| People panel sections | "Waiting to be admitted" (count), then "In the meeting" (count) |
| Per-waiter actions | Admit (blue text button); menu: Deny |
| Admit all | At the waiting section's head when 2+ wait; refusals listed one line each; "The meeting is full" once |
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
   Let in. Host only: guests get no (i) and no Add people (unchanged).

**Founder UAT of P1748, 2026-12-10 (confirms this spec's direction):** Let in sitting in the chat rather than in the
call "is weird" — §3 moves it into the call. Who is in a meeting, group or channel is not visible from the chat header;
that is a separate spec (all chat kinds), not this one.

## Related

- P1748: meeting chats, link, Let in, email invites (built, awaiting UAT, ships with P1820).
- P1820: centred New meeting choice, ready card, Add people (built, awaiting UAT).
- P1787: call limits and the alone check with Stay (built in w17, unshipped, session ended).
- P1796: the floating call window ("popped out").
