---
status: week
type: story
rank: 468
workstream: clarity-chat
created_date: '2026-12-28'
tags: [meetings, chat, naming]
disclosure: public
delivery_stage: create-spec
pipeline_ran: [create-spec]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
---

# P1947: A meeting has a useful name from the start

## Problem

**Situation:** A meeting is a group chat (P1748). New group makes the same kind of chat (P1800). Without a
typed name, each person sees the *other* members' first names, or "Meeting" when nobody else is in it.
New meeting (instant, for later, schedule in calendar) never asks for a name, and the app always creates
the meeting without one. Only the host can name it, and only later, from the chat's menu.
**Complication:** The founder, as host, sees "Meeting" for every meeting until someone joins, and
afterwards sees a name that differs for each person. People who are invited learn only who invites them,
never what the meeting is about. The founder read production on 2026-12-28: 25 meetings and groups, none
with a name (not re-read here: the public key cannot see chats).
**Question:** What should the default name be, where can the host type their own, and what does each
place that shows a meeting's name show?

> Founder, verbatim: "Right now the name of the meeting is always meeting. That's weird. By default it
> should be first name of all participants and my name as the last one, and then I can maybe change it
> when I set it up, for example when they schedule it for later or when they do instant."

**Decided by the founder (2026-12-28):** default = participants' first names with the host's last
("Anna, Slava"); the host can change the name while creating the meeting; this is separate from the
reverse call spec (P1946) and the /prepare redesign. Everything marked [FOUNDER DECISION] below answers
one of the founder's own open questions and carries a recommendation.

## Appetite

Blast radius: one flow, but one server rule feeds every in-app place that shows the name (table below),
and two places carry a privacy rule. Reversibility: high, because the default is worked out each time it
is read and nothing is stored or backfilled. Decision density: seven founder calls (D1 to D7), each
with a recommendation.

## Solution

### The name rule (one rule on the server, the same for meetings and New group)

1. **A typed name wins.** If the host typed a name (at creation or with Rename), every member sees it
   in the app, as today.
2. **Otherwise, the default:** the first names of the members other than the host, in the order they
   joined, then the **host's first name last**: "Anna, Ben, Slava". A guest (P1809) counts with the
   name they gave. A member with a blank name is skipped. A guest can never be host (`_circle_host`
   excludes held accounts), so when only guests are left there is no host and the names simply follow
   join order.
3. **D1, own name.** [FOUNDER DECISION. **A (recommended)**: everyone sees the same string, their own
   name included. Your example "Anna, Slava" is the host's own view, and one shared name means "the
   meeting called Anna, Slava" is the same thing for everyone. Cost: in a 1:1, Anna sees her own name.
   **B**: each person sees the others with the host last (Anna sees "Slava", Ben sees "Anna, Slava"),
   closer to messaging apps but different per person.]
4. **D2, it keeps changing.** [FOUNDER DECISION. **Recommended: yes.** The default is worked out each
   time it is read, so it follows joins and leaves, and when the host leaves the host role passes to the
   earliest-joined member who is not a guest (P1800 Founder Decision 1), whose name moves to the end.
   Alternative: freeze the default at some moment, which means storing it, which the Invariants forbid.]
5. **D3, host alone** (whenever the host is the only member: before anyone joins, and after everyone
   else has left). [FOUNDER DECISION: copy. **Recommended "Slava's meeting"** with the first name. The
   calendar entry uses the same pattern with the host's full name. Alternative: just "Slava". Cost of
   the recommendation: a New group whose other members all left also reads "Slava's meeting".]
6. **D4, many people.** [FOUNDER DECISION: copy. **Recommended:** at most three names before the host,
   then "+N", where N is the number of other members not shown, then the host. Eight members:
   "Anna, Ben, Chris +4, Slava". Five members: "Anna, Ben, Chris +1, Slava". A call holds 14 people and
   a group chat has no size limit (decisions.md, P1892 entry), so a full list would not fit.]
7. **Nobody has a usable name:** "Meeting", as today.

**D5, groups.** Groups made with New group follow the same rule. It is one rule today, and the chat has
no mark that says whether it was made as a meeting or a group (checked in the P1748 and P1800
migrations). [FOUNDER DECISION: **recommended yes**. Splitting them would need that mark.]

### Naming it while creating

**D6, where.** [FOUNDER DECISION. **A (recommended)**: one optional field in the New meeting choice,
with the hint "Add a name (optional)". The hint is not the default name, so nobody mistakes it for a
fixed title. The field is **not** focused when the dialog opens, so no phone keyboard pops up, and
pressing "Start an instant meeting" without typing is exactly as fast as today. All three choices use
whatever is typed. Empty means the default. Same 60-character limit as Rename. **B**: no field before
the start. A "Name this meeting" line on the host's "Your meeting's ready" card instead. B never touches
the start, but a meeting made with "Schedule in calendar" reaches the calendar without a name.]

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
| Transcription list | others' first names, worked out when read | the name rule, still worked out when read |
| @mirror's description of the chat | others' first names, worked out when asked | the name rule, still worked out when asked |
| **Saved Clarify copies** | typed name, else "Meeting" | **unchanged** (see Invariants) |
| Tag notification (phone, email); a meeting sends no other message notification | typed name, else "your group" | **unchanged** (Non-Goal) |
| Calendar entry (Schedule in calendar) | "<host's full name>'s meeting" | typed name if any, else unchanged. The dialog that offers the calendars gets only the link code today, so the typed name has to be passed to it |
| Invitation email (Add people) | "Slava invites you to a meeting", or "Happening now: …" while the call runs | **D7** [FOUNDER DECISION: copy. Recommended, with a typed name: "Slava invites you to Product demo" and "Happening now: Slava invites you to Product demo". The name gets the same cleaning as the host's name: no line breaks or control characters.] Without a typed name: unchanged |
| Link page before being let in | host's name, photo, colour and pledge badge | unchanged under the recommendation (D8 below) |
| Incoming call | none: meetings never ring, only one-to-one chats can | nothing to change |
| Browser tab title | never a chat's name | nothing to change |
| Rename dialog | as today | unchanged. Clearing returns to the default |

**D8, link page.** The default must never appear there: it lists members, and the link page answers
anyone holding the link, signed in or not. For a *typed* name: [FOUNDER DECISION. **A (recommended)**:
not shown. The host's name stays the only thing a link reveals, as today. The email and calendar entry
the host sends carry the typed name. **B**: shown only to someone signed in who has already asked to
join. Even then, a private name ("Talk about Anna's role") reaches people the host then declines.]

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
| With D1 = A, a 1:1 member sees their own name | ACCEPT | Founder's example. Reversible in one server change |
| A group whose others all left reads "<host>'s meeting" | ACCEPT | Rare. Fixing it needs a meeting-or-group mark (Non-Goal) |
| A rename after "Schedule in calendar" leaves the old title in the calendar | ACCEPT | The calendar owns a scheduled meeting (2026-12-15, P1852) |
| A typed name travels wherever the email or calendar entry is forwarded | ACCEPT | Same as any calendar invite. The host chose the words |
| A person blocked after both joined still appears in the default | ACCEPT | Same as today. Blocks stop new joins (P1748) |

**Non-Goals**
- Do NOT change what saved Clarify copies are called.
- Do NOT change tag notifications' "your group" fallback.
- Do NOT add ringing, an agenda, a description or a meeting time (P1852: the calendar owns time).
- Do NOT add a "meeting or group" mark to chats.
- Do NOT touch P1946 (reverse call) or /prepare.
- Do NOT backfill names into existing meetings and groups. They get the default when read.

## Acceptance Criteria

Written with the recommended answers. Any other founder answer replaces the matching criterion before
`/dev` starts.

- [ ] A new meeting with only the host shows "Slava's meeting" (D3) in the Chats list, header and call screen, and shows it again after everyone else leaves
- [ ] After Anna joins Slava's meeting, both see "Anna, Slava" (D1) in the list, header and call screen
- [ ] When Anna leaves, her name disappears from the default. When Slava (host) leaves, the earliest-joined non-guest's name moves to the end (D2)
- [ ] With only guests left, the name lists them in join order with no host
- [ ] An eight-member meeting shows "Anna, Ben, Chris +4, Slava" (D4). At 320 px, a long name is cut off with "…" and does not push the row wider
- [ ] The host can type a name in New meeting and it is used by "Start an instant meeting", "Create a meeting for later" and "Schedule in calendar"; every member sees it (D6)
- [ ] Opening New meeting on a real phone shows no keyboard, and "Start an instant meeting" pressed without typing opens the call with no extra step
- [ ] Clearing the name with Rename brings back the default
- [ ] A group made with New group without a name shows the default (D5)
- [ ] "Schedule in calendar" with a typed name opens the calendar with that name as the title. Without one, the title is unchanged
- [ ] An invitation email for a named meeting carries the name in both the normal and "Happening now" versions (D7). A name containing a line break arrives on one line. An unnamed meeting's email is unchanged
- [ ] The link page before admission shows the host only, never members' names or the typed name (D8)
- [ ] A saved Clarify copy of an unnamed meeting is still called "Meeting"
- [ ] Existing unnamed meetings and groups on production show the default with no data change

## Related

P1748 (meetings) · P1800 (New group, host rule) · P1809 (guests) · P1820 (New meeting choices) ·
P1852 (calendar, invite email) · P1824 (size limit ruling) · P1946 (reverse call, excludes names)

## Open Questions

1. Should tag notifications for an unnamed meeting say something better than "your group"? Left out
   here on purpose. File separately if it matters.
