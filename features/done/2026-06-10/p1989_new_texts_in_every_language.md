---
status: all-done
type: task
rank: 492
workstream: product
created_date: '2027-01-02'
tags: [localization, i18n]
disclosure: public
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: low
driver: heuristic
completed_at: 2027-01-02
---

# P1989: The texts added since the translations landed, in every language

## Problem

Since the app's texts landed in 21 languages ([P1945](../../p1945_app_in_many_languages.md)), other work added 29 English texts, most of them for
"ask someone to call you back". Without a translation they show in English inside a translated screen.

> Founder, verbatim (2026-12-30), before testing the languages: *"yes do all rest and then i test or what exactly? btw. how can we close it if i never tested?"*

## Appetite

- **Blast radius:** low. The languages are still switched off.
- **Reversibility:** high, text files only.
- **Decision density:** none.

## Solution

Run the translation program of P1945 (A6) for the missing texts in all 21 languages, with its checks and its last reader.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| More English texts are added later | ACCEPT | The push check refuses missing texts once the languages are on |

**Non-Goals**

- Do NOT switch the languages on.
- Do NOT change an English text.

## Done-When

- [x] `node scripts/i18n/translate.mjs all --dry` reports 0 to translate in every language (2027-01-02: 21 of 21)
- [x] `npm run i18n:check` reports 0 findings, and the language unit tests pass (2027-01-02). Two review rounds: 49 wordings corrected
