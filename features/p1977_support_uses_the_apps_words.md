---
status: in-progress
type: task
rank: 491
workstream: product
created_date: '2026-12-30'
tags: [localization, i18n, support, landing]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: heuristic
---

# P1977: Support uses the app's own words, and the open language checks land

## Problem

[P1945](p1945_app_in_many_languages.md) landed switched off in two parts ([P1954](done/2026-06-10/p1954_languages_code_lands_hidden.md),
[P1974](done/2026-06-10/p1974_app_texts_in_21_languages_land_hidden.md)). Working through its open checks found two faults in Support's German
answers: it called the Pricing page "Preisseite", and a point "Punkt" where the app says "Aussage". The correction and the new tests are
on a branch, and P1945 cannot close yet.

> Founder, verbatim (2026-12-29): *"i will not manually check soem kind of lanauges rightß its a job of some agent?"*

On 2026-12-28 the founder picked **"Bit by bit, hidden"**: finished parts land on local main, and the language switch stays hidden.

It has a number of its own because `git-ops.sh ship pN` closes pN.

## Appetite

- **Blast radius:** low. The passage reaches Support only for a member whose profile has a language, and none gets one while the switch is off.
- **Reversibility:** high. One revert; no migration and no stored data.
- **Decision density:** none open.

## Solution

- Support is told to use the app's words for points, stories and letters when it answers in the app's language, and that plan names and
  the Pricing page stay English. In the Android store app it hears nothing about that page (P1897).
- Tests for what P1945 had open: signing in another language, a position on a translated point, a guest's translation, Thai browser
  notices, live Support and mirror answers (opt-in, they cost model credits).
- P1945's criteria carry the evidence.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| Support still picks a wrong word in one of the other 20 languages | ACCEPT | Only German answers were read; the names come from the same files in every language |
| The live tests cost model credits | MITIGATE | They run only with `P1945_AI=1` |

**Non-Goals**

- Do NOT switch the languages on, push or deploy.
- Do NOT close P1945.

## Done-When

- [x] Support's answers to 21 German questions on TEST use the names the German app shows, and "Pricing" and the plans stay English
  (2026-12-30, `e2e/integration/p1945-answers-live.spec.ts`, live model, all answers read)
- [x] In the store app Support answers a question about plans with the one approved line, and is not told of the Pricing page (same file;
  `src/tests/p1945-support-names.test.ts`)
- [x] The new tests pass on TEST (2026-12-30: 14 with this branch's Support on the server, 9 in the browser)
- [x] After the rebase `npm run i18n:check` reports 0 findings, no language misses a text, and the language unit tests pass (2026-12-30)
- [x] P1945 is still open and in progress on main, with what is left

## Related

- [P1945](p1945_app_in_many_languages.md): the whole feature, which stays open
- [P1974](done/2026-06-10/p1974_app_texts_in_21_languages_land_hidden.md): the second part
