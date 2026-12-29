---
status: all-done
type: story
rank: 468
workstream: clarity-chat
created_date: '2026-12-28'
tags: [meetings, chat, naming]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: ee533d51962deae6bcf1f6b909a108a8de46faa4f255cde5cc0bf329de092055
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-29
---

# P1947: A meeting has a useful name from the start

## Problem

**Situation:** A meeting is a group chat (P1748). New group makes the same kind of chat (P1800). Without a
typed name, each person sees the *other* members' first names, or "Meeting" when nobody else is in it.
New meeting (instant, for later, schedule in calendar) never asks for a name, and the app always creates
the meeting without one. Only the host can name it, and only later, from the chat's menu.
**Complication:** The founder, as host, sees "Meeting" for every meeting until someone joins, and
afterwards sees a name that differs for each person: after a guest joins through the link, the host sees
"Anna" and Anna sees "Slava". People who are invited learn only who invites them, never what the meeting
is about. The founder read production on 2026-12-28: 25 meetings and groups, none with a name (not
re-read here: the public key cannot see chats).
**Question:** What should the default name be, where can the host type their own, and what does each
place that shows a meeting's name show?

> Founder, verbatim: "Right now the name of the meeting is always meeting. That's weird. By default it
> should be first name of all participants and my name as the last one, and then I can maybe change it
> when I set it up, for example when they schedule it for later or when they do instant."

## Decisions

All made 2026-12-28. D1 to D4, D6 and D7 by the founder, in conversation. D5 and D8 by the agent, which
the founder delegated ("everything else I'll decide myself, using the safe choice", answered "ok").

- **D1** Everyone sees the same name, their own included.
- **D2** An unnamed meeting's name follows who is in it, so it changes when someone comes in or leaves.
  A typed name never changes by itself. (Founder chose this over a fixed "Slava's meeting", which would
  make every unnamed row in the list look alike.)
- **D3** Only the host in it: "Slava's meeting".
- **D4** Format, founder-approved: commas between names and "&" before the last one, no "Group meeting:" prefix (a phone row shows
  roughly 25 to 30 characters, and the row already carries the people icon). Up to three other names,
  then "+N" for the rest, host always last. "Anna & Slava" · "Anna, Ben & Slava" ·
  "Anna, Ben, Chris & Slava" · "Anna, Ben, Chris +24 & Slava".
- **D5** New group follows the same rule (the chat has no mark telling a group from a meeting).
- **D6** New meeting gets one optional "Name" field, used by all three choices. Starting an instant
  meeting without typing is as fast as today.
- **D7** Invitation email with a typed name: "Slava invites you to a meeting: Product demo" (and
  "Happening now: Slava invites you to a meeting: Product demo" while the call runs). Without a typed
  name the email is unchanged.
- **D8** The link page shows nothing new: never the default (it lists members to anyone holding the
  link, signed in or not), and not a typed name either (it may be private).

No dates in the name: the calendar holds the time (founder, 2026-12-28: "probably not").

## Appetite

Blast radius: one flow, but one server rule feeds every in-app place that shows the name (table below),
and two places carry a privacy rule. Reversibility: high, because the default is worked out each time it
is read and nothing is stored or backfilled. Decision density: none left open for this spec (one
question deliberately deferred, see Open Questions).

## Solution

### The name rule (one rule on the server, the same for meetings and New group)

1. **A typed name wins.** If the host typed a name (at creation or with Rename), every member sees it
   in the app, as today.
2. **Otherwise, the default (D1, D2, D4):** the first names of the members other than the host, in the
   order they joined, then the host's first name last, in the D4 format. Worked out each time it is
   read, so it follows joins and leaves. When the host leaves, the host role passes to the
   earliest-joined member who is not a guest (P1800 Founder Decision 1), and that person's name moves to
   the end.
3. **Guests** (P1809) count with the name they gave. A guest can never be host (`_circle_host` excludes
   held accounts), so when only guests are left there is no host: up to four names in join order, "&"
   before the last one shown, then "+N" for the rest ("Ana, Ben & Chris", "Ana, Ben, Chris, Dan +2").
   A single guest left alone sees just their own first name.
4. **Only the host (D3):** "Slava's meeting", with the first name, before anyone joins and after
   everyone else has left. A New group whose other members all left reads the same way (accepted, Risks).
5. A member with a blank name is skipped. Nobody with a usable name: "Meeting", as today.

### Naming it while creating (D6)

One optional field in the New meeting choice, hint "Meeting name (optional)". The hint is not the default
name, so nobody mistakes it for a fixed title. The field is **not** focused when the dialog opens, so no
phone keyboard pops up. "Start an instant meeting", "Create a meeting for later" and "Schedule in
calendar" all use whatever is typed. Empty means the default. Same 60-character limit as Rename.

New group keeps its own optional name field (P1800). Blank there means the default. Rename from the
chat's menu stays as it is, and clearing the name brings back the default.

### Every place a meeting's name appears

| Place | Today | After this spec |
|---|---|---|
| Chats list row | typed name, else others' first names, else "Meeting" | the name rule. A long name is cut off with "…" |
| Chat header | same | the name rule |
| Message box hint | "Message <shown name>" | "Message <name rule>" (alone: "Message Slava's meeting") |
| Call screen title and minimised call | shown name | the name rule |
| Leave dialog | `Leave "<shown name>"?` (else "Leave this group?") | the name rule inside the same words |
| Transcription list | others' first names, worked out when read | the name rule, still worked out when read. Someone who has left reads the typed name or "Meeting" (members' names are for members) |
| Round history (Session History) | typed name, else none | unchanged |
| @mirror's description of the chat | others' first names, worked out when asked | the name rule, still worked out when asked |
| **Saved Clarify copies** | typed name, else "Meeting" | **unchanged** (see Invariants) |
| Tag notification (phone, email); a meeting sends no other message notification | typed name, else "your group" | **unchanged** (Non-Goal) |
| Calendar entry (Schedule in calendar) | "<host's full name>'s meeting" | typed name if any, else unchanged. The dialog that offers the calendars gets only the link code today, so the typed name has to be passed to it |
| Invitation email (Add people) | "Slava invites you to a meeting", or "Happening now: …" while the call runs | D7 with a typed name. The name is cleaned like any other member's words in our mail: one line, no hidden characters, and no live link ("example.com" reads "example[.]com"), because it goes to people who may not know us. Without one: unchanged |
| Link page before being let in | host's name, photo, colour and pledge badge | unchanged (D8) |
| Incoming call | none: meetings never ring, only one-to-one chats can | nothing to change |
| Browser tab title | never a chat's name | nothing to change |
| Rename dialog | as today | unchanged. Clearing returns to the default |

## Invariants

- **The default name is never stored.** It is worked out when read. Saved Clarify copies read only a
  stored (typed) name, so an unnamed meeting's copies keep saying "Meeting" and never hold members'
  names, which account erasure could not reach (P1748 review,
  `20261209070940_p1748_meeting_review_fixes.sql`). Storing the default would silently break this. The
  transcription list and @mirror also stay worked-out-when-read, as they are today.
- **The default never reaches anyone who is not a member.** The link page shows the host only. A typed
  name, which the host chose, reaches invitees only through what the host sends (email, calendar).
- `src/app/pages/chat/chat-view-model.ts` does not grow (2026-12-10, P1824: it is over its size
  limit). The server does the naming, and the app's "Meeting" fallbacks stay as last resorts.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The default gets saved as the meeting's name (for example, by prefilling the field and sending it back) | MITIGATE | Invariant above. A test creates a meeting with the field empty, saves a Clarify copy and checks it says "Meeting" |
| The dialog's default focus lands on the new field and opens the phone keyboard | MITIGATE | The dialog focuses its first focusable element unless told otherwise. Keep focus where it is today and check on a real phone (P1830) |
| The name rule changes on the server before the app ships, or the other way round | MITIGATE | Same function shape, so old and new apps both read a plain name (TEST runs main's app against a branch's database, 2026-12-10) |
| In a 1:1, a member sees their own name (D1) | ACCEPT | Founder's choice. Reversible in one server change |
| A group whose others all left reads "<host>'s meeting" | ACCEPT | Rare. Fixing it needs a meeting-or-group mark (Non-Goal) |
| A rename after "Schedule in calendar" leaves the old title in the calendar | ACCEPT | The calendar owns a scheduled meeting (2026-12-15, P1852) |
| A typed name travels wherever the email or calendar entry is forwarded | ACCEPT | Same as any calendar invite. The host chose the words |
| A person blocked after both joined still appears in the default | ACCEPT | Same as today. Blocks stop new joins (P1748) |

**Non-Goals**
- Do NOT change what saved Clarify copies are called.
- Do NOT change tag notifications' "your group" fallback.
- Do NOT add dates, ringing, an agenda, a description or a meeting time (P1852: the calendar owns time).
- Do NOT add a "meeting or group" mark to chats.
- Do NOT touch P1946 (reverse call) or /prepare.
- Do NOT backfill names into existing meetings and groups. They get the default when read.

## Cost Budget

What is new: when somebody joins a meeting call, each person already in it reads their chat list once, and so does
the person who joined (`use-name-follows-people.ts`). People let in within a second of each other make one read, and a
hidden tab makes none. Assumptions: 300 group calls a month (as in P1865), 4 people in each, 50 chats and 10 unseen tags
per person. One read is two requests (`readChatList`): the chats, 1,469 bytes for 2 on TEST = 0.73 KB a chat, 50 x 0.73 =
37 KB; and the unseen tags, 166 bytes a row, 10 x 166 = 1.7 KB. Together 39 KB. (500 unseen tags or more would add a
third request and 83 KB a page.)

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| List reads | a call of 4: (1 + 2 + 3) by people already in it + 3 by those joining = 9; 9 / 4 = 2.3 per person | 300 x 9 = 2,700 a month; 2,700 / 730 = 3.7 | live call test, 3 people: (1 + 2) + 2 = 5 |
| Requests | 2.3 x 2 = 4.6 per call | 2,700 x 2 = 5,400 a month; 5,400 / 730 = 7.4 | 5 x 2 = 10 |
| Egress | 2.3 x 39 KB = 90 KB per call | 2,700 x 39 KB = 105 MB a month; 105 / 730 = 0.14 MB | 5 x 1.5 KB = 7.5 KB |
| Reconnects | 0 reads for anyone back within a minute; at most 1 read a minute per person after that, asserted in `src/tests/p1947-name-follows-people.test.ts` | at most the joins above again, if everyone is away over a minute once: 2,700 / 730 = 3.7 list reads | 0 |
| Log lines | 0; a failed read is not retried | 0 | 0 |
| Test accounts | none | 0 | integration file 4 + 24 + 3 guests = 31 made and deleted; browser file 3; 34 x 2 = 68 auth requests, on the self-hosted TEST server |
| Call minutes (LiveKit) | 0 new | 0 | 3 people x 1 minute = 3, only with `P1947_LIVE=1` |

The name itself is worked out inside the existing list read: 3.9 ms for a 30-person chat on TEST, 2.4 ms before.

1. **Fits the plan limit today?** Yes. 105 MB of 5 GB egress a month = 2.1%; the registry sets no limit on database requests. A single 28-person call with everyone
   joining separately is (1 + ... + 27) + 27 = 405 reads x 39 KB = 16 MB.
2. **Fits at 10x?** Yes. 1.05 GB of 5 GB = 21%.
3. No upgrade needed.

## Known limitation

Joining by a link or an email writes no line in the chat. The host who lets somebody in, and everyone in the call, sees
the new name within seconds. A member who only has the chat or the list open, outside the call, sees it at the next
message, on returning to the tab, or at the timed re-read (one minute with a chat open, two with only the list). This
delay is older than this spec.

In a call, somebody who leaves the meeting and comes back by a link or an email within a minute counts as a dropped connection
(`BACK_WITHIN_MS`), so the others may miss their name in the title until the same timed re-read.

## Acceptance Criteria

- [x] A new meeting with only the host shows "Slava's meeting" in the Chats list, header and call screen, and shows it again after everyone else leaves — `e2e/p1947-meeting-names.spec.ts` tests 3 and 5
- [x] After Anna joins Slava's meeting, both see "Anna & Slava" in the list, header and call screen — `e2e/p1947-meeting-names.spec.ts` tests 3 and 5, both people in a real call
- [x] With three others in the meeting, everyone sees "Anna, Ben, Chris & Slava" — `e2e/integration/p1947-meeting-names.spec.ts` test 1, each person's own list; the list, header and call screen draw that one name
- [x] When Anna leaves, her name disappears from the default. When Slava (host) leaves, the earliest-joined non-guest's name moves to the end — `e2e/integration/p1947-meeting-names.spec.ts` test 1
- [x] With only three guests left, the name reads "Ana, Ben & Chris" in join order, with no host — `e2e/integration/p1947-meeting-names.spec.ts` test 2, real guest accounts
- [x] A meeting with 27 others shows "Anna, Ben, Chris +24 & Slava". At 320 px, a long name is cut off with "…" and does not push the row wider — `e2e/integration/p1947-meeting-names.spec.ts` test 3; cut-off with a 60-character name at 320 px in `e2e/p1947-meeting-names.spec.ts` test 4
- [x] The host can type a name in New meeting and it is used by "Start an instant meeting", "Create a meeting for later" and "Schedule in calendar"; every member sees it — `e2e/p1947-meeting-names.spec.ts` test 2 (later, calendar), `src/tests/p1748-meeting-new.test.tsx` (instant), `e2e/integration/p1947-meeting-names.spec.ts` test 4 (every member)
- [x] Opening New meeting on a real phone shows no keyboard, and "Start an instant meeting" pressed without typing opens the call with no extra step — 2026-12-29, Chrome 159 on a real Android phone, against this branch: no keyboard on opening; tapping the field raised it (control); Enter put it away; the call opened as "Slava's meeting" with no keyboard
- [x] Clearing the name with Rename brings back the default — `e2e/p1947-meeting-names.spec.ts` test 4
- [x] A group made with New group without a name shows the default — `e2e/integration/p1947-meeting-names.spec.ts` test 5, `e2e/integration/p1800-new-groups.spec.ts` test 1
- [x] "Schedule in calendar" with a typed name opens the calendar with that name as the title. Without one, the title is unchanged — `e2e/p1947-meeting-names.spec.ts` test 2, `e2e/p1852-meeting-first.spec.ts` (unnamed)
- [x] An invitation email for a meeting named "Product demo" reads "Slava invites you to a meeting: Product demo", and "Happening now: Slava invites you to a meeting: Product demo" while the call runs. An unnamed meeting's email is unchanged — the real function run against TEST with only the mail provider's request held back: all six subjects; `handler.test.ts`
- [x] The link page before admission shows the host only, never members' names or the typed name — `e2e/integration/p1947-meeting-names.spec.ts` test 6
- [x] A saved Clarify copy of an unnamed meeting is still called "Meeting" — `e2e/integration/p1947-meeting-names.spec.ts` test 7
- [x] Existing unnamed meetings and groups on production show the default — on TEST, unnamed meetings made since 2026-12-09, before the migration, show the default with nothing stored. `[post-deploy]` look at the founder's own meetings on production

## Done-When

- [x] A test sends the server a meeting name containing a line break and the invitation email puts it on one line — the same live run of the function, and `handler.test.ts`
- [x] The change ships with no data change to existing meetings (no backfill), checked in the migration — two `CREATE OR REPLACE FUNCTION` and their grants, no table or row statement

## Related

P1748 (meetings) · P1800 (New group, host rule) · P1809 (guests) · P1820 (New meeting choices) ·
P1852 (calendar, invite email) · P1824 (size limit ruling) · P1946 (reverse call, excludes names)

## Open Questions

1. Should tag notifications for an unnamed meeting say something better than "your group"? Left out
   here on purpose. File separately if it matters.
