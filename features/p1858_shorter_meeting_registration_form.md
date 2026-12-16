---
status: qa
type: change-request
drafted_by: opus
exec_model: opus
exec_effort: high
rank: 421
workstream: events
changes: p1819
tags: [redesign, p1819, events, registration]
created_date: '2026-12-16'
disclosure: public
delivery_stage: ship
pipeline_ran: [change-request, dev, ship]
spec_review_hash: eb263598af583b2f6cbf56efcef9a5417241b5970ba8c510ad830c529b9f5e2f
spec_review_vendors: [gemini, openrouter]
---

# P1858: The roundtable registration form is three quick questions

> **Redesign of:** [P1819](done/2026-06-10/p1819_event_page_film_questions_meeting_kinds.md), its registration questions only.
> **What was wrong:** 23 meetings and four frequencies are stacked as full-width boxes, so three questions look like a long
> form. The frequency question asks about all meetings, not high-stakes ones, and has no "never". The LinkedIn help text
> says only the host sees the link, but the link is saved to the profile, where anyone can read it for a verified person
> who signed the pledge.

## Operating Mode

> An incremental correction to P1819, which is read-only shipped history. Implement the delta below.

## Problem Statement

Founder, 2026-12-16, after trying the form on production:

> "That's not true, right?" (the LinkedIn help text)

> "now it's so long it's so long it's too long and then shareholder and board decisions nobody ever would have that.
> Maybe it should be multiple choice and ability to add a meeting."

> "which ones should be pretty easy to add your own. It has to be compact. It looks like it's a very long thing, but it's
> not. It's only three questions. It's quick. It's 30 seconds."

## Jobs To Be Done

- **Preserved from P1819:** the host can match a registration to a person and see whether they lead high-stakes meetings.
- **Corrected:** the person registering sees at a glance that this takes 30 seconds, and reads nothing untrue.
- **New:** they can name a meeting that is not in the list.

## Current State

LinkedIn, then four stacked radio boxes ("How often do you host meetings?"), then 23 stacked checkboxes in two groups with a
limit of three, then the button. An intro line and two privacy lines.

## Root Cause

- `MeetingRegistrationQuestions.tsx` renders every entry of `MEETING_KIND_GROUPS`, the whole /meeting-types catalogue, as a
  full-width box. A reference catalogue was used as a form.
- `linkedinHelp` and `privacy` describe the answers row (own row or host, by RLS). They ignore the second copy that
  `register_with_meeting_answers` writes to `profiles.linkedin_url`, which `get_profile_by_id` returns to anyone when the
  person is verified and has pledged.

## Redesign

Approved by the founder in chat, 2026-12-16; rounds 2 and 3 the same day, after trying the form:

```
Reserve a seat

How often do you lead high-stakes meetings?
[ Daily | Weekly | Monthly | A few times a year | Never ]      <- one joined bar

Which of your meetings are high-stakes?       <- hidden on Never
Pick all that apply.
([ ] Hiring) ([ ] Firing) ([ ] Project kickoff) ([ ] Feedback) ([ ] Conflict)
([ ] Budget) ([ ] Strategy or priorities) ([ ] Partnership) ([ ] Major contract) (+ Add your own)

Your LinkedIn profile                         <- only when the profile has none
[linkedin.com/in/your-name]

[ Reserve a seat ]
Your name will show on the event page.
The host also sees the LinkedIn link on your profile.   <- only when the field is hidden
```

- **Round 2.** "Single select should be visually different than multi select" (founder): one answer is a joined bar, several are
  separate buttons with a tick box. Budget replaces Quarterly review, and Strategy or priorities replaces
  Rollout. "Strategy or priorities" is a new stored key (`strategy`), offered by this form only; answers naming the two
  replaced meetings stay valid and readable.
- **Round 3.** The founder found it crowded, "Which ones?" too vague, and asked for partnering: the question is spelled out, its hint
  is on its own line, the gaps are wider, and Partnership (`partnership`, this form only) makes nine meetings.
- **Add your own:** one tap turns the button into a text field with the cursor in it. Enter or Add puts it in as a selected
  button. Text still in the field when the person submits counts; nothing typed is lost. Tapping an added one removes it.
- No limit of three. At least one meeting, listed or own, unless the answer is Never.
- Someone who answers Never still gets a seat.

**Data.** The new frequency answers are stored under new values (`hs_daily`, `hs_weekly`, `hs_monthly`, `hs_few_yearly`,
`hs_never`), so an old "weekly" (all meetings) can never be read as a new one (high-stakes). Own meetings go in a new column
`own_meetings`, at most 5, each at most 60 characters. The register function gains one parameter with a default, so a page
opened before the deploy still registers under the old rules. The four-parameter version is dropped in the same migration,
because two versions would make the old call ambiguous. The table's own checks change with it: both sets of frequency values
are allowed, and the number of meetings depends on the frequency (old values: one to three listed; never: none; other new
values: at least one, listed or own). A refused own meeting uses the existing `kinds` hint, so the form marks the meetings question.
The form stops offering "Add your own" after five. Signed-out answers kept from the old form are dropped and the person
answers the new one, because they answered another question.

## Predecessor Sections Superseded

| Section | P1819 said | Status | Replaced by |
|---|---|---|---|
| Solution 2(a) | "The form says the host sees the answers" | Superseded | No LinkedIn help text; one line when the field is hidden |
| Solution 2(b) | "How often do you host meetings?" | Superseded | New question and five answers |
| Solution 2(c) | "Choose up to three", 20 kinds | Superseded | 9 meetings, add your own, no limit of three |

## Invariants

- No sentence on the form claims an answer is more private than it is.
- The LinkedIn is asked only when the profile has none, and an existing one is never overwritten.
- Only the person and the event's host can read an answers row.
- Answers given before this change stay readable and are never shown as answers to the new question.

## What Stays the Same

LinkedIn rules, the sign-in line and Continue button when signed out, the labels of the 23 meetings stored before, the seat guard, cancelling deletes the answers, the signed-out draft, hikes and masterminds, the event page's
"See examples" list (all 23), /meeting-types.

## Surfaces in Scope

**In scope:** `MeetingRegistrationQuestions.tsx`, `meeting-question-model.ts`, `meeting-registration.ts`, `meeting-draft.ts`,
`use-meeting-answers-for-host.ts`, three migrations, the label in `EventPageExtrasFields.tsx`, the P1819 tests.

**Out of scope:** `EventDetail.tsx` and the confirmation page (P1855 is changing them), hike and mastermind forms.

## Acceptance Criteria

- [x] The form shows the approved questions, words and order; the single choice looks different from the multiple choice
      (round 2); the meetings question disappears on Never.
      **Evidence (2026-12-16):** read on TEST signed out; Never in `e2e/p1858-meeting-registration-form.spec.ts` and the unit tests.
- [x] At 375 x 667 the form as it opens, with all three questions, fits without scrolling, signed in and signed out; no sideways
      overflow at 320, also with a 60-character own meeting.
      **Evidence (2026-12-16):** measured by `e2e/p1858-meeting-registration-form.spec.ts` in both states; also on a real Galaxy phone, signed out
      (643 px visible, no scrolling, the button inside); two 60-character meetings at 320 px: no sideways overflow.
- [x] Adding an own meeting takes one tap and typing; text left in the field on submit is sent.
      **Evidence (2026-12-16):** `e2e/p1858-meeting-registration-form.spec.ts` and the unit tests.
- [x] Never registers with no meetings; any other answer needs at least one meeting.
      **Evidence (2026-12-16):** `e2e/p1858-meeting-registration-form.spec.ts`, in the form and on the server.
- [x] The host sees the frequency, the listed meetings and the own ones; an old answer reads as being about all meetings.
      **Evidence (2026-12-16):** `e2e/p1858-meeting-registration-form.spec.ts`; the old answer in the unit tests.
- [x] A call with the old four parameters and old values still registers; over-long, empty or more than 5 own meetings are refused.
      **Evidence (2026-12-16):** `e2e/p1858-meeting-registration-form.spec.ts` and a rolled-back run of the migration on TEST.
- [x] Another attendee still cannot read an answers row.
      **Evidence (2026-12-16):** rolled-back run on TEST: the host reads 4 rows, another attendee 0.
- [x] Hike and plain-event registration are unchanged; the P1819 tests pass; those changed cover the
      limit of three, the old frequencies, the removed help texts and the host line.
      **Evidence (2026-12-16):** P1365, P1730 and P1819 browser tests and 71 unit tests pass. One P1336 preparation test
      fails (expects 6 steps, the page has 7): no preparation code changed here, and P1855 already lists that test for updating.

## Cost Budget

Required because the new browser test creates users ([metered-services.md](../docs/technical/metered-services.md), rule 6).
Measured on 2026-12-16 from the browser's responses in one complete run; the app itself sends no new requests.

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | 0 new: one register call, as before | 0: no timer, poll or retry | 229 from the browser + 14 direct (3 sign-ins or reads, 8 register calls, 3 deletes or checks) + about 30 to make and delete 3 users and 1 event = about 273 |
| Egress (bytes) | at most 5 x 60 characters x 4 bytes of own meetings = 1,200 | 0 | 6.5 MB of response bodies, uncompressed |
| Log lines | 0 | 0 | 7 refusals x 1 = 7 |
| Service unit | 1 confirmation email, as before | none | at most 2 registrations in the browser x 1 confirmation = 2 Mailgun requests; CI retries a failing group twice, so 3 attempts x 2 = 6 at worst |

1. **Fits today?** Yes. The test runs against the self-hosted TEST server (registry row Compute Engine: billed per VM hour, not
   per request; standard-tier egress has 200 GiB a month free). Runs per month x 6.5 MB: 200 GiB allows about 31,000 runs. Mailgun's free plan
   allows 100 emails a day: runs per day x 6 at worst fits up to 16 runs a day.
2. **Fits at 10x?** Egress yes, by the same arithmetic. Emails: only up to 1 run a day today at worst (1 x 10 x 6 = 60; 2 x 10 x 6 = 120 is over).
3. **If not:** Mailgun Basic, from $15 a month (registry row Mailgun).

## Next Steps

Scope is clear and targeted: `/dev`.
