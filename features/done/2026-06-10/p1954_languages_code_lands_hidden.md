---
status: all-done
type: task
rank: 375
workstream: product
created_date: '2026-12-29'
tags: [localization, i18n, landing]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 02aa0f28057200ef02b7ff6863a973206c80bb0f33cc7afb9b4e699f43742bb0
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-29
---

# P1954: The code for the app in many languages lands on main, switched off

## Problem

[P1945](../../p1945_app_in_many_languages.md) wraps every text of the app so that it can be translated. That touches about
1,200 files, and every other branch that changes a screen conflicts with it a little more each day. It cannot be finished
yet: the translations wait for the founder's Russian verdict, and the Translate button waits for a Microsoft account and key.

> Founder, verbatim (2026-12-27, P1945): *"I'm not talking about live translation of the call. I was more like talking about the
> interface."*

Asked on 2026-12-28 how it should reach main, the founder picked the offered answer **"Bit by bit, hidden"**: finished
parts land on local main once the English tests pass, and the language switch stays hidden until all languages are ready.
Hundreds of browser tests already fail on main, so "pass" is read here as: every unit test passes, and no browser test fails
that passes on main.

Landing it under P1945 would close P1945 (`git-ops.sh ship pN` closes pN, decisions.md 2026-09-01), so this part has a
number of its own.

## Appetite

- **Blast radius:** high. Every screen's text now passes through the translation library.
- **Reversibility:** high for the code: one revert, which the push check lets through. The three migrations add a column with a
  check on `profiles`, two tables, functions, and four triggers on `stories` and `points` that remove saved translations. A
  revert of the code leaves them in place; the steps to undo them stand in the migrations.
- **Decision density:** none open. The founder approved the library and the way it lands on 2026-12-28.

## Solution

What is built on the P1945 branch goes to main with `LANGUAGES_LIVE = false`:

- the wrapped interface, the language choice, loading, dates, fonts, and the commit and push checks (P1945 Part A);
- the Translate button and its server function (Part B). The button does not show, and without a key the function sends nothing;
- AI answers in the reader's language (Part C). While no profile has a language, all answers stay as they are;
- the Android app's own texts read from a list that can be translated. In English they are the same.

**The privacy text does not land.** It describes the Translate button and Microsoft, which nobody has yet, and the founder has
not read it. Its wording is kept in P1945 and goes in when the languages are switched on.

## Invariants

- With the switch off, a person sees what they saw before: no language list, no Translate button, the same English text (but for
  the comma in counts from 1,000), the same dates (some follow the device's language today, and still do), and no new fonts for what is written in other scripts.
- With the switch off, no profile language is saved and no text goes to a translation service.
- No key of the translation service is set on production before the privacy wording is live there. The function does not know
  the switch: the missing key is what keeps it from sending anything.
- One exception, for testing: a browser in which someone sets `cp_languages_preview` by hand has the languages, on production
  too. It saves the language to that person's own profile, and their AI answers then follow it on all their devices.
- A push stays the founder's own decision. Landing on local main changes nothing in production.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| An English text changed while it was wrapped | MITIGATE | A reviewer compared the texts of every changed file with main by script and found one, now fixed, with a check for its kind. Unit tests, and every browser test that fails is run on main too |
| A browser test that fails on main as well can hide a new fault | ACCEPT | Hundreds fail on main today; the comparison is by test name, not by reason |
| Counts from 1,000 in a sentence get a comma ("Join 1,234 pledgers") | ACCEPT | The library writes numbers so; the bare numbers beside them stay as they are |
| A ring and an AI answer wait for one more small read | ACCEPT | At most 1 second when the database is slow, then English |
| The next push, whatever its reason, brings this to production | ACCEPT | It applies the three migrations, deploys the changed functions and builds an Android version. The founder is told at the handoff |
| Open branches conflict with the wrapping | ACCEPT | They conflict later too, and more. The wrapping tool can be run again on a branch |
| The translation library makes the first load bigger | ACCEPT | It stays within the size limit the commit check enforces |
| Main cannot build or test without the library | MITIGATE | Installed on main just before the landing, when no other session builds there (approved 2026-12-28) |
| Hidden code grows old before the release | ACCEPT | P1945 stays open and in progress |

**Non-Goals**

- Do NOT switch the languages on, and do NOT translate the texts here.
- Do NOT change an English text.
- Do NOT push or deploy.

## Done-When

- [x] Every unit test passes (`npm test`), those of the Android texts included
- [x] The browser suite (`npx playwright test`) has no failing test that passes on main as it was before the landing (`17d1b9769`)
- [x] The live permission test for translation passes on TEST, where the function is already deployed
  (`e2e/integration/p1945-translate-content.spec.ts`; without a key a permitted text is answered 502)
- [x] `npm run i18n:check` reports 0 findings
- [x] With the switch off, a page shows no language list, no Translate button and loads no new font
  (`e2e/p1945-translate-button.spec.ts`)
- [x] A commit that takes the languages back out passes the push check; one without `src/i18n`, `src/locales` or `scripts/i18n`
  does not (`src/tests/p1945-i18n-push-gate.test.ts`, `scripts/test-p1641-prepush-delete.sh`)
- [x] The privacy page is the one main has today, and P1945 holds the new wording
- [x] P1945 is still open and in progress on main, with what is left

## Related

- [P1945](../../p1945_app_in_many_languages.md): the whole feature, which stays open
- decisions.md 2026-09-01 [process], "`git-ops.sh ship pN` closes pN"
