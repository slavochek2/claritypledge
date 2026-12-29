---
status: all-done
type: bug
rank: 463
severity: medium
workstream: C1
date_reported: '2026-12-26'
created_date: '2026-12-26'
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [letters, auth, account-switch]
disclosure: public
pipeline_ran: [create-bug, fix]
completed_at: 2026-12-29
---

# P1935: A letter opened signed out stays on screen when the wrong person signs in

## Summary

A private letter opened through its link while nobody is signed in stays on screen when someone it is not addressed to then signs in (their own sign-in link in another tab). They can open and read it, where a fresh load of the same address says "This link is for a different account".

**Corrected 2026-12-29.** The bug as filed, one signed-in account replacing another, does not happen in the app: `ChatProvider` remounts every page when a person leaves or is replaced (P1560, 2026-10-24), so the letter page starts over. Driven in a browser on the unchanged page: the letter was gone at once, on the cover and mid-reading. That provider deliberately keeps the page when nobody was signed in before, and that is where the real gap was.

## Root Cause

A link read made for nobody carries no verdict on the reader (`is_intended_recipient` is null). When someone signs in afterwards, the load effect in `src/app/pages/letter-reading-page.tsx` runs again but returns at once because the letter is already loaded (the P694 guard, so the receiver's own sign-in does not flash). The check that leads to `wrong_user` therefore never runs for that person.

How far it reaches: only someone who already has the letter's link, in a browser where it was opened signed out. The link read has always returned the letter to anyone holding the link; the page's check is what tells a wrong reader so. The server already refuses to let such a person claim the letter (P1487).

## Invariants

- A person who signs in on a letter that was loaded for nobody is told the same as on a fresh load about whether it is theirs. A letter already linked to their account is theirs, whatever their address is now.
- The P694 guard keeps working: the receiver's own sign-in must not flash or reload the letter.
- One person replacing another is reset above the page, by `ChatProvider`. Do not add a second reset here.

## Reproduction Steps

1. Signed out, open a private letter's link (`/letter/<delivery>?token=<token>`). The cover shows.
2. In another tab of the same browser, sign in as someone who is not the receiver.
3. Before the fix: the first tab still shows the cover, and "Open the Letter" opens it. A reload shows "This link is for a different account".

**Reproduction rate:** every time (`e2e/p1935-letter-follows-the-account.spec.ts` on the page before the fix).

## Affected Files

- `src/app/pages/use-letter-late-sign-in.ts` (new): the late sign-in claim (P710, moved here unchanged) and the new question to the server.
- `src/app/pages/letter-reading-page.tsx`: calls it.

## Severity

**Medium**, as filed. The person needs the letter's link and must have opened it signed out.

## Fix Approach

When someone signs in on a letter that was loaded for nobody, read the link once more in the background. If the server says it is not addressed to them, show the wrong-account screen. Otherwise nothing on screen changes. If that read fails, the letter stays as it was.

Not covered, and unchanged: the receiver's own late sign-in keeps the page as it was loaded for nobody, so what a fresh load adds for a signed-in receiver (a finished letter opening on its last screen, their explain-backs, adding a story) shows after a reload.

Tried first and dropped: a new page key when the account changes. It duplicated `ChatProvider` and left the real gap open; its browser test passed on the old page, which is how the wrong cause was found.

## Acceptance Criteria

- [x] After a direct switch from receiver A to non-receiver B on a loaded letter, B never sees A's letter. (Browser, cover and reading; already true through `ChatProvider`, now covered by a test.)
- [x] Opened signed out, then someone it is not addressed to signs in: they see "This link is for a different account". (Browser and unit; both fail on the page before the fix.)
- [x] A sign-in that completes the receiver's own first open does not reload or flash the letter (P694). (Browser: the same button element stays; unit.)
