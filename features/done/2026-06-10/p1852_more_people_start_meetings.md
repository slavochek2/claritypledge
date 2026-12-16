---
status: all-done
type: story
rank: 419
workstream: chats
created_date: '2026-12-15'
tags: [meetings, chats, calendar, email]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: anomaly
spec_review_hash: c7accbc2dd0354d2a766853acd4d305489ff3a381561fd0a58fd8303c718f7df
spec_review_vendors: [codex, gemini, openrouter]
completed_at: 2026-12-16
---

# P1852: More people start meetings

## Problem

**Situation:** Meetings shipped on 2026-12-11 (P1748, P1820, P1825). Prod, read-only, 2026-12-15:
6 meetings ever, 4 by the founder, 2 by a demo account; 0 by anyone else. 254 of 264 real accounts
have no direct chat and no meeting. 51 new real accounts in the last 30 days. My code: 3 people
hold a code and it has 0 redemptions (no chat ever started from a code).

**Complication:** The way in is a small outlined camera icon between two other look-alike icons
(My code, +). A new person, who has no chat besides their mirror, lands on an empty Chats screen whose
big New meeting button P1801 planned but was never wired in (`ChatsEmptyState` is rendered without
`onNewMeeting`). A host can copy a meeting link into a calendar by hand, but nothing hands the
link to a calendar, which is how most people book a call with someone they do not live next to. And the email a live-call invite sends
reads like marketing ("…a meeting where you can achieve shared understanding more easily", button
"Open the invite"), not like the calendar-style invitation people act on.

**Question:** What is the smallest set of changes that makes starting, planning and joining a
meeting obvious to someone who has never done it?

> Founder framing (2026-12-15): "Let's do it in our app because then we know when they do it" —
> later reversed by the founder on the trade-off: "if we take over what their calendar does we
> take on our shoulders some things."

KPI this serves: **meetings hosted by someone other than the founder that another person joins
for 5+ minutes, per week.** Baseline 0.

## Appetite

Blast radius: medium (the Chats header every signed-in person sees, one email). Reversibility:
high (UI and copy; no schema). Decision density: low; decided in a three-round prototype
(`/tree/meeting-first`; note the prototype still shows the in-app date picker and email field that D4 later rejected — the D list here wins, branch `prototype/p1852-meeting-first`, up to `468f2afdc`).

## Decisions already made (founder, 2026-12-15)

- **D1 Header (option A2):** search · + (New message) · a blue labelled **Meeting** button,
  last, under the right thumb: filled when the person has chats, blue-outlined on the empty state
  (as in the prototype) so the empty state's New meeting stays the one filled primary. My code
  leaves the header; it stays under + (where it already is).
- **D2 Empty Chats:** the big **New meeting** primary is wired in (P1801's planned state). Amended
  by the founder 2026-12-16: it is the **only** button there. Find people and See the feed go (+ and
  the menu already have them); it stays in the chat list, not the middle pane, which a phone never shows.
- **D3 Menu order, as Google Meet:** Create a meeting for later · Start an instant meeting ·
  Schedule in calendar.
- **D4 The calendar owns scheduled meetings.** "Schedule in calendar" creates the meeting (same as
  "for later") and opens a new event in Google Calendar or Outlook with the meeting link filled in.
  The person picks the time and adds guests there; the calendar sends invitations, handles
  reschedule, cancel and reminders. Outlook gets both doors the events menu already offers
  (Outlook.com and Microsoft 365). Other calendars (Apple included): Copy link. **No in-app time
  picker, no in-app email invitation for scheduled meetings, no upcoming row in Chats.** Reasons:
  our email may not arrive (sender reputation), and a time stored by us goes wrong the moment the
  host moves the event in their calendar.
- **D5 Invite email rewrite** (the one `meeting-invite` sends from Add people): reads like a
  calendar invitation — who invites you, "happening now" when the meeting's call is live **at the
  moment the email is sent** (the edge function reads call state server-side; not optional), the
  neutral form otherwise, and a **Join meeting** button. Same ticket mechanics.
- **D6 After the meeting: unchanged** (Rejoin while the call runs, Back to chat). "Meet again" and
  "start your own meeting" were prototyped and rejected. Guest sign-up after a meeting is P1809's.

## Invariants

- One filled primary per view (P955, `p955-top-bar.ts`): on the empty state New meeting is the only
  filled button; the header Meeting button is outlined there.
- Both entry points (header, empty state) open the **same** dialog instance (P1801).
- The invite email still carries the ticket only, never a sign-in link (P1380, P1748).
- An invite never reveals whether the address was mailed (already a member, or a block) — P1748.

## Solution

1. **Header** (`ChatList`): remove My code; order search · + · Meeting. The Meeting button is a
   blue pill with the camera icon and the word (filled or outlined per D1). Must fit at 320 px.
2. **Empty Chats:** lift the New meeting dialog's open state out of `NewMeetingButton` into
   `ChatList` (it owns it privately today), so the header and `ChatsEmptyState`'s existing
   `onNewMeeting` prop open one dialog. Remove Find people and See the feed from it (D2).
3. **Dialog:** rows 1-2 are already in D3 order; add row 3. Choosing it creates one meeting exactly
   like "for later" (one creation per press, reused by every action on that screen), then shows the
   joining information with: Google Calendar, Outlook.com, Microsoft 365 (each opens a new event
   prefilled with title and the meeting link in location and description, **no time**), plus the
   link row's existing Copy link (not a second copy button). Extend the events helpers
   (`src/app/prototypes/events/utils.ts`) so dates are optional and the link is placed for this
   case; today they throw without dates and the shared `add-to-calendar-button.tsx` set has no
   location. One set, not a third. Update the dialog's hidden description and stale comments.
4. **Email** (`supabase/functions/meeting-invite/`): rewrite subject, preheader, HTML and text per
   D5. The send path passes "call is live now" from server-side call state to the builder. Keep
   the ticket, the 7-day/once line, and the no-reveal behaviour.
5. **Measurement:** a read-only SQL query saved in `docs/technical/` returning, per ISO week
   (Mon, UTC): circle chats whose creator is not an admin or demo account (excluded by a role or
   flag lookup, never hardcoded ids in the public doc) where a member other than the creator is in a
   call together with another person for 5+ minutes (a guest waiting alone does not count). Circle chats include P1800 groups; if a field distinguishes
   meetings from groups, use it, otherwise say so in the doc. Ended calls are swept after 35 days,
   so the query is for the current window, not history. No new tracking events.
6. **Tests that encode the reversed decisions change with it:** `e2e/p1556-find-connect.spec.ts`
   (My code in the header), `src/tests/p1748-meeting-new.test.tsx` (button name, two choices),
   `supabase/functions/meeting-invite/handler.test.ts` (subject wording), and for the D2 amendment
   `src/tests/p1801-chats-first.test.tsx`, `src/tests/p1512-chat-ui.test.tsx`, `e2e/p1801-chats-first.spec.ts`. Update the assertion to
   the new decision; do not delete the test.

## UI Contract

| Item | Text |
|---|---|
| Header button | **Meeting** (founder, D1) |
| Menu row 3 | **Schedule in calendar** (founder, D3) |
| Calendar actions | **Google Calendar** · **Outlook.com** · **Microsoft 365** (same labels as the events menu) |
| Calendar event title | [FOUNDER DECISION at UAT: copy] default "{Host}'s meeting" |
| Email subject | [FOUNDER DECISION at UAT: copy] default "{Host} invites you to a meeting" / live: "Happening now: {Host} invites you to a meeting" |
| Email body | default "{Host} invites you to a meeting." / live: "{Host} invites you to a meeting happening now." No "shared understanding" line. |
| Email button | **Join meeting** (founder, D5) |

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Labelled button squeezes search at 320 px | MITIGATE | Prototype fit at 320; verify on a real phone (P1830) |
| Calendar link without a time confuses Outlook web | MITIGATE | Test both URLs by hand in /dev, paste the opened event |
| People who relied on one-tap My code lose it | ACCEPT | 0 scans ever; it stays one level down under + |
| "Happening now" stale when opened later | ACCEPT | True at send time, same as Google Meet's email |
| Calendar adds its own Meet/Teams link beside ours | MITIGATE | UNVERIFIED; check by hand in /dev on Google and Microsoft 365, record result |
| New link or closing the meeting kills a link already in calendars | ACCEPT | Host's explicit action; the link page already says the meeting is gone |
| Abandoned Schedule presses create empty meeting chats | ACCEPT | Same as "for later" today; 20/day cap |

**Non-Goals**
- Do NOT store a meeting time, add an upcoming row, or send reminders.
- Do NOT add email invitations to the Schedule path.
- Do NOT change the after-meeting screen, the waiting room, Let in, the cap, or who may create.
- Do NOT touch guest sign-up (P1809).

## Cost Budget

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | `1 chat_calls read x send attempts per host = 20 a day` (the cap counts sent invites; a failed send adds its own read) | 0 (no timer) | `p1852 e2e: 2 users created + 2 deleted + 1 circle_create + 2 circle reads by the test + 2 reads and 2 deletes in cleanup + 2 purge deletes = 13, besides the app's own page loads` |
| Egress (bytes) | `20 x about 100 B = 2 KB a day` | 0 | under 10 KB for the 13 requests |
| Log lines | 1 per unreadable call state | 0 | 0 |

1. Fits today: yes; the added read is one indexed row per emailed invite, and no new service or timer exists.
2. Fits at 10x: yes; `10 x 20 = 200` reads a day per heaviest host.
3. No new registry row: the same Supabase project and the same invite email as before.

## Known Limitations (review, 2026-12-16)

- "Happening now" uses the minute sweep's head count, so it can be wrong for up to about a minute.
- In Safari a click may not focus a button; closing the dialog then focuses the header Meeting button.
- On a phone held sideways the Schedule dialog is taller than the screen: its title, X and Copy link are cut off. The calendars can still be tapped.

## Acceptance Criteria

- [x] With chats, the Chats header shows search, +, and a filled blue "Meeting" button and no My code; at 320 px CSS width the person can type a query, read it and clear it with both buttons visible and no horizontal scroll. — e2e/p1852 at 320, 375 and 1280 px
- [x] My code is still reachable in two taps (+ → My code). — e2e/p1556
- [x] With no chat besides the mirror (Inbox, loaded, no search), the empty Chats screen shows New meeting as its only button, filled, and the header Meeting button outlined; both open the same dialog. — e2e/p1852, src/tests/p1852
- [x] The dialog lists Create a meeting for later, Start an instant meeting, Schedule in calendar, in that order. — src/tests/p1852
- [x] Schedule in calendar creates one meeting and shows Google Calendar, Outlook.com, Microsoft 365 and the link with Copy link; each calendar opens a new event with the title and this meeting's link and no preset time (pasted screenshot per provider). Seen in real Chrome 2026-12-16: Google fills title, location and description and adds no Meet link, also with a guest added; it shows the current half hour as the time, its own default. Outlook.com and Microsoft 365 were not seen: the founder has no account there — founder 2026-12-16: ship unseen, [post-deploy] look if someone with an account reports a problem.
- [x] A Google Calendar event saved with a guest: the guest opens the link from their received invitation, signed out, and reaches the meeting's sign-in / ask-to-join door; the host lets them in. — founder, 2026-12-16: seen working; TEST shows one join request and one guest let in by link
- [x] The Schedule flow works on a real phone (P1830): the calendar opens and the link survives. — real Android phone, 2026-12-16: the Google Calendar app opened with the title, and our link in location and notes; draft discarded
- [x] An Add-people invite sent during a live call says "happening now" (subject, preheader, HTML, text); one sent with no live call does not; both show the host, "Join meeting", the once/7-days line and no "shared understanding" line, and the button still opens the ticket page. Wording and live / not live proven by the Deno tests, and the live lookup run against TEST; founder, 2026-12-16: both emails seen and right (TEST holds one invite from that test, the one sent during a call).
- [x] The KPI query is in `docs/technical/`, runs on prod read-only, and is shown to count correctly on test data: a 5+ min guest join counts; a 2-minute join and a host alone do not. — scripts/test-p1852-meeting-kpi.sh, 13 of 13; prod read-only run returns no rows
- [x] `Browser check owed:` real-phone check of the header at 320 px (P1830). — real Android phone, 2026-12-16, at its own width of 360 px: search, + and Meeting fit, a typed query is readable and clearable, no sideways scroll; 320 px itself is covered by e2e/p1852 only

## Related

- Reverses: P1748 entry ruling (decisions.md 2026-12-08: camera "between My code and +", "My code
  stays one tap"); P1820 non-goal "Do NOT add Schedule or calendar invites" — founder 2026-12-15.
- P1801 (empty Chats state, New meeting deferred until P1748) · P1809 (guest sign-up, after-meeting
  offer) · P1380 (ticket pattern) · P955 (one primary).
