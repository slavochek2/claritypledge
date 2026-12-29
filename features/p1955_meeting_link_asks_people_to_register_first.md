---
status: week
type: change-request
drafted_by: opus
exec_model: opus
exec_effort: high
rank: 482
workstream: chats
changes: p1809
tags: [redesign, p1809, meetings, guests, sign-in]
related: [p1809, p1852, p1748, p1954]
created_date: '2026-12-29'
disclosure: public
delivery_stage: change-request
pipeline_ran: [change-request]
---

# P1955: A meeting link asks people to register first, and guest stays one press away

> **Redesign of:** [P1809: Guests join a meeting from a link with a name, as a held account they can claim later](done/2026-06-10/p1809_meeting_placeholder_guests.md)
> **What was wrong:** The first screen of a meeting link makes "Continue as guest" the one big button and
> puts a single "Sign in" under it, on another page. That page is for people who already have an account:
> a new person who types an email there reads "No account found with this email. Sign up instead." So the
> people a host invites through a calendar are steered to being guests, and the email way is a dead end for them.

## Operating Mode

> This spec is an **incremental correction** to P1809, not a greenfield design.
> P1809 is shipped history: apart from the `superseded_by` link, it is not edited.
> Everything P1809 decided and this spec does not name stays as it is.

## Problem Statement

A host schedules a meeting in their own calendar (P1852 D4). The calendar sends one invitation with the
right time and one shared link, `/m/{code}`. The host wants the invited person to end up registered.

> Founder framing, verbatim, 2026-12-29: *"i want to make sure that when he clicks he registers"* ·
> *"he gets an email it doesn't say when is the meeting"* · *"it's not the same link as in the calendar
> invite you know and it has no time"*

The emailed personal invite (P1748) does register people, but it is a second invitation, with another link
and no time. The shared link cannot sign anyone in by itself: it is the same for every guest and the host
sees it, so it proves nothing about who opened it. Therefore the page behind it is where people register.

P1809's problem (get into a call without registering first) stays valid and stays solved: guest is still there.

**Founder decision, 2026-12-29:** Google is the main button, email stays an option for any address (not only
Gmail), guest is the smaller option below. This reverses P1809 D7's order and D12.3's single "Sign in".

## Jobs To Be Done

- **Preserved from P1809:** join from a link with only a name; keep the meeting if registering later; the host decides who gets in.
- **Corrected:** signing in or up from the link was one small button leading to a page for existing accounts.
- **New:** someone invited through a calendar registers on the way into the meeting.

## Current State

`DoorChoice` in `src/app/pages/meeting/GuestDoor.tsx`; the press on "Sign in" opens `/login?redirect=/m/{code}`
(`MeetingLinkPage.tsx`).

```
   Ana invited you to a meeting
   [ own tile: microphone, camera ]
   [      Continue as guest      ]   filled blue
        Or sign in to join
   [           Sign in           ]   blue border -> /login
```

## Root Cause

P1809 D7 copied Google Meet's door. Meet has no interest in turning a guest into a user; the host here does.
D12.3 then folded the sign-in ways into one "Sign in" that opens `/login`, whose email form refuses an unknown
address (`login-form.tsx`, `check === 'absent'`). `/signup` accepts both new and existing addresses, because it
asks for a sign-in link without checking for an account first (`signup-page.tsx` `handleSubmit`, `api.ts` `signInWithEmail`).

## Redesign

```
   Ana invited you to a meeting
   [ own tile: microphone, camera ]
   [ G   Continue with Google    ]   the main button
   [     Continue with email     ]   blue border -> /signup, back to this meeting
          Continue as guest          smaller, text only, at least 44 px high
   By continuing, you agree to our Terms. Read our Privacy Policy.
```

1. **Continue with Google** is the shared `GoogleAuthButton` (it handles the store app and remembers the terms
   press), returning to `/m/{code}`. It keeps the look it has on the login page.
2. **Continue with email** opens `/signup?redirect=/m/{code}`. That page takes any address, new or existing, and its
   "Already have an account? Log in" keeps the return path.
3. **Continue as guest** leads to P1809's name step, unchanged, whose Back returns here.
4. The existing terms line (`SignupTermsLine`, "By continuing") stands under the buttons, because Google can create
   an account from here.
5. After signing in, the person is back on `/m/{code}` and asks to join as any signed-in person does. Nothing seats them.

| Item | Text |
|---|---|
| Google | **Continue with Google** (founder, 2026-12-29; the site's existing label) |
| Email | [FOUNDER DECISION at UAT: copy] draft "Continue with email" |
| Guest | **Continue as guest** (unchanged) |
| "Or sign in to join" | removed |

## Predecessor Sections Superseded

| Section | P1809 said | Status | Replaced by |
|---|---|---|---|
| D7 | "First screen: "Continue as guest" (primary), then "Or sign in to join" with the sign-in ways we have." | Superseded (order and emphasis) | Redesign 1-3 |
| D12.3 | "one "Sign in" (an account is made from there)" | Superseded | Redesign 1-2 |
| D13.2 | "One line under "Ask to join"" | Extended: the line also stands on the first screen | Redesign 4 |

## Invariants

- **A Google or email button on this page is never offered to a browser that holds a guest session.** An ordinary
  sign-in from there makes a second account and loses the guest's meeting; `guest-account.ts` links a login instead.
  Today a held session skips this screen; that must stay so.

Carried from P1809, unchanged:

- Held accounts are denied by default; only the meeting surfaces admit them.
- A held account reads or writes only meeting chats it was let into by a host, enforced by the database.
- A guest is seated only by a host's press. A link alone never seats anyone. Signing up gives back a seat the host
  had already given, never a new one, and never one the host took away.
- A held account never becomes the meeting's host.
- For a guest, leaving the call is leaving the meeting. A lost connection is not.
- A guest's call screen cannot be closed while their call is on, and no route shows them a chat page.
- Every chat, Clarify, round and call function a guest can reach is listed and tested with a held account.
- A freed or re-used seat never shows a previous occupant's history.

## What Stays the Same

- The calendar owns scheduled meetings: no time stored, no email of ours (P1852 D4).
- The name step, the microphone question, waiting, admission, the call and the after-call offer.
- The emailed invite from Add people, and its page.
- The `/login` and `/signup` pages, and the database.

## Surfaces in Scope

**In scope:** `GuestDoor.tsx` (`DoorChoice`), `door-copy.ts`, `MeetingLinkPage.tsx`, the tests that state the old order,
the one sentence in `docs/support-guide.md`, and `docs/technical/authentication.md` if it describes the order.

**Out of scope:** `/login`'s "No account found" message for everyone else; letting an expected guest in without the host's press.

## Risks

| Risk | Label | Note |
|---|---|---|
| Someone hesitates at a sign-in button and does not join | ACCEPT | Founder decision; guest is one press away on the same screen |
| The email arrives late, just before a call | ACCEPT | Guest stays on the first screen, also after Back |
| Google refuses to run inside some apps' built-in browsers | ACCEPT | Email and guest work there |
| One more button and a line push something off a small phone | MITIGATE | Check 375 and 320 wide, and a real phone (P1830) |
| P1954 (languages) edits the same files | MITIGATE | Whichever ships second merges the copy file |

## Acceptance Criteria

- [ ] Signed out, `/m/{code}` shows Continue with Google, Continue with email, Continue as guest, in that order, with the terms line; Google is the most prominent and guest the least.
- [ ] Continue with Google starts Google's sign-in with `/m/{code}` as the return path.
- [ ] Continue with email opens the sign-up form; a **new** address gets a link that signs them in and brings them to the same meeting.
- [ ] The same form with an address that **already has an account** signs that account in and brings it to the same meeting.
- [ ] After either, the person still has to ask, and the host still has to let them in.
- [ ] Continue as guest works as before, and Back returns to the three choices.
- [ ] A browser holding a guest session never sees the Google or email button on this page.
- [ ] A dead link shows none of the three choices.
- [ ] The first screen fits at 1280, 375 and 320 wide with nothing cut off.
- [ ] Browser check owed: the first screen on a real phone, no button under the browser's bars.
- [ ] Surfaces not in scope are unchanged, and P1809's other tests still pass.

## Next Steps

Targeted change with settled decisions: `/dev` directly.
