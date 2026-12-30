---
status: all-done
type: task
rank: 470
severity: medium
workstream: C1
date_reported: '2026-12-30'
created_date: '2026-12-30'
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [tests, e2e]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix]
completed_at: 2026-12-30
---

# P1981: Browser tests that fail on main, or check nothing, because what they check has moved on

## Summary

> Founder framing of the night's work, verbatim: *"Should we start Fable to analyze what we should do this time in terms of security hardening, improving code, fixing bugs?"* Choosing this item was the agent's decision, not the founder's.

On main, 17 browser tests in five files failed, and seven more never ran. A sixth file passed without checking much. None of them had found a fault in the app; each checked a screen or rule that a later decision had replaced, or was set up wrongly. A red test nobody believes also hides the next real fault: two tests of this kind stood for months in front of a wrong sentence on the letter results page (P1982).

## What was wrong, and what each file checks now

| File | Why it failed | Now |
|---|---|---|
| `p725-letter-identity` (12) | The letter lists became one tab of Artifacts (P1545): one row is one link to the letter, and the names on it are text | The same questions on today's lists: who sent it, who it went to, "Public link", the order of the lists, "New letter" on each. Pressing the name opens the letter. The check that the sender's name links to a profile moved from the page after answering, where it is plain text since P932, to the letter's cover |
| `p548-embed-collapse` (2, and 4 not run) | It read a field the test user does not have, so no test ran. Most checks were also skipped when the button was not found | The setup works, and the button must be there |
| `p548-share-dialog` | It passed, but it read the same missing field, and checked the embed code only when it found one | The code must be there |
| `p1347-topics` (1) | It looked for a topic by a title that TEST no longer holds | It makes its own two topics and removes them |
| `p1389-event-close` (1, and 3 not run) | It expected "Continue without sharing" to withdraw the permission to quote. Since P1542 only the box does; the words are removed, so nothing can be quoted | It checks that rule |
| `p769-session-end` (1) | It signed in as a third account with the partner's name. A stranger is told that the session was not found or is already full | It signs in as the partner |

One repaired check found a real fault. The name of the other person above a letter and its results is a link, and a name too long for its place was cut in the middle of a letter, without the three dots. The dots now show. The old check looked at the style only, and only if the name was on the page.

Two checks of `p725` are gone with the lists they were about: "a card body press is not a profile press" (now part of the row test), and "an unnamed sender reads Someone", which was skipped whenever the word was not on the page. The lists are opened by their address here; pressing them, and opening a sent letter, is covered by `artifacts-page.test.tsx`.

## Acceptance Criteria

- [x] The six files pass.
- [x] A long name above a letter ends with three dots.
- [x] Each changed check fails when the thing it checks is broken in the app.

## Evidence

- All six files on TEST, no retries: 60 tests pass, one was already skipped (P736).
- 14 deliberate breaks in the app's code, one per checked surface, in two runs: every changed test failed. The app's code was put back after each run.
- The long name: the check fails on the old row (the box is a flex box) and passes on the new one.

## Affected Files

- `src/app/components/letters/letter-participant-row.tsx`
- `e2e/p725-letter-identity.spec.ts`, `e2e/p548-embed-collapse.spec.ts`, `e2e/p548-share-dialog.spec.ts`, `e2e/p1347-topics.spec.ts`, `e2e/p1389-event-close.spec.ts`, `e2e/p769-session-end-terminal-authority.spec.ts`
