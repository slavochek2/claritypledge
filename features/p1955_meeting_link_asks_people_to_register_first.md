---
status: qa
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
delivery_stage: ship
pipeline_ran: [change-request, dev, ship]
spec_review_hash: 503ecb18621fb142e7c717635d5dfc48743188ab8e2db19a07c9c137df566c43
spec_review_vendors: [gemini, openrouter]
---

# P1955: A meeting link asks people to register first, and guest stays one press away

> **Redesign of:** [P1809: Guests join a meeting from a link with a name, as a held account they can claim later](done/2026-06-10/p1809_meeting_placeholder_guests.md)
> **What was wrong:** The first screen of a meeting link makes "Continue as guest" the one big button and
> puts a single "Sign in" under it, on another page. That page is for people who already have an account:
> a new person who types an email there reads "No account found with this email. Sign up instead." So the
> people a host invites through a calendar are steered to being guests, and the email way is a detour most of them will not find.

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

**Founder feedback after trying the first build, 2026-12-29, verbatim (dictated):** *"The back button is weird… positioned weirdly"* ·
*"instead of below appearing the name and then ask to join"* · *"if I go for example continue by email it kind of switches completely to
create account it's weird… the design changes you know completely"* · *"for a second I see white blinking then I see black and then I have
to click on ask to join"* · *"I don't see that I'm logged in"*. Six changes were proposed and approved the same day; they are Redesign 10-15.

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
   By continuing, you agree to our Terms. Read our Privacy Policy.
   [ G   Continue with Google    ]   the main button
   [     Continue with email     ]   blue border
          Join as guest              smaller, text only, at least 44 px high
```

The two other steps, under the same title and tile, which do not move:

```
   guest:  [ Enter your name ]                 email:  terms line
           [   Ask to join   ]                         [ Enter your name  ]
           terms line                                  [ Enter your email ]
           Other ways to join                          [ Email me a link  ]
                                                       Other ways to join
```

1. **Continue with Google** is the shared `GoogleAuthButton` (it handles the store app and remembers the terms
   press), returning to `/m/{code}`. It keeps the look it has on the login page.
2. **Continue with email** asks for a name and an address on the same screen (Redesign 11) and sends the link `/signup` sends:
   any address takes it, new or existing, and it leads back to `/m/{code}`.
3. **Join as guest** leads to P1809's name step (Redesign 10 and 12 change its title and its Back).
4. The existing terms line (`SignupTermsLine`, "By continuing") stands above the buttons, because Google can create
   an account from here and the press is the acceptance (P1781: above every Google button). An emailed link opened in
   another browser than the one it was asked from meets the site's terms prompt once (P1768, unchanged).
5. After signing in, the person is back on `/m/{code}` and asks to join as any signed-in person does. Nothing seats them.
   Someone who was already let into this meeting goes straight in, as today.
6. **Short phones:** where the visible height is 640 px or less, the person's own tile on this screen is at most 18% of
   it, so all three choices stay in view. Measured before this: "Continue as guest" was cut off at 375x553.
7. **A dead link makes no account** (P1809 D13.2), also for Google and email: the press reads the link again first. If that
   read fails, the press goes on. Until the first answer the three choices show.
8. **A sign-in that did not finish leads back to the meeting:** "Sign in again" (cancelled at Google) and "Send me a new
   link" (an expired email) open `/m/{code}`, not `/signup`, which has no guest choice.
9. **A late email never takes a guest out of a meeting without asking.** An emailed sign-in link opened in a browser whose
   guest session is in use in a meeting shows one screen first and does not spend the link. A link that adds an email to
   the guest's own account (`email_change`) never asks.
10. **One screen that stays put.** The title and the person's tile keep their place and size on every step: the three choices, the
    name, the email, "Check your email", asking and waiting. Only what is under the tile changes.
11. **Email on the same screen.** After "Email me a link" the step says "Check your email" there, with "Send it again" and "Use a different email".
12. **"Other ways to join"**, a text link last in the step, replaces the Back above it. The name and the email are
    browser-history entries, so the browser's Back also returns to the three choices; before, it left the meeting. Back while "Ask to join"
    runs withdraws the ask, also when it has already reached the host. If the guest's account was made by then, they stay a guest (P1809:
    another sign-in would make a second account) and can still ask. "Check your email" survives a reload, which phones do after a visit to the mail app. A registered person's Back is an arrow in the window's corner.
13. **Dark all the way** from Google or the email back to the meeting: the app's first paint, the empty page the Google return steps back
    from (P1913), `/auth/verify`, `/auth/callback` and the late-email page, only when they lead to a meeting. Still light: the pages that say a
    sign-in failed, and the site's own terms prompt, a card that a new person meets once when the email is opened in another browser (P1768).
14. **It shows who you are** when asking and waiting: "Joining as Mia Member", or "Joining as Lena (guest)", with the photo in the tile.
15. **One press after signing in.** The answer to the microphone question also sends the request. If the microphone was allowed
    or blocked before, there is no question and "Ask to join" is the press. Nothing is sent without a press: a calendar link may be opened days early.

| Item | Text |
|---|---|
| Google | **Continue with Google** (founder, 2026-12-29; the site's existing label) |
| Email | "Continue with email" (founder, 2026-12-29: shipped as drafted) |
| Way back | **Other ways to join** (founder, 2026-12-29) |
| Who you are | **Joining as {name}**, **Joining as {name} (guest)** (founder, 2026-12-29) |
| Email step | (founder, 2026-12-29: shipped as drafted) "Enter your email", "Email me a link", "Sending...", "Check your email", "We sent a link to {email}. Open it to come back to this meeting.", "Send it again", "We sent it again.", "Use a different email", "We couldn't send the email. Please try again."; at a send limit the server's own words, which say how long to wait, as on `/signup` |
| Guest | **Join as guest** (founder, 2026-12-29; it was "Continue as guest", which reads too much like "Continue with email") |
| "Or sign in to join" | removed |
| Late email, title | [FOUNDER DECISION at UAT: copy] draft "You're in a meeting as a guest" |
| Late email, text | [FOUNDER DECISION at UAT: copy] draft "To stay in it, go back to the meeting's tab. If you sign in now, you leave the meeting and have to ask to join again." |
| Late email, button | [FOUNDER DECISION at UAT: copy] draft "Sign in and leave the meeting" |

## Predecessor Sections Superseded

| Section | P1809 said | Status | Replaced by |
|---|---|---|---|
| D7 | "First screen: "Continue as guest" (primary), then "Or sign in to join" with the sign-in ways we have." | Superseded (order and emphasis) | Redesign 1-3 |
| D12.3 | "one "Sign in" (an account is made from there)" | Superseded | Redesign 1-2 |
| D7, name step | Its own title "Enter your name to join" and a Back above it | Superseded | Redesign 10, 12 |
| P1857 D105 | After the microphone question is answered on the ask step, "Ask to join" shows and is pressed | Superseded for that step | Redesign 15 |
| D13.2 | "One line under "Ask to join"" | Extended: the line also stands on the first screen | Redesign 4 |

## Invariants

- **A Google or email button on this page is never offered to a browser that holds a guest session.** An ordinary
  sign-in from there makes a second account and loses the guest's meeting; `guest-account.ts` links a login instead.
  Today a held session skips this screen; that must stay so.
- **No emailed link replaces a guest session that is in use in a meeting without asking the person first.**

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
- The microphone question's words and its two answers, waiting, admission, the call and the after-call offer. The host lets people in, also registered ones.
- The emailed invite from Add people, and its page.
- The `/login` and `/signup` pages, and the database.
- The words of the "Sign-in didn't finish" page, which say "already used or has expired" to someone who cancelled.

## Surfaces in Scope

**In scope:** `GuestDoor.tsx` (`DoorChoice`), `GuestTile.tsx` (its height limit), `door-copy.ts`, `MeetingLinkPage.tsx`,
`google-auth-button.tsx` (`beforeLeave`), `recovery-href.ts`, `AuthVerifyPage.tsx` with `GuestInMeeting.tsx`, the tests that state the old order;
for Redesign 10-15 also the door's new files beside them (`MeetingShell`, `SignedOutDoor`, `DoorEmail`, `OtherWays`, `JoiningAs`, `use-door-step`,
`use-door-email`), `use-mic-question.ts`, `GuestWaitingScreen.tsx`, `signup-page.tsx` (two helpers moved to `signup-form.ts`),
`index.html`, `App.tsx`, `AuthCallbackPage.tsx` and `arrival-loader.tsx` (the dark arrival);
the one sentence in `docs/support-guide.md`, and `docs/technical/authentication.md` if it describes the order.

**Out of scope:** `/login`'s "No account found" message for everyone else; letting an expected guest in without the host's press.

## Risks

| Risk | Label | Note |
|---|---|---|
| Someone hesitates at a sign-in button and does not join | ACCEPT | Founder decision; guest is one press away on the same screen |
| The email arrives late, just before a call | MITIGATE | Guest stays on the first screen, also after Back; opening the email later asks first (Redesign 9) |
| Google started in the Android app and finished only after joining as a guest | ACCEPT | Needs someone to leave Google open, join as a guest, then return to it; not seen, not tested |
| Someone answers the microphone question only to set the microphone, and has asked to join | ACCEPT | Founder decision; "Cancel" takes the request back, and the tile's own microphone button asks nobody |
| "Other ways to join" and "Join as guest" stand in the same place: a double tap goes there and back | MITIGATE | A press within 350 ms of a step change does nothing; tested live with taps |
| The tab left on "Check your email" takes the call from the tab the person joined in | MITIGATE | Shown again, it goes to the chat and starts no call, unless the person pressed "Ask to join" or "Cancel" in it. Someone who closes the other tab and waits in this one presses "Join call" in the chat |
| Back in the moment the guest's account is being made: Google and email are gone for this visit | ACCEPT | About a second long; they can still ask as a guest, and register after the meeting. Ending the session instead would touch a login all tabs share |
| Google pressed on a slow line, then guest: the browser still leaves for Google | MITIGATE | The press ends with its step while the link is read. Once Google's own page is loading the browser may still go there; its Back returns |
| On a short phone the microphone question at the guest's name moves "Other ways to join" below the first screen | ACCEPT | The page scrolls, and the browser's Back does the same |
| A guest whose late email is also expired presses "Send me a new link" and gets a second meeting tab without an email choice | ACCEPT | Needs a dead link during a meeting; the first tab keeps the meeting |
| After "Cancel" with the microphone question open, its answer asks again | ACCEPT | The question stands where "Ask to join" would, and says nothing else (Redesign 15) |
| Someone who joined after going through the name or email step presses Back once without effect | ACCEPT | The second press leaves, as before |
| A name of one letter is refused by the email step and taken by the guest step | ACCEPT | `/signup`'s own rule |
| Microphone and camera choices made here are lost on the way through a sign-in | ACCEPT | They choose again at "Ask to join" |
| Google refuses to run inside some apps' built-in browsers | ACCEPT | Email and guest work there |
| One more button and a line push something off a small phone | MITIGATE | Redesign 6; checked at 375x553 and 320x568, and on a real phone (P1830) |
| P1954 (languages) edits the same files | MITIGATE | Whichever ships second merges the copy file |

## Cost Budget

What the product adds, and one full run of `e2e/p1955-meeting-link-registers.spec.ts`.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | 1 extra `circle_door` read per press of Google, "Email me a link" and "Send it again" | none: no timer | users created 2 fixtures + 3 by email + 1 guest = 6, deleted 6; email links asked for 4, minted 4 more by the test |
| Egress (bytes) | 1 x about 360 (P1809's measure) | 0 | 4 link requests and 4 mints, a few KB |
| Log lines | 1 | 0 | about 1 per request above |
| Service unit x price | none | none | none: no call is started |

1. **Fits the plan limit today?** Yes. Product: presses per month x 360 bytes against 5 GB egress; a million presses is 0.36 GB.
   Tests: they run on our own TEST server, which has no per-request price; runs per month x 6 users.
2. **Fits at 10x?** Yes, by the same arithmetic (3.6 GB at ten million presses).

## Acceptance Criteria

Every TEST run here carries the runner's note "started on other code": the shared server's edge functions are not this branch's. This change has
no server code, and the page's reads are database calls. The emailed link is minted by the test for the callback the form asked for, because the test
has no mailbox; the request, the account and the return are real.

- [x] Signed out, `/m/{code}` shows Continue with Google, Continue with email, Join as guest, in that order, with the terms line; Google is the one filled button, email has a blue border, and guest is words only. — `e2e/p1955-meeting-link-registers.spec.ts` on TEST, 9 passed; the look by a separate screenshot review.
- [x] Continue with Google starts Google's sign-in with `/m/{code}` as the return path. — `e2e/p1955-meeting-link-registers.spec.ts` on TEST, 9 passed.
- [x] Continue with email asks for the address on the same screen; a **new** address gets a link that signs them in and brings them to the same meeting. — `e2e/p1955-meeting-link-registers.spec.ts` on TEST, 9 passed: the email opened in the same browser and in another one.
- [x] The same form with an address that **already has an account** signs that account in and brings it to the same meeting. — `e2e/p1955-meeting-link-registers.spec.ts` on TEST, 9 passed.
- [x] After either, someone not yet in the meeting still has to ask, and the host still has to let them in. — `e2e/p1955-meeting-link-registers.spec.ts` on TEST, 9 passed: they ask, wait, and hold no seat; being let in as a registered person: "D84" in `e2e/p1857-round6.spec.ts`, as a guest: test 2 of `e2e/p1809-meeting-guest.spec.ts`.
- [x] Join as guest works as before, and "Other ways to join" and the browser's Back return to the three choices. — tests 1 to 5 of `e2e/p1809-meeting-guest.spec.ts` in a real call; the ways back: `e2e/p1955-meeting-link-registers.spec.ts`.
- [x] A browser holding a guest session never sees the Google or email button on this page. — `src/tests/p1809-guest-door.test.tsx`.
- [x] A dead link shows none of the three choices once the server has said so, and pressing Google or email on a link that died since makes no account. — `src/tests/p1809-guest-door.test.tsx`.
- [x] Cancelling at Google leads back to the meeting's first screen in one press. — `e2e/p1955-meeting-link-registers.spec.ts` on TEST, 9 passed: opened at the address Google sends a cancel to, not through Google's own page.
- [x] A guest waiting in a meeting who opens the late sign-in email in the same browser is asked first, and stays in the meeting if they do nothing. — `e2e/p1955-meeting-link-registers.spec.ts` on TEST, 9 passed.
- [x] All three choices are in view without scrolling at 1280x800, 768x1024, 375x643, 360x643, 375x553 and 320x568, with a title of two lines on the phones. — `e2e/p1955-meeting-link-registers.spec.ts` on TEST, 9 passed, measured at each size.
- [x] The title and the tile keep their place on all steps, and each step's last button is in view with nothing scrolled (the guest's microphone question: see Risks). — same live test at 1280x800, 360x643, 375x553 and 320x568: choices, name and email equal; "Check your email", asking and waiting equal.
- [x] No light screen between Google or the emailed link and the meeting. — same live test, every frame at three points; Google by the stand-in of P1913 with the real `/auth/callback`. With the dark arrival switched off both fail on white. The empty page of P1913 never painted in the test, so its colour is a precaution.
- [x] Asking and waiting say who is joining, member and guest. — same live test.
- [x] After signing in, one press on the microphone question sends the request; the tile's own microphone button sends none. — the press: same live test and `src/tests/p1955-one-screen.test.tsx`; the tile's button: `src/tests/p1857-round6-mic.test.tsx`.
- [x] Browser check owed: the first screen on a real phone, no button under the browser's bars. — Galaxy S22 Ultra, `scripts/phone-check-android.mjs`, exit 0: 643 px visible, the three buttons end at 487, 543 and 599. Guest and email steps looked at too, keyboard open and closed: the step's main button is in view in both. The look found two faults, now fixed and tested: "Other ways to join" lit up white after the tap before it, and on the email step it ended 12 px below the screen.
- [x] The way back is the last thing in the step, under its main button; no Back stands above the title for someone who is not registered. A registered person's Back is an arrow in the window's corner. — measured on the guest step at 1280x800, 320x568 and 360x643: 64 px under "Ask to join", nothing above the title; the arrow, signed in at 1280x800 and 360x643: 44 px wide, 8 px from the corner, and no row of its own.
- [x] A registered person sees their own photo in the tile while asking and waiting. — `src/tests/p1955-one-screen.test.tsx`.
- [x] The unit tests that cover this page, the Google button and the emailed-link page pass, and so does `e2e/p1809-meeting-guest.spec.ts`. — on this branch moved onto main with P1947: all unit tests, 25,153 passed, 0 failed; the guest live test 9 of 9 on TEST.
  Two other live runs of it failed once each. A leftover guest's page could not reach TEST for a few seconds and said so; this machine lost its connection to TEST for about 4 s twice in 465 tries in that hour. Before that, an admitted guest's page sent nothing for 45 s: **cause not proven**; that step passed in the 10 runs after it, 8 of them in a row. Every live run here says `FUNCTIONS: started-on-other-code` (this branch changes no server function except the support guide's text).

**After P1954 (the app in many languages) landed first:** this branch became one commit on top of it, every new text goes through the
translation system, and the language list stands above every step (nothing shows while languages are off). On that commit: all unit tests, 25,534 passed, 0
failed; `e2e/p1955-meeting-link-registers.spec.ts` 9 of 9; `e2e/p1809-meeting-guest.spec.ts` 9 of 9 on the third run. The two runs before it failed because the
dev server reloaded every open page when it met a library for the first time (its log, 18:48:28 and 18:52:34); the built app has no such step.
Known for the day languages go live: with the list above the door, the email step's last button no longer fits a 643 px phone screen, and an error already on the email step keeps the old language.

## Next Steps

Targeted change with settled decisions: `/dev` directly.
