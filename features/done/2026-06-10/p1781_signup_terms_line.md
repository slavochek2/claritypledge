---
status: all-done
type: story
rank: 400
severity: medium
created_date: '2026-12-04'
drafted_by: opus
exec_model: opus
exec_effort: high
tags: [terms, auth, signup]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
completed_at: 2026-12-04
---

# P1781: One terms line at sign-up, for Google and email

## Problem

The sign-up form has a terms tick box, and the Google button does not. A person who just signed up with Google then gets a popup about changes to terms they never saw.

Founder, 2026-12-04:

> "Because this is not, this bump is for changes, but not for sign up. For sign up, I'm supposed to see the terms as part of sign up process, you know?"

## Appetite

Sign-up screens only. Reversible. No migration.

## Solution

Founder approved, 2026-12-04, exact text: "By creating an account, you agree to our Terms. Read our Privacy Policy." Terms and Privacy Policy are links. It replaces the tick box and stands above the buttons wherever Google can create an account: sign-up, login, contact code, joining a live session.

Pressing the button is remembered by that browser and saved as a record plus version once the new account is signed in. No popup then.

## Invariants

- A version is saved only together with a record.
- An existing account keeps its version and gets no record from this.
- In doubt (other browser, too late, storage off), the existing popup asks.

## Risks / Non-Goals

- The pledge form is unchanged. ACCEPT.
- The record's mode is `notice`: the person pressed a button under a notice, not an "I agree" button. ACCEPT.

- Server cost: one read, one record insert and one profile update per new account, replacing the same saves from the popup. The browser tests add about 10 requests and one temporary account per run. ACCEPT.
- A failed Google attempt drops an email answer waiting in the same browser; the popup asks. ACCEPT.
- On a shared browser, another new account's sign-in within minutes of the press could match. Needs two people signing up in two tabs at once. ACCEPT.

## Done-When

- [x] New Google account: line shown, no popup, one record and the version saved
- [x] New email account: no tick box, line shown, one record and the version saved
- [x] Existing account: nothing saved by the line
- [x] The line shows on all four screens, at 320, 375 and desktop width
