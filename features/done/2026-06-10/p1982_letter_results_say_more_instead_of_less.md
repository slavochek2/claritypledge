---
status: all-done
type: bug
rank: 80
severity: high
workstream: C1
date_reported: '2026-12-30'
created_date: '2026-12-30'
drafted_by: opus
exec_model: opus
exec_effort: medium
tags: [letters, results, calibration]
disclosure: public
pipeline_ran: [create-bug, reproduce, fix]
completed_at: 2026-12-30
---

# P1982: A private letter's results page says "more" where it should say "less", and the demo swaps the two people's numbers

## Summary

Under the two numbers, the results page of a private letter says which way they differ. It said the opposite, to both people. The author believed the reader's understanding to be 3, the reader said 8, and the author read "You think Bob understand **more** than they think".

The numbers themselves were right. When both were equal, the sentence was right too.

Checking every other place found a second one: in the two-person demo (`/demo`), the listener's screen put each number under the other person's name, and said "underestimated" for "overestimated".

## Root Cause

One flag, two meanings. The page set `isOverconfident` when the author's number was the higher one. The sentence reads it as in `/live`: the reader rates themselves higher than the author does. It has been so since the results page was built (P699, 2026-04-13); the box of that time and the line that replaced it (P904) read it the same way.

The screen a reader sees right after answering (`letter-reveal-numeric.tsx`) compares the numbers itself and was right, so the two screens of one letter contradicted each other.

Every other place that names a direction was read and is right: `/live` (`live-mode-view.tsx`, `gap-banner.tsx`), the reveal, the profile's calibration (`to-user-calibration.ts`, `calibration-display.tsx`) and the listener breakdown. No email, server function or migration states one. Only the results page and `/live` set this flag, and only the two sentence components read it.

In the demo, the result card printed "my rating" under the speaker's name on both screens. That is only true on the speaker's.

## Fix

The page sets the flag as `/live` does, and the type says what it means. The demo's card takes the speaker's and the listener's number by role.

## Expected vs Actual

- **Expected:** author 3, reader 8: "less". Author 8, reader 3: "more".
- **Actual:** the other way round, for the author and for the reader.

## Affected Files

- `src/app/pages/letter-results-page.tsx`
- `src/app/components/partners/rating-card.tsx`
- `src/app/types/index.ts`, `src/app/components/letters/story-walk-gap-line.tsx` (descriptions only)

## Invariants

- Public letters show no such line (P1379).

## Risks / Non-Goals

- Results already read cannot be corrected for the people who read them; anyone who opens the page again sees the right sentence.
- "You think Bob understand" should be "understands". The sentence exists in 20 translations, so it is not changed here.

## Acceptance Criteria

- [x] Author 3 and reader 8 gives "less", 8 and 3 gives "more", equal numbers give "exactly as much", for the author and for the reader.
- [x] In the browser, on real letters: both directions for the author, and one for the reader.
- [x] The demo's result shows each number under its own person's name and the same verdict, on both screens.

## Evidence

- `src/tests/p1982-letter-results-less-or-more.test.tsx` draws the whole page from the numbers the server returns: 4 of 4: each pair of numbers is read by the author, by the author of a letter to an unnamed reader, and by the reader; with one number missing there is no sentence. On the old code the two unequal cases fail.
- `e2e/p699-letter-results-sender.spec.ts` and `e2e/p699-letter-results-receiver.spec.ts`: the test of the removed box now checks this line, in both directions for the author.
- `src/tests/p1982-demo-result-reads-the-same.test.tsx`: 6 of 6, three verdicts on two screens. On the old code the listener's screen fails.
- `src/tests/p1379-author-and-results-views.test.tsx` built its data with the same reversed rule; it follows the page now, and its check names the direction.
