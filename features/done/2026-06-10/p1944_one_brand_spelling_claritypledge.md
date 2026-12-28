---
status: all-done
type: task
rank: 465
workstream: brand
created_date: '2026-12-27'
tags: [copy, brand, legal, android]
disclosure: public
pipeline_ran: [create-spec, dev, ship]
drafted_by: opus
exec_model: sonnet
exec_effort: high
spec_review_hash: 644f05b1ae5acf1468f7825c1505df4d51daca3249ba68e05cff7edde79ce790
spec_review_vendors: [gemini, openrouter]
completed_at: 2026-12-28
---

# P1944: One spelling for the brand: ClarityPledge

## Problem

**Situation:** The product's name is written in two forms. In `src/` `.ts`/`.tsx` files outside `src/tests/`, the whole word "Clarity Pledge" appears 116 times and "ClarityPledge" 76 times (`grep -ow`, 2026-12-27). The logo already says "ClarityPledge" (`src/components/ui/clarity-logo.tsx:54`), and P588 (March 2026) corrected the brand to one word in one place, but no rule was written down, so new text kept arriving in both forms. Examples people see: "How ClarityPledge works", "ClarityPledge Support", "Open Clarity Pledge" (`src/auth/AppReturnPage.tsx:40`), and in the terms, "The Clarity Pledge is operated by…" next to "ClarityPledge Support".

**Complication:** The two-word form is also the name of the pledge itself, the thing a person signs ("signed the Clarity Pledge" 32 times). When the brand is written the same way, the product reads as the pledge.

**Question:** Apply one rule everywhere people read the name, and stop new text from drifting.

> Founder, verbatim (2026-12-27): "i think its ClarityPledge - to show its a brand otherwise its sounds like its an actual pledge ... isnt clarity peldge the acutall peldge and ClarityPledge the brand?"

## Appetite

Blast radius: medium. Copy on every surface and a few database functions. The terms and privacy texts are not changed here (decision 2). Reversibility: high. Decision density: low. The founder calls are made (below); the Phase 1 list is the last one.

## The rule (decided 2026-12-27)

- **ClarityPledge** (one word) wherever people read the product's name: "How ClarityPledge works", "ClarityPledge Support", "Open ClarityPledge".
- **the Clarity Pledge** (two words) only for the pledge itself, the thing a person signs or takes: "signed the Clarity Pledge", "Take the Clarity Pledge", "your Clarity Pledge".
- Never "Clarity" alone for the product in a sentence.
- Unchanged: family names (Clarity Night, Clarity Partner, Clarity Chat and so on); the name under the app icon, "Clarity" (Android `app_name`, the web app `short_name`, `apple-mobile-web-app-title`); "claritypledge" in web addresses, emails, handles and hashtags.

Deciding test for each occurrence: *could it be replaced by "the pledge I sign"?* Yes means two words. No means one word.

## Founder decisions (2026-12-27)

1. **Texts that point at the phone use ClarityPledge too.** Examples: "Turn on notifications for ClarityPledge.", "Open ClarityPledge to answer". The same goes for the neutral push text ("Open ClarityPledge to see what is new"). The icon keeps the name "Clarity". Founder's reason: the names start the same, so a person who types "clarity" in Settings finds the app. The notifications card's button also opens the setting directly. No exception to the rule.
2. **Legal texts change with the overdue quarterly terms review**, under its version, not in a release of their own. This follows the quarterly rule (P1307 D15, 2026-09-14) and the P1193 precedent. Until then the terms and privacy pages keep their current wording. Phase 1 still lists their lines as input for that review. The identity and property clauses ("operated by…", "name, logo… are our property") are the founder's call there, not a spelling swap.
3. **Store listing:** its title, descriptions and banner image are on the Phase 1 list, and the founder decides them when approving the list. The founder changes the listing in Play Console.
4. **No Android release is in Google review.** Version 4 (1.4) went live on Google Play on 2026-12-27 (task inbox, resolved the same day). The prompt that started this spec said a release was in review; it no longer is. Pushes follow the usual rule: only with the founder's yes.

## Solution

**Phase 1: inventory, then stop.** One list, grouped by surface, each line giving the file:line, the current text and the proposed text:

Family names that might be read either way (for example "Clarity call in progress") are marked on the list for the founder.

1. Website and app pages, page titles, search descriptions, structured data and author tags, `og:site_name`, share titles, and the PWA `name` in `vite.config.ts`
2. Notifications and the call screen (push titles and bodies, `public/push-sw.js`)
3. Android: `strings.xml` ("Can't reach Clarity Pledge", "Clarity call in progress", `title_activity_main`), `capacitor.config.json` `appName`, and the offline page
4. Emails sent by server functions: sender names ("Clarity Pledge Events"), headers, footers and sign-offs; and the sign-in emails, including any that live only in the Supabase dashboard
5. Database functions people read: "Removed by Clarity Pledge" written into content and returned as an error (P1763 migrations), and the admin label in chat search (`…p1751_chat_search_and_handle_dm.sql:280`)
6. Help pages, the Support agent (`docs/support-guide.md` already uses one word), `content/voice.md`, the `public/presi*` decks
7. **Separate section: outside the repo.** The blog's wordmark and the Supabase dashboard templates. The founder changes these, or tells the implementer how to reach them
8. **Separate section: legal texts.** Every line in `tos.md`/`privacy.md`, marking the identity and property clauses ("operated by…", "name, logo… are our property"). Per decision 2 they are not changed in this spec; the section goes to the quarterly terms review
9. **Separate section: the store listing.** Title, descriptions, feature graphic

The list is saved at `features/verification/p1944/inventory.md`. **No text changes until the founder approves the list in this conversation**, and the approval and any kept items are written into that file.

**Phase 2: apply the approved list.** Copy assertions in tests change with the copy (the tests pin wording, not behaviour). The database texts change by a new migration that redefines the functions. Rows already saved keep the old wording.

**The automatic check.** A step in `pre-commit-checks.sh` that reads only the added lines of staged files in: `src/`, excluding test files (`src/tests/`, any `*.test.*`/`*.spec.*`, `__tests__/`); `public/`; `index.html`; `vite.config.ts`; `supabase/functions/`; new files in `supabase/migrations/`; `android/app/android/app/src/main/res/`, `android/app/capacitor.config.json`, `android/app/www/`; `docs/support-guide.md`; `content/voice.md`; `src/app/content/tos.md` and `privacy.md`; and, added while building, `api/` (link previews) and the Android `java/` folder. It warns on:
- the whole word "Clarity Pledge" not preceded by one of: the, your, their, our, his, her, a, this (case-insensitive);
- "ClarityPledge" after any form of sign or take ("sign/signs/signed/signing/take/takes/took/taking/taken"), with or without "the".

It warns and does not block, prints file:line, and has its own test script with known-good and known-bad lines. It does not try to find "Clarity" alone. That can't be told apart from the family names without noise, and the Phase 1 list handles the existing cases.

**Decision log.** An entry in `docs/decisions.md` records the rule, the founder's reasons (decisions 1 and 2) and the check.

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| An occurrence is misread (pledge versus brand) and the meaning flips | MITIGATE | Every change is on the Phase 1 list, which the founder approves |
| The quarterly review's terms bump drops current members out of the mirror agent and Support: `MIRROR_CONSENT_VERSIONS` and `SUPPORT_TERMS_VERSIONS` end with the current version (`_shared/terms-version.ts:23,34`) | DEFER | Belongs to the quarterly review; the Phase 1 legal section is handed over with this note |
| The check passes a brand use after "the" ("The Clarity Pledge is operated by…") | ACCEPT | A pattern can't separate these; the Phase 1 review catches existing cases, and reviewers catch new ones |
| Lines broken mid-name ("The" / "Clarity Pledge" in wrapped markdown) slip past the check | ACCEPT | Warn-only aid, not a guarantee |
| Android text in `strings.xml` reaches phones only with the next app version | ACCEPT | No build is made for this alone. Found in review (2026-12-28): the five changed files under `android/app/` count as app code, so the first `/push` after this ships raises the version, builds it and puts it in internal testing by itself (`push.md` steps 2.05 and 7.5). The founder says before that push whether it goes or waits |
| Web copy reaches the installed Android app as soon as the website deploys (the app loads the website) | ACCEPT | Intended: it is the same copy; it goes out only with the founder's push |
| Comments in scanned files trigger warnings | ACCEPT | Warn-only; a comment that names the product is rare and the warning is harmless |
| Saved content rows keep "Removed by Clarity Pledge" | ACCEPT | Rewriting stored rows is outside scope |

**Non-Goals**
- Do NOT rename code identifiers, file names, routes, package names (`com.claritypledge.app`), env vars or class names (`ClarityPledgersPage`).
- Do NOT rewrite published blog posts, users' own words, past emails or stored database rows.
- Do NOT change `tos.md`/`privacy.md` (decision 2), or bump the terms version.
- Do NOT build or upload an Android version for this alone.
- Do NOT edit history: `docs/decisions.md` entries, done specs, accepted pledge or terms versions.
- Do NOT change family names or the icon name.
- No push or deploy without the founder's yes.

## Done-When

- [x] `features/verification/p1944/inventory.md` holds the Phase 1 list, with legal texts and the store listing in separate sections, the founder's approval and the kept items — approved 2026-12-27; Legal texts and store listing are their own sections, the kept items are in "Stays".
- [x] The legal section of the inventory, with the note on `MIRROR_CONSENT_VERSIONS`/`SUPPORT_TERMS_VERSIONS` from the Risks table, is linked from the quarterly terms review note in the task inbox ("Quarterly terms review: one re-acceptance popup for everything since v1.4") — INBOX-70 in `docs/process-learnings.md` links to the section and repeats the note.
- [x] Every approved line in the inventory's in-repo sections is changed, and the founder's kept items are untouched (each checked against the file). The legal, store and outside-repo sections are excluded; those are done by the quarterly review and the founder — 114 approved in-repo lines: 112 matched by script, 2 read by eye (the list shortens them); all 44 kept pledge lines unchanged; `tos.md` and `privacy.md` have no diff against main.
- [x] The check warns on a staged line "How Clarity Pledge works" and on "signed the ClarityPledge", and stays quiet on "signed the Clarity Pledge", "The Clarity Pledge", "your Clarity Pledge", "ClarityPledge Support" and "Clarity Night". Proven through the real pre-commit hook on staged files, with exit code and output pasted — real `git commit` in a throwaway clone with this branch's hook, exit 0: `content/voice.md:129: two-word`, `content/voice.md:130: one-word`, nothing for the five quiet lines. `scripts/test-p1944-brand-spelling.sh`: 46 passed, 0 failed, and it runs in the hook when the check changes.
- [x] The check stays quiet on a normal commit with no name in it — same clone, a line without the name: exit 0, `No misspelled brand name in new lines`.
- [x] The rule is in `docs/decisions.md` — 2026-12-27 [product], P1944.
- [x] Browser check: home page, the Support page and the home page's tab title show "ClarityPledge" (screenshot) — seen on the dev server at 1280, 768, 390 and 320 px: home (tab title "ClarityPledge: Verify understanding before you agree or disagree"), Support (signed in, stubbed messages), and every other screen whose visible text changed, `/app` and the "Who sees the audio recording?" window included. The letter invite banner and the two recording upload messages were seen as components on their own; the app's call cards with a stand-in for the phone. Read in the code only: the texts handed to the phone or another app when sharing or ringing, and the Android app's own strings. A separate reviewer opened 76 of 76 screenshots: every product name right.
- [x] The approved wording is shown, by reading the changed file or a local render (no real send or push), for one email template, the push notification texts and the Android offline page — rendered here without sending: the cancellation email (header, sign-off, footer), `Open ClarityPledge to answer`, `public/push-sw.js`'s fallback text, and the offline page ("ClarityPledge. The app loads the website; …").

## Related

- P588: brand corrected to "ClarityPledge" in one place (March 2026)
- P1307 D15: terms versions move only at the quarterly review (2026-09-14)
- P1193: renaming the product in an accepted document gets a new version
- P1763, P1751: database functions that carry the name
