---
status: qa
type: task
rank: 467
workstream: product
created_date: '2026-12-29'
tags: [localization, i18n, landing]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: medium
driver: heuristic
---

# P1974: The app's texts in 21 languages land on main, switched off

## Problem

[P1945](p1945_app_in_many_languages.md) now has every text of the app in 21 languages, on a branch. Each day it waits, other
sessions change English texts and screens, and the translations drift from them. The branch cannot close P1945: the Microsoft
key, the phone checks and the switch itself are still open.

> Founder, verbatim (2026-12-27, P1945): *"I'm not talking about live translation of the call. I was more like talking about the
> interface."*

On 2026-12-28 the founder picked **"Bit by bit, hidden"**: finished parts land on local main, and the language switch stays
hidden. [P1954](done/2026-06-10/p1954_languages_code_lands_hidden.md) landed the code this way. This is the second part, with
a number of its own because `git-ops.sh ship pN` closes pN.

## Appetite

- **Blast radius:** low while the switch is off. A person sees the English app; the translations are files nobody loads.
- **Reversibility:** high. One revert; no migration and no stored data.
- **Decision density:** none open.

## Solution

- The 21 language files, the house words, and the texts of notifications and support answers made from them. Notifications and
  support answers use them only for a member whose profile has a language, and no profile gets one while the switch is off.
- The translation tool with its second look and last reader, and the stricter check.
- Room for longer words in the buttons, navigation, call bar, card footer and feed row. In English they look the same.
- Browser tests that measure every language on the call and nine pages.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| An English screen moves | MITIGATE | Compared box by box with the version before, six pages at four widths |
| A wrong translation | ACCEPT | Nobody sees it yet; a sample judged by an outside model had 0.6% clearly wrong (P1945 A6) |
| Texts added on main while the branch was open have no translation | MITIGATE | The tool runs once more after the rebase |
| The Android app would show its own few texts in the phone's language, for example German call buttons in an English app | MITIGATE | It goes by the phone and does not know our switch, so no other language is written for it while the switch is off |

**Non-Goals**

- Do NOT switch the languages on, push or deploy.
- Do NOT change an English text.
- Do NOT close P1945.

## Done-When

- [x] `npm run i18n:check` reports 0 findings after the rebase, and no language misses a text (2012 files, 0 findings; 5,832 texts in
  each of 21 languages)
- [x] Every unit test passes (`npm test`): the whole suite, 1,765 files, green in the commit check
- [x] The overflow and language browser tests pass in all 21 languages (`e2e/p1945-overflow.spec.ts` at 320, 375 and 1280 px,
  `e2e/p1945-languages.spec.ts`, its call included). The call bar was measured again after the last changes in the pseudo-language and
  seven languages, and in all 21 before them
- [x] With the switch off, a page shows no language list, no Translate button and loads no new font (`e2e/p1945-translate-button.spec.ts`).
  TEST ran main's server functions, not this branch's; they differ in the lists of translated words only
- [x] With the switch off, the Android app has no words but the English (`src/tests/p1945-android-words.test.ts`)
- [x] P1945 is still open and in progress on main, with what is left

## Related

- [P1945](p1945_app_in_many_languages.md): the whole feature, which stays open
- [P1954](done/2026-06-10/p1954_languages_code_lands_hidden.md): the first part
