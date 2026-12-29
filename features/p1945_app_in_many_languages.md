---
status: in-progress
type: story
rank: 466
workstream: product
created_date: '2026-12-27'
tags: [localization, i18n, calls, content]
disclosure: public
delivery_stage: dev
pipeline_ran: [create-spec, dev]
drafted_by: opus
exec_model: opus
exec_effort: high
driver: heuristic
spec_review_hash: 657fb05eed6b2ac75cd44d6cad40e76f883f7edfded6811b125ce55d9d514fd9
spec_review_vendors: [gemini, openrouter]
---

# P1945: The app in many languages: interface translated, stories and points translatable on tap

## Problem

**Situation:** Every word of the interface is English. There is no translation library in
`package.json` and no language setting anywhere (grep of `src/`, `scripts/` and
`supabase/migrations/` for i18n, lingui, `navigator.language` and a language column, 2026-12-27).
English text reaches people from these places:
- About 900 screen files outside `src/app/tree/`. A grep counts roughly 1,500 text nodes, 750
  `title`/`label`/`placeholder`/`aria-label`/`description` strings and 210 toasts.
- 26 `*_COPY` constant modules (outside `tree/` and tests).
- The content files in `src/app/content/`.
- 44 files that format dates and numbers with a fixed `'en-US'`/`'en-GB'`.
- The server: SQL that builds sentences (`circle_event_text`, p1800 migration lines 133-136),
  `RAISE EXCEPTION` messages and edge-function error messages shown in toasts, web push text
  (`call-push/web.ts`, `public/push-sw.js`), link previews (`api/og.ts`), `index.html` and the PWA
  manifest (`lang: 'en'`).
- The Android app: the web app inside Capacitor, plus native screens with their own English strings
  (18 in `android/app/android/app/src/main/res/values/strings.xml`, and literals such as
  `IncomingCallActivity.java:128`).

**Complication:** Guests join calls from a meeting link (`/m/:code`). The role cards, the
listener/speaker instructions and the call controls they see are English, whatever their phone
language. The founder wants every current and future screen in the reader's language, with the
meaning kept, not a word-for-word rendering.

**Question:** How do we put every interface text through one translation system, keep it
translated as the product changes, let anyone change the language where they are, and let readers
translate what people wrote, without a translation ever going stale or outliving deleted text?

> Founder, verbatim (2026-12-27): *"How difficult is it for us to support multi-language
> translation of all current functionality and all future functionality? ... because if we use
> stupid translation maybe we are, you know, not transmitting the meaning in the best way."*
>
> *"I'm not talking about live translation of the call. I was more like talking about the
> interface."*
>
> *"some people are invited in the call, you know, could change the language of the interface.
> For example, the card and so on, the listener, speaker instructions, those kind of things."*
>
> *"actually all languages, honestly all languages, or most languages, why would we not support
> immediately all of them?"*

## Appetite

Blast radius: high. Every screen's text passes through the new layer, and a missed or broken
wrap shows wrong or empty text anywhere. Reversibility: medium. The library and wraps can be
reverted, and the translation table and edge function are additive. Decision density: a few. Most
choices are made below; the open ones are in Open Questions.

## Decisions already made (founder, 2026-12-27)

- **D1 Scope is the interface, everywhere.** Every text people see that we wrote is product: call
  screens, waiting room, role cards, listener/speaker instructions, pledge, oath, agreement
  templates, FAQ, sign-in, invitations shown in the app, and the Android app's own screens. Not
  calls first.
- **D2 Not live translation of calls.** Speech, transcripts and the live call transcript stay in
  the language spoken.
- **D3 Where the switch is.** Default follows the phone or browser language. Changing it:
  at the top of the waiting room / join screen for guests; in the footer of the landing and other
  public pages that have one; inside a call under the existing **More** button
  (`CallControls.tsx:217`) as "Language", not visible all the time; a "Language" row in settings.
  Founder: *"If they are in the waiting room as a guest, then it's easy somewhere at the top ...
  landing pages at the bottom ... could be under more but under language settings or something like
  that."*
- **D4 Many languages at once, no label.** All languages in the list below go live together. No
  "automatic translation" label anywhere, with one exception: the D10 line under the sign button of
  signed texts. Founder: *"I wouldn't label anything automatic. Obviously it's automatic, who cares?"*
- **D5 Informal tone** (ты, du, tu) where the language has that choice. Founder: *"I personally
  prefer you, T."* For languages whose politeness is not a two-way choice (Thai, Burmese,
  Vietnamese, Japanese), the native read-through sets it.
- **D6 Text in the database is content, whoever wrote it.** Stories, points, letters, goals, filled
  agreements, chat messages and the founder's own published content are translated on tap, never
  pre-translated, because they can be edited. Founder: *"Probably we should treat them as
  user-generated ... Otherwise, the translation might differ from the changed text on stories and
  points."*
- **D7 Tap to translate.** Content shows in its original language with a "Translate" action; the
  result shows a "Show original" link back. Points: the translation is a reading aid; a position
  stays attached to the original point.
- **D8 Right-to-left languages later** (Arabic, Hebrew, Persian, Urdu need a mirrored layout).
- **D10 Signed texts (founder, 2026-12-28).** The Clarity Pledge and its oath, the Clarity Partner
  Agreement, the Clarity Group Terms and the meeting terms are shown translated. The English version
  is the one that counts. A short, barely visible line just below the sign button says it was
  translated from English, with a way to read the English. Founder: *"yes maybe we should say
  translated from english ... yes to english version counting .. and option to switch to english to
  see it ... the message itself has to be short and barely visible ... maybe just below cta?"*
  The line's English wording is the founder's, "Automatically translated from English. See original.",
  and it is shown in the reader's language like any other message. Points and stories are not signed;
  they are content (D6, D7). Which language a person read is not
  recorded: the English counts whatever they read.
- **D11 Terms of service and privacy policy stay English** (founder, 2026-12-28: *"terms of service
  and privacy policy maybe we dont translate why would we?"*).
- **D12 Push notifications follow the person's language** (founder, 2026-12-28).
- **D13 The Translate button uses a free translation service** (founder, 2026-12-28): Microsoft's free
  tier, decided without a benchmark because the service is easy to swap later (B4). The founder asked
  why translation should cost anything when free options exist; Gemini's free tier was ruled out
  because Google uses that text to improve its products and lets staff read it, and requires the paid
  tier for apps serving EU, UK and Swiss users (Gemini API Additional Terms, checked 2026-12-28).
  The app's own screens keep the measured AI translation (A6).
- **D9 Emails, the support guide and the preparation clips are not needed now.** Founder: *"The rest
  of the app like emails, support guide, the preparation flow, maybe not needed."* The preparation
  flow's screen text is interface and is covered by D1; its dubbed audio stays in P1409.

- **D14 Rollout (founder, 2026-12-28).** Finished folders land bit by bit while the language switch stays
  hidden (`LANGUAGES_LIVE = false`); it is turned on when every language is ready. Until then everyone sees
  English. Installing Lingui: approved the same day.

- **D15 Who translates, and who judges (founder, 2026-12-29).** Outside models judge the samples, the founder does not
  read them: *"too many - let gemini decide or some hother model"*. The screens are translated by Claude Sonnet on the
  subscription the founder already pays for, not by a model paid per use: *"it will cost a lot right"*, *"even cheap
  models suffice, no?"*. A run stops at a weekly share the founder set (the number is kept private). Measured below (A6).

## Solution

Three parts. Part A can ship alone; Part B needs Part A's language choice.

### Part A: the interface

**A1. One translation system.** Add a library that keeps the English text in the code.
Recommendation: **Lingui** (`<Trans>Start call</Trans>`, `t\`...\``, `msg\`...\``). An extraction
tool builds one catalog per language, and plurals follow each language's rules (Russian has three
forms). Why not keyed libraries (react-i18next, Paraglide): about 5,200
`getByText`/`getByRole(..., name)` matches in `e2e/` and the agents' own greps find elements by their
English text, and both keep working only if the English stays in the code. Check current versions of
the library and its alternatives at `/dev` and surface a newer option if there is one
(latest-vs-stable rule). **Installing is a separate founder yes at `/dev`.** A global provider wraps
the app and the unit-test setup (`src/tests/setup.tsx`).

**A2. Moving the text in.** A codemod wraps the plain cases (JSX text, the string props above)
without a model. Agents handle the rest, each with a named pattern:
- **`*_COPY` modules** become `msg` descriptors rendered with `i18n._()` at render time. A `t` call at
  module scope runs once at import and never follows a language change.
- Text built from variables, and hand-made plurals (`? 's' : ''`, "minutes ago"), become ICU
  messages.
- Helmet titles and other string-only props use `t`, not `<Trans>`.
- `src/app/content/` files are classified one by one: see the inventory.

**As built (2026-12-28), where it differs from the plan above:**
- `scripts/i18n/wrap.mjs` wraps without a model far more than expected: 8,058 of 8,350 texts. On a trial
  copy with the whole app wrapped, 24,731 of 24,795 unit tests passed unchanged. About 450 places need
  judgment (plurals, sentences built from pieces, words that are also values).
- `*_COPY` modules use `copyOf(() => ({ close: t`Close` }))` (`src/i18n/copy.ts`), not `msg` descriptors:
  it makes the words again after a language change, and every place that reads `X_COPY.close` stays as it is.
- Text is always `t` from `@lingui/core/macro`, and a component that shows it calls `useLanguage()` once.
  Lingui's `const { t } = useLingui()` is not used: that `t` changes with the language, so an effect that
  shows a message would run again on a change, which in a call means joining again.
- No provider: `<Trans>` reads one object directly (`src/i18n/trans.tsx`), so a component also works in a
  test that renders it alone and in the call's floating window.
- The check (A5) judges only files a production build can reach (`scripts/i18n/reach.mjs`), so the
  prototypes are out of scope by fact, not by folder name.
- Real size: 5,695 messages, about 205,000 letters. The opening download grows from 467.0 KB to 475.8 KB
  against its 480 KB limit (production build, all of the app wrapped).
- The code-shape gate (`scripts/lib/quality-ratchet/size.cjs`) does not count the translation imports,
  `useLanguage()`, and the `copyOf`/`follow` wrappers; what is inside them still counts.
- Translated words are never a value (compared, a key, searched for): that works in English only, and it was the
  cause of most defects of the first review. State keeps a code; the commit check refuses the rest
  (`scripts/i18n/compared.mjs`, shown failing on 9 forms and passing on 6).
- App files are also loaded without the app's build: by browser tests and by scripts run with `tsx`. For those,
  `tsconfig.json` points the macros at `scripts/i18n/plain-macros.ts` (English). The site's own server (`api/`) and
  the edge functions reach no macro. `src/tests/p1945-i18n-outside-build.test.ts` holds all three.
- Dates that followed the device's own habits (`toLocaleDateString()` without a language) keep doing so while the
  languages are hidden; once they are live they follow the app's language.

**Bake-off before the full run**, on 10 files from `src/app/components/calls/`: Haiku and Sonnet each
do the agent half on the same files, scored on three checks:
1. The English e2e and unit suites pass unchanged.
2. A **pseudo-language** (every letter accented and stretched about 35%) shows no unwrapped text on
   those screens.
3. The static check (A5) reports zero unwrapped text in those files.

The cheaper model that passes all three does the remaining folders.

**Result (2026-12-28): Sonnet.** Both passed the three checks (0 findings; Haiku 64 of 64 test files, 1,228
tests). Haiku left sentences glued from pieces ("Ada and 3 others" + "joined"), which the checks cannot see and
which cannot be translated; Sonnet wrote them as whole sentences. Most cases needed no model (`wrap.mjs`).

**Scope of `src/app/tree/`:** the DEV-gated prototype routes are excluded. The production route
`/meeting-types` (`publicTreeRoutes`, `tree-routes.tsx:172`) and any tree module imported from
outside `tree/` are included.

**A3. Dates, times and numbers.** One formatter on the active language replaces the fixed
`'en-US'`/`'en-GB'` arguments in those 44 files. A lint rule refuses a literal locale argument.
Times still show in the viewer's time zone as today (decisions.md 2026-12-11, P1833, `getEventTimeDisplay`).

**A4. Text the server writes.** Servers do not translate; they send what the client needs to say it:
- Edge-function and RPC errors shown to people return a stable code; the client renders the message
  from its catalog. Unknown codes fall back to a generic translated message.
- `circle_event_text` and similar SQL sentences return structured data (who, what, target); the
  client already mirrors it (`group-service.ts:88`) and renders the sentence.
- `index.html`: an inline script sets `lang` from the stored or detected language before the first
  paint, and the loading screen carries no words (its `aria-label` is set by the same script). The app
  sets the document title when a language is active. The PWA manifest stays English (installed name).
- Web push (D12): the server writes the title, body and action labels into the push payload in the
  member's effective language, from a small set of catalog messages exported for it. The service worker
  shows the payload's fields and keeps its English text only as the fallback for a payload without
  them.
- Link previews (`api/og.ts`) stay English: crawlers send no reader language.

**As built (2026-12-28):**
- **Errors.** Servers keep their English and no code is added: the client knows the sentences a server can say
  (`src/i18n/shown-error.ts`) and says them in the reader's language; an unknown one falls back to the
  screen's own message. This needs no change to any deployed function or old app.
- **Sentences stored by the server** (chat events, stand-in names, canvas headings) stay English in the
  database and are said by the client (`src/app/data/stored-words.ts`, `canvas-words.ts`), so messages
  already written are covered too. No SQL function changed.
- **A caller without a name** is sent to phones as an empty name and called "Someone" by the phone, in its language.
  Apps already installed do the same in English.
- **`index.html`** says its three words (loading, slow, reload) in the person's language: the build puts them
  into the page from the translations.
- **Push** words come from `supabase/functions/_shared/push-words.generated.ts` (`npm run i18n:push`).

**A5. Keeping it translated.**
- A check on commit refuses new unwrapped user-visible text in `src/`, and a literal locale argument
  (A3). Excluded by name: the DEV-gated tree routes, tests, and the files left untranslated on purpose
  (`tos.md`, `privacy.md`, `full-article.md`, the `-og` files, `pledge-version.ts`). Shown failing on a
  planted string and passing on the existing workflows (epistemic gates 7, 7c).
- The same check flags a new English sentence returned to people by an edge function (`message:` or
  `error:`) or raised by a new SQL exception, unless it carries a code from the shared error-code list
  the client renders (A4).
- `/push` refuses when any live language has missing or obsolete messages (extract, then a strict
  compile), with a stated escape for an English-only hotfix. This is what keeps future work
  translated, whoever adds the text.
- The translate script (A6) translates new and changed messages only. A message whose English
  changed is re-translated, never kept.

**As built (2026-12-28):** the commit check is `scripts/i18n/check.mjs` (words, locale arguments) and
`scripts/i18n/server-check.mjs` (new server sentences). The completeness gate is
`scripts/i18n/push-gate.mjs`, run by `scripts/pre-push-checks.sh`, so it holds for every way of pushing, not
only the `/push` skill. It checks nothing while `LANGUAGES_LIVE` is false. Escape for an urgent fix:
`I18N_ENGLISH_ONLY="<why>"`; the next push is refused again.

**A6. Translating the catalogs.** A script on the founder's machine sends new and changed messages to
Gemini through `~/.agents/bin/delegate-gemini`, in batches, each with:
- a **glossary** per language: fixed translations of the house terms (clarity, explain-back, point,
  story, calibration, pledge, listener, speaker) from `docs/definitions.md`, chosen once. **Plan and
  product names are marked do-not-translate** (Invariants);
- **context per message**: the screen it is on and what it does, as a translator comment;
- the **style rules**: plain words, short, D5's tone.

A second pass translates each result back to English with a different model and flags drift.
Placeholders and plural forms are checked mechanically. Messages longer than the pseudo-language
allows are flagged for layout.

**Model choice is measured:** 100 messages including the glossary terms, translated into Russian,
German and Thai by 2 or 3 models. The founder judges the Russian blind; back-translation scores the
other two. The winner translates everything.

Languages someone the founder trusts can read get a human read-through of the glossary and the call
screens before they go live. The others go live on the automatic checks (D4).

**As built (2026-12-28):** a language is one small file, `src/locales/<tag>.json`, with the id and the
translation of each message, one per line. The English is not repeated in it, and a missing translation is a
missing line. The library's own catalog files held every message, its English and every place it is used, in 22
copies: 609,000 lines before a single translation, enough to stop the privacy scan of a commit.

**Model choice (2026-12-29): Claude Sonnet, on the subscription.** 100 Russian texts, translated by four models, judged
blind by two outside models (good of 100 / serious mistakes; first number DeepSeek, second Gemini Carbon):

| Translator | Good | Serious mistakes |
|---|---|---|
| Gemini Carbon (paid per use) | 87 / 85 | 1 / 0 |
| **Claude Sonnet** (subscription) | 79 / 84 | 5 / 3 |
| Gemini Flash (paid per use) | 77 / 77 | 6 / 6 |
| Claude Haiku (subscription) | 66 / 63 | 6 / 11 |

Carbon judged its own work among the four, so its lead there counts less. German and Thai were not compared. Sonnet
translates; Haiku translates back without seeing the English and gives a verdict on every text (asked only for the
differences, it listed 1,704 of 5,820 Thai texts, hundreds of them to say "no difference"). The two outside models also
check the house words. Words that failed in use were changed: "canvas" and "story" in Burmese and Khmer, "story" in
Chinese, Japanese, German and French, "canvas" in Vietnamese and Brazilian Portuguese.

A flagged text is kept and listed. Some flags are real mistakes (Thai said "End call" for "Turn off calls"), so **every
language's flagged list is worked through before that language is switched on.**

**All 21 languages are filled (2026-12-29): 5,830 texts each, none missing.** After the first translation came two more
passes, both by Claude Opus and both in `translate.mjs`: a second look at every flagged or long text, then a last reader over
every text of a language, who wrote 241 to 627 texts per language better. A normal run now ends with that last reader. Then
an outside model (Gemini Flash), which had no part in the work, judged 120 random texts per language:

| | Clearly wrong | Clumsy |
|---|---|---|
| All 21 languages, 2,520 texts | 14 (0.6%) | 45 |
| Worst languages | German 3, Turkish 3, Malay 2 | Italian 7, Filipino 6 |

Some of those verdicts are themselves mistaken (it called the plural forms Spanish and French need for whole millions an error).
What showed a pattern was fixed in every language, not only where the sample hit it: "agent" could be read as a spy (now a
house word), "Clarity" before a name such as Canvas or Badge was sometimes translated (now the check refuses that), a factor such as
"1.5×" did not join its sentence, prices were written two ways, and Chinese and Japanese had Latin punctuation.
An outside review then found what the check itself let through: labels in Japanese, Chinese and Korean counted as half their
width, words left in English passed without notice, and the pledge sentence was worded differently on the form and on the
certificate. The check was made stricter, the last reader went over the 995 texts it marked, 372 were written better (most of them
Japanese and Korean labels), and the pledge has one wording per language in all five places (a test holds them equal).
**What this does not show:** the judge is one model and nobody who speaks these languages has read them.

**A7. Language choice, detection and storage.**
- First visit: the phone or browser language, normalised to a supported tag (`in`→`id`,
  `tl`→`fil`, `zh-*`→`zh-Hans`, `de-AT`→`de`), else English.
- The **effective** language (chosen or detected) is kept on the device for guests and signed-out
  visitors. For members it lives in a new nullable column `profiles.preferred_language`, which servers
  read (Part C, push). On sign-in: a language the person chose on this device before signing in is
  written to the profile; otherwise a language already on the profile is adopted by this device;
  only when the profile has none is the detected language written. Every later choice is written.
- The four places in D3 open the same list, each language written in its own script.
- Switching re-renders the interface in place. A switch inside a call must not reconnect the call.

**As built (2026-12-28):** the profile column is written through `sync_my_language` and read by servers through
`languages_of` (service role only); no client role can read or write the column itself.

**A8. Loading.** Only the active language's catalog is loaded. Long texts (pledge, agreements, terms
of groups and meetings) are separate per-route catalogs. The app's first frame waits for the catalog
for up to 3 seconds behind the wordless loading screen; past that it shows English and switches when
the catalog arrives, which happens only on a stalled network. The precache drops every JS chunk the
shell does not import (`workbox-config.ts:313`), so catalogs get a runtime cache rule: the active
language's catalog is kept for an offline start of the installed app.

**As built (2026-12-28):** the long texts are **not** split off. Measured, all signed texts together are 9,800 of
205,000 letters (under 5%, about 3 KB of a 90 KB language file), so a second file per route would save almost
nothing and add a second wait on the screens where people sign.

**A9. Fonts.** The self-hosted fonts are Latin subsets only (`public/fonts`). Add the Cyrillic,
latin-ext and Vietnamese subsets of Inter and Playfair Display (Caveat stays Latin, P1453) and a Noto
face per script (Thai, Myanmar, Khmer, Devanagari, Simplified Chinese, Japanese, Korean), all under
`/fonts` on our own origin (production CSP is `font-src 'self' data:`). Each face uses
`unicode-range`, so it downloads only when its letters appear. The precache today keeps every non-JS
file (`workbox-config.ts:313`), so its filter changes to leave the new non-Latin faces out; they are
cached at runtime on first use, and nobody downloads every script.

**As built (2026-12-28):** Chinese, Japanese and Korean use the phone's own font. One Noto face for them is
several megabytes, and every phone and computer sold for those languages has a good one.
The Inter and Playfair Display files the app already had hold every Latin, Vietnamese and Cyrillic letter these
languages use (checked letter by letter in a browser), so only Thai, Burmese, Khmer and Hindi have new files.

**A10. Android native screens.** The Android strings move into resources (Java literals included) and
are translated by the same script into `values-<lang>/strings.xml`. The in-app choice reaches the
native side through the existing `StoreShellPlugin` (per-app language), so the incoming-call screen
follows the app's language, not only the phone's.

**As built (2026-12-28):** the app keeps its language itself (`Words.java`) and does not use Android's per-app
language: that also changes the browser language the page reads, so a person who never chose one would be
followed wrongly. The page tells the app its language (`StoreShellPlugin.setLanguage`); an older app ignores it.
The files come from `npm run i18n:android`. Needs an app release. While `LANGUAGES_LIVE` is false that command writes none: Android
goes by the phone's language and does not know our switch, so a German phone would show German call buttons in an English app.

### Part B: stories, points, letters, chat and other content, translated on tap

**B1. Where it shows.** One shared piece of the screen renders any content body (feed, letters,
calls, stories, points, goals, agreements, chat). It offers "Translate":
- hidden when the text is written only in a script that belongs to the reader's language alone
  (Thai script for Thai, Hangul for Korean, kana for Japanese). Myanmar, Khmer, Devanagari, Latin and
  Cyrillic are shared by several languages;
- hidden when an earlier translation call found the text already in the reader's language (the call
  reports the source language; the verdict is kept where the translation would be kept, B3);
- shown otherwise. Text in a shared script shows it until that first check.

No language column is added to content tables.

**B2. The request.** The client sends `{kind, id, field?, token?, target}`, never text. Kinds:
story, point, letter story, agreement, chat message, goal. For each kind the edge function reads the
row **with the caller's own JWT through the existing select or RPC** (token RPCs for letter and
agreement readers), never the service role, and hashes the text it got back. Signed-out callers can
translate only publicly visible rows. Meeting guests are held accounts (P1809), and restrictive
policies keep them out of every table outside their meeting, so for them the request also carries the
meeting, and a new meeting-scoped read function, listed in `_held_gate`, checks that the guest is in
that meeting and that the row is shown there (as the P1748 meeting functions do).

Responses: "not allowed" and "no such row" are the same answer, so nothing leaks. Reaching a limit is a
different answer with its own message: "You've reached today's translations, try again tomorrow" for a
daily limit, "Translations are paused until next month" when the month's free allowance is used up. (Draft wording; the founder may change it at review.)

**B3. Where translations are kept.** Two caches, by visibility:
- **Publicly visible content** (public stories and points): a server table keyed by
  `(kind, id, field, source hash, target, translator version)`, served only by the edge function (no
  direct grants). A trigger removes a row's translations when the row is deleted, its text changes,
  it is soft-deleted, or it stops being public, so account deletion removes them too. A translation
  expires 30 days after it was made: expired rows are ignored on read and deleted by later writes, so
  storage holds at most what was written in the last 30 days, and a cache hit writes nothing.
- **Everything else** (letters, chat, private stories, goals, agreements): **no server copy.** The
  translation is cached on the reader's device, keyed by `(kind, id, source hash, language)`, expires
  after 30 days, is cleared on sign-out, and is dropped when the source text changes or is gone. This keeps `privacy.md`'s promise that edited and deleted text leaves our database
  (lines 297-300).

The translator version changes when the glossary or model changes, so old translations are
re-made. A translation open on screen reverts to the original when the source text changes.

**B4. The translation service and its limits (D13).** Microsoft's translation service on its free
tier: 2 million characters a month at no charge; past that it refuses until the next month instead of
billing. It reports the source language (B1). Microsoft states it does not keep submitted text; the
current data terms are read and recorded before Part B ships (Pre-deploy Checklist). Source text is at
most 10,000 characters (the story limit).

The free allowance is shared by everyone, so usage is counted in a small table
`(day, who, characters)`: who is the member, or a salted hash of the IP for signed-out callers (named
in `privacy.md`). One database function checks and adds in a single step. Limits: 20,000 characters a
person a day (about 12 typical stories) and a smaller shared pool for all signed-out callers; old
rows are pruned by the same writes after 35 days. `/day` sums the month against the allowance.

**Check before release, not a benchmark (D13):** 5 public stories translated into Thai, Burmese,
Russian and German; outside models score them (D15). If the result is clearly
poor, or a listed language is not supported, the founder decides what next. Google's translation
service is the nearest alternative, but its free 500,000 characters a month is a credit on a billed
account, so it charges past that: never switched to without the founder's yes. The service sits behind
the one edge function, so a later switch changes nothing else.

**As built (2026-12-28), where it differs from the plan above:**
- **Kinds:** story, point, chat message, agreement, and the copies of stories and points inside a letter. No table stores a
  goal, so there is nothing to translate there. A voice message offers its transcript.
- **No meeting-scoped read function.** `_held_tables()` already lets a meeting's guest read stories, points and messages under
  the same row security as everyone, so the function reads with the guest's own token and gets exactly what their screen shows.
- **A guest in no meeting counts as signed out** (by address, in the shared signed-out share): a guest account costs nothing to make, so a
  member's share each would let one person use up the month for everyone.
- **An answer to a letter** ("View Anna's story") is private to the two people of that delivery, so it has its own kind, `letter_reply`, read by
  the function that shows it (`get_letter_position_stories`). A private story under a point on somebody else's canvas has no Translate.
- **Signed-out readers** can also translate a letter or agreement whose invitation they hold: the token goes with the request, and the
  database function that shows the page decides.
- **The device keeps public translations too**, so opening one again asks nobody. At most 300 texts, 30 days.
  They belong to the login on the device: another login, a sign-out or 30 days removes them, and an answer that comes after a sign-out is not kept.
- **Visibility of a story or point never changes** (P586's trigger), so the removal triggers cover edits and deletions; the
  condition on visibility stays as a safety net.
- **Two migrations, not one:** creating a policy locks `auth.users` and adding a trigger locks `stories`; one transaction with both
  deadlocked with ordinary traffic on TEST.
- **Limits:** 20,000 characters a day per person, 10,000 per signed-out address, 20,000 for all signed-out readers together, and 1.9
  million a month for everyone, so ours stops before Microsoft's. A failed translation gives its characters back.
  Microsoft does not say whether an emoji is one character or two; ours counts two. **Known limits:** characters given back just after
  midnight UTC stay charged to the day before; deleting an account takes its characters out of the month's count (Microsoft's own stop
  still holds, nothing is billed); the clearing of rows older than 30 days could in theory collide with an edit at the same moment; on a page left open while its author edits the text, Translate gives the newer text
  in the reader's language although the original on the page is still the older one, until the page is opened again; the name a
  screen reader gives a point's card ("Point: ...") keeps the writer's words after Translate, only the text itself changes.
  **To check with the real key:** that the free tier answers this version, and what it answers when the month is used up.
- **What the app shows apart is not sent:** the hashtags of a story or point, and the closing line "Supporting quotes from ..." (the app finds
  both by their English letters, so a translated one would stay in the text). They are not counted either.
- **No Translate on a canvas card:** a canvas can show a private point to people who may not read the point itself, and the server
  function has no read of its own for that. Opening a public point from the canvas offers it. A card that is one button (search hits,
  pickers, compact previews) offers none; the full card does.
- **An English reader sees "Translate" under every text in Latin letters** until its first check says "already English" (B1's rule). **[FOUNDER DECISION: keep, or hide the button for English readers unless the text is in another script?]**

### Part C: AI answers in the reader's language

- Mirror replies, clarify and canvas drafts answer in the member's effective language (A7), read from
  the profile, because the mirror runs from a database trigger with no client request
  (p1576 migration). Text in the conversation in another language wins over the profile.
- **Support keeps its rule: it answers in the language the member writes in** (`support-agent.ts:34`)
  and only from the reviewed English guide (ruling 2026-12-22). New: a build step exports the
  catalog entries for the ordinary button and menu names the guide uses into
  `supabase/functions/_shared/`. The support prompt line "Use button and menu names exactly as the
  guide writes them" changes to: use those names as the member's interface shows them, from that map;
  names of plans, payments and the pricing page exactly as the guide writes them. **Plan, payment and
  pricing names and `STORE_APP_PLAN_LINE` stay English in every language** (Invariants).

**As built (2026-12-28):** one sentence after the rules names the member's language and lets the conversation win
(`_shared/answer-language.ts`; mirror, clarify, canvas). An English member's request is unchanged, and a failed or slow lookup (1
second) means English, never a lost answer. Support gets the names of the buttons its guide mentions
(`_shared/support-names.generated.ts`, written by `npm run i18n:push`, held to the catalogs by the push gate); only those in the
guide it is given, so the store app's shorter guide brings fewer. Names the store-app filter matches are never in the list. The
names come on top of the 15,000-token limit, at most 3,000 (a test holds them to it): counted in, they alone would have refused
every question from a member who does not use English. The reservation per answer still covers them, because the rules and guide are 6,363
tokens by Gemini's own count (2026-12-28), where the estimate says 13,009.

## Language list (default; the founder may edit)

Founder-named: Ukrainian, Russian, Thai, German, French, Spanish, Burmese, Vietnamese. Proposed
alongside them: Portuguese (Brazil), Italian, Polish, Dutch, Turkish, Indonesian, Malay, Filipino,
Chinese (Simplified), Japanese, Korean, Hindi, Khmer. Adding another left-to-right language later
needs a catalog run, a glossary, and a font if its script is new; no change to the translation code.

One tag per language, used everywhere; the Android folder and the translation service's code are
derived from it and checked by the build:

| Language | App tag | Android folder | Translation service |
|---|---|---|---|
| English | `en` | `values` | `en` |
| Ukrainian, Russian, Thai, German, French, Spanish, Vietnamese, Italian, Polish, Dutch, Turkish, Malay, Japanese, Korean, Hindi, Khmer | `uk` `ru` `th` `de` `fr` `es` `vi` `it` `pl` `nl` `tr` `ms` `ja` `ko` `hi` `km` | `values-<tag>` | same tag |
| Burmese | `my` | `values-my` | `my` |
| Portuguese (Brazil) | `pt-BR` | `values-pt-rBR` | `pt` |
| Indonesian | `id` | `values-in` (Android's old code) | `id` |
| Filipino | `fil` | `values-b+fil` | `fil` |
| Chinese (Simplified) | `zh-Hans` | `values-b+zh+Hans` | `zh-Hans` |

The service codes are re-checked against Microsoft's language list at `/dev`.

## Text inventory: what is translated, how, and how it stays translated

| Kind of text | Where it lives | How it is translated | How it stays translated |
|---|---|---|---|
| Screens, buttons, notices, toasts, role cards, call controls | `src/` components, `*_COPY` modules | Catalog (A6) | Commit check + `/push` completeness gate |
| `/meeting-types` | `src/app/tree/meeting-types` (production route) | Catalog | Same |
| Pledge, oath, Partner Agreement, Group Terms, meeting terms | `pledge-text.tsx`, `oath-emphasis.tsx`, `verified-understanding-oath.ts`, `agreement-versions.ts`, `coa-versions.ts`, `meeting-terms.tsx` in `src/app/content/` | Catalog, read-through first, with the D10 line under the sign button | Same |
| Terms-update notices | `terms-changes.ts`, `terms-prompt.ts` | Catalog (the notice is interface; the terms it points to stay English) | Same |
| FAQ, report, demo, webinar and use-case page text | `faqs.ts`, `report-copy.ts`, `how-it-works-demo.ts`, `exchange-casts.ts`, `webinar.ts`, `hospitals-exchange.ts`, `copy.ts` in `src/app/content/` | Catalog | Same |
| Terms of service and privacy policy | `src/app/content/tos.md`, `privacy.md` | Not translated (D11) | n/a |
| The long article | `src/app/content/full-article.md` | Not translated (an article, D9 spirit) | n/a |
| Link preview text | `*-og.ts`, `api/og.ts` | Not translated (crawlers send no language) | n/a |
| Dates, times, numbers | 44 files | One formatter on the active language (A3) | Lint rule |
| Server messages shown in the app | SQL, RPC errors, edge-function errors | Codes and structured data, rendered by the client (A4) | Commit check on new client renderings |
| Android native screens | `res/values/strings.xml`, Java literals | Same script, `values-<lang>` (A10) | `/push` completeness gate |
| Web push and service-worker text | `call-push/web.ts`, `public/push-sw.js` | Translated on the server from a small exported set of catalog messages, in the member's effective language (D12) | `/push` completeness gate covers the exported set |
| Tools menu | Menu labels in code; the stories, points and letters it opens are in the database | Labels by catalog; the stories, points and letters by tap (Part B) | As their rows above |
| Emails | Edge functions | Not now (D9) | n/a |
| Stories, points, letters, goals, agreements, chat, founder content | Database | Tap to translate (Part B) | Hash key, purge on edit and delete |
| AI answers | Edge functions | Part C | Prompt rule |
| Call speech, transcripts, live transcript | Calls | Not translated (D2) | n/a |
| Support guide | `docs/support-guide.md` | Stays English (D9) | Ruling 2026-12-22 |
| Preparation clips' audio | Media | Not here; P1409 | P1409 |
| DEV-gated prototypes | `src/app/tree/` | Not translated | Excluded from the check |
| Version metadata | `src/app/content/pledge-version.ts` | Not translated (not shown as text) | Excluded from the check |

## Invariants

- **English stays the source and the fallback.** A missing translation shows English, never a key or
  an empty element.
- **Plan and product names, the payment and pricing button and page names the store-app filter
  matches (such as "Pricing page", "Plans page", "Pay by card"), and `STORE_APP_PLAN_LINE` stay English
  in every language**, in the interface and in support answers. The store app's filter
  (`support-store-app.ts:26`, P1897) and Google Play's rule (P1738 D7, D20) depend on them, and the line
  is founder-worded and compared exactly.
- **The translate path never accepts text from the client.** It reads the source with the caller's
  own rights, and a translation is never served to someone who cannot read its source.
- **No server copy outlives its source.** A server-cached translation is removed when its source row
  is edited or deleted; non-public content has no server copy.
- **A position is taken on the original point**, never on a translation (D7).
- **A signed version is the English version.** Showing a translated pledge, oath, agreement or terms
  never creates or stamps a new version. `pledge_version` moves only on the explicit pledge action
  (decisions.md 2026-06-11, P930), and a terms version is saved only with the person's own answer
  (private ruling 2026-12-03; P1398 2026-10-04). Changing the display language must not re-trigger
  consent.
- **Fonts are served from our own origin** (`font-src 'self'`); public media keeps using
  `publicMediaUrl()` (decisions.md 2026-10-01).

## Risks / Non-Goals

| Risk | Label | Note |
|---|---|---|
| The codemod changes rendered English (whitespace, entities, splits around a variable) | MITIGATE | English e2e and unit suites per folder before it lands |
| Text left unwrapped and silently English in other languages | MITIGATE | Static check over all of `src/` (count 0) + pseudo-language spot screenshots |
| Translated text overflows tight controls (call bar at 320 px) | MITIGATE | Pseudo-language stretch; length flag in A6; automated overflow check |
| A house term translated inconsistently, changing meaning | MITIGATE | Glossary per language; read-through where a trusted reader exists |
| Unreviewed languages carry a wrong term with no label (D4) | ACCEPT | Founder's call; back-translation catches gross drift |
| One person or a bot uses up the shared free allowance | MITIGATE | Per-person and signed-out limits; `/day` reports monthly use (B4) |
| The free service translates a language poorly | MITIGATE | Check before release; any switch goes to the founder first, since the nearest alternative bills past its free credit (B4) |
| Private text sent to Microsoft for translation is not in the privacy policy | MITIGATE | `privacy.md` gets a Translations section naming Microsoft before Part B ships |
| Thai/Burmese line breaking looks wrong | MITIGATE | Phone check in those languages on the call and feed screens |
| Support quotes English button names to a non-English member | MITIGATE | Part C export of UI names |
| Support answers in a language its store-app word lists do not cover | ACCEPT | Already true today (members write in any language); the model's `about_plans` flag covers it; not made worse here |
| Saved public translations fill the free database | MITIGATE | Public content only, purge on edit and delete, 30-day unread drop (Cost Budget) |
| A switch mid-call reconnects the call | MITIGATE | AC below; the provider sits above the call tree |
| e2e runs on a non-English machine flip every English selector | MITIGATE | `locale: 'en-US'` pinned in every Playwright config |

**Non-Goals**
- Do NOT translate speech, transcripts or the live call transcript (D2).
- Do NOT build right-to-left layout (D8).
- Do NOT pre-translate database content, the founder's included (D6).
- Do NOT translate emails, the support guide, the long article, terms of service, the privacy
  policy, link previews or DEV-gated prototypes (D9, D11, A4).
- Do NOT dub or translate preparation clips (P1409).
- Do NOT add hreflang, localized URLs or prerendering for search engines.
- Do NOT change English wording while wrapping it; copy edits are a separate change.

## Acceptance Criteria

- [ ] With Playwright `locale: 'ru-RU'`, opening a meeting link shows the join screen, call controls, role cards and listener/speaker instructions in Russian on the first rendered frame, with `<html lang="ru">`; on a named Android phone with the system language Russian, the same. The browser half passes for the join screen (2026-12-29, `e2e/p1945-languages.spec.ts`); role cards and instructions, and the phone, are open
- [x] On the join screen a guest changes language at the top and the screen changes at once (2026-12-29, `e2e/p1945-languages.spec.ts`: Russian to German without a reload)
- [x] Inside a call, More → Language changes that person's interface only; the other people keep theirs, and the call does not reconnect (no new connection in the call log) (2026-12-29, same file, two people in a real call on TEST: no new call connection, the other person stays in English)
- [x] The landing footer and the settings row change the language; a member's choice is there on another device after sign-in (2026-12-29, same file)
- [x] A member with a Russian browser who never opened the language list gets a Russian mirror reply (2026-12-30, `e2e/integration/p1945-answers-live.spec.ts`: a message of two emoji, so only the profile could decide, got a Russian answer from the live model; a language only detected is saved to the profile, `e2e/p1945-languages.spec.ts`)
- [ ] On the Android app, with the app set to German on an English phone, an incoming call shows Accept and Decline in German
- [x] A Russian page renders in Inter's Cyrillic face, not a fallback (computed font check) (2026-12-29, same file)
- [ ] A Russian story read by a Russian reader shows no Translate action after its first check; an English story read by a Russian reader shows Translate, and tapping it shows the translation and a Show original link
- [ ] After the author edits a translated public story, the server holds no translation of the old text, and Translate shows the new text's translation; an open translation reverts to the original when the text changes. The server half and the return to the original pass (2026-12-30, `e2e/integration/p1945-translate-content.spec.ts`, `src/tests/p1945-translatable.test.tsx`); a new translation needs the service key
- [x] After a chat message or private letter is translated, no copy of it exists on the server (2026-12-30, `e2e/integration/p1945-translate-content.spec.ts`: the server refuses to keep what is not public, and its table takes public stories and points only; `src/tests/p1945-translate-content.test.ts`: nothing is kept, nor looked for, when the text is not public)
- [x] For each content kind, a caller who cannot read the row (wrong token, private row, signed out, guest outside the meeting) gets the same response as for a missing row, with no call to the translation service (2026-12-30, `e2e/integration/p1945-translate-content.spec.ts`: story, point, message, letter, letter point, reply and agreement, each asked by a stranger and signed out, the three with a link also with a wrong token, and a guest for messages and points; no call and nothing counted, `src/tests/p1945-translate-content.test.ts`)
- [x] Taking a position on a point while reading its translation records it on the original point (2026-12-30, `e2e/p1945-translate-button.spec.ts`, with the translation stubbed)
- [x] Viewing the pledge or an agreement in another language and then signing records the same version an English signer gets, and switching language never shows the consent prompt again (2026-12-30, `e2e/p1945-languages.spec.ts`: a German and an English signer end with the same pledge and terms versions, and three changes of language with reloads bring no prompt back. For an agreement only the version is the same for everyone, a constant in the code, not run in a browser. Its words are its author's: "Use suggested terms" fills them in in the author's language, and the partner signs those words)
- [x] On a translated pledge, oath, Partner Agreement, Group Terms or meeting terms screen, one short line in small muted text sits just below the sign button saying it was translated from English, and tapping it shows the English text; nowhere else shows such a line (2026-12-30, `e2e/p1945-languages.spec.ts` measures the pledge: just below the button, English in place with nothing typed lost, not on /about or /feed. The other signing screens have it by `src/tests/p1945-i18n-translated-note.test.tsx`, which also fails when any further screen gets it; their position was read in the code, not measured)
- [ ] A Thai member's incoming-call push notification reads in Thai. The browser half passes (2026-12-30, `supabase/functions/call-push/handler-web.test.ts` with the real Thai texts: ring and missed call hold no English word but names); the Android app writes its own words and gets no Thai until the switch is on, so its half is open
- [x] Over 20 support questions from a German member that need a button name, every quoted ordinary name exists in the German catalog, and no plan, payment or pricing name, nor the store-app line, is translated (2026-12-30, `e2e/integration/p1945-answers-live.spec.ts`: 21 of 21 on TEST with the live model, and the store-app line stays English. The first run found two faults, "Preisseite" for the Pricing page and "Punkte" where the app says "Aussagen"; Support is now told both. Support writes names without quotation marks, so the check looks for the expected name, English leftovers and those faults, and the answers were also read whole. "Manage subscription" is a button the app shows in German, so Support says "Abo verwalten")
- [x] A meeting guest can translate a point shown in their meeting, and gets the "no such row" answer for a point from another meeting (2026-12-30, `e2e/integration/p1945-translate-content.spec.ts`: a private point shown in their meeting, and one shown in another)
- [x] Past the daily limit a member sees "You've reached today's translations"; with the month's allowance used up, readers see "Translations are paused until next month" (2026-12-30, `e2e/p1945-translate-button.spec.ts` for the day, `src/tests/p1945-translatable.test.tsx` for both lines)
- [x] The installed app's precache list contains no non-Latin font file, and a Russian page still renders Cyrillic offline after one online visit (2026-12-30, `e2e/offline/p1945-fonts.spec.ts` against a production build)
- [x] A member who chose Russian on one device and signs in on an English browser sees Russian there, and the profile still says Russian (2026-12-30, `e2e/p1945-languages.spec.ts`)
- [ ] English text and layout are unchanged apart from the four language controls (D3): the English e2e suite passes unchanged. Compared box by box in the browser with the version before the translations (2026-12-29, sign-in, pledge form, feed, about and pricing, signed out, at 320, 375, 768 and 1280 px): the same; the full English suite is open
- [ ] An automated overflow check (`scrollWidth > clientWidth` on controls) passes for the call screen and feed at 320 px, 375 px and desktop in the pseudo-language and the three longest live languages; Thai and Burmese are also checked on a real phone. The automated half passes in all 21 languages (2026-12-29, `e2e/p1945-overflow.spec.ts`, call included; it also finds controls that touch, lines cut above or below, words that end in … and hints longer than their field, and one planted fault of each kind proves it); the phone is open

## Done-When

- [x] Bake-off result (Haiku vs Sonnet on 10 call files, three checks) recorded in this spec, with the model chosen
- [x] Translation model comparison recorded (A6, 2026-12-29: Russian, two outside models judging blind; D15 replaced the founder's verdict)
- [x] Every live language's flagged texts are worked through, and its long texts pass the overflow check (2026-12-29, all 21, A6)
- [x] The static check reports 0 unwrapped texts in `src/` outside its named exclusions (A5) (2026-12-29: `i18n check: 1942 files, 0 findings`, exit 0)
- [x] The commit check is shown failing on a planted unwrapped string and on a literal `'en-US'`, and passing on a normal commit (exit codes pasted) (2026-12-29, planted in `app-version-line.tsx`: the string exit 1, `'en-US'` exit 1, the file as it is exit 0)
- [x] The `/push` completeness gate is shown failing on a new untranslated message (exit code pasted) (2026-12-29: with the switch on and nothing translated exit 1; one new message in a complete commit exit 1, `p1945-i18n-push-gate.test.ts`)
- [x] Every Playwright config pins `locale: 'en-US'` (`p1945-i18n-playwright-locale.test.ts` finds the configs by itself)
- [x] Glossary filed for every live language, with plan and product names marked do-not-translate (`scripts/i18n/glossary/`, 21 files; the names are in `terms.json`, and the check refuses a translation that changes one)
- [ ] `privacy.md` describes content translation (which content, Microsoft's translation service, no server copy of private content, public translations removed on edit and delete): written and held back, see "Privacy wording" below
- [ ] The check before release (B4) recorded: outside models' scores for Russian, Thai, Burmese and German (D15), and the service kept or switched
- [ ] [FOUNDER DECISION] answers recorded below

## Cost Budget

Prices: the registry's `gemini-3.6-flash` row from 2027-01-01, $1.50 per 1M input and $7.50 per
1M output. The measured model may differ; re-price at `/dev`.

**Catalog translation (one-time, then per release; delegate lane, $0 if that lane is not billed).**
Catalog E ≈ 3,500 messages × 13 tokens = 45,500 tokens, plus the `src/app/content/` files in scope
(all except the article, the two `-og` files and, per D11, terms and privacy: 34,999 − 9,507 − 172
− 4,092 − 11,362 = 9,866 words by `wc -w`, × 1.33 ≈ 13,100 tokens), so E ≈ 58,600. Batches of about 8,000 output tokens each carry the
5,000-token glossary and rules.
- Translate pass: input E + E comments + 5,000 × batches; output E × 1.5. Back pass: input E × 1.5,
  output E.
- The glossary goes only with the translate pass; the back pass gets none, so the drift check is not
  steered by it.
- At E = 58,600: translate output 87,900 → 11 batches → glossary 11 × 5,000 = 55,000. Input 58,600 +
  58,600 + 55,000 + 87,900 = 260,100; output 87,900 + 58,600 = 146,500.
- Per language: 260,100 × $1.50/1M = $0.39; 146,500 × $7.50/1M = $1.10; ≈ $1.49.
- 21 languages ≈ $31.

**Re-priced 2026-12-29:** the $31 was too low: the app has 5,820 texts, not 3,500, and a flagged text is translated and read back
again. The best paid model was estimated at $100 or more for all languages. The run uses the subscription instead (D15): $0 in cash.
Paid calls left: the two judges' checks of samples and house words, a few cents each.

**Per release** with C changed messages: per message 13 + 13 in and 19.5 out, then 19.5 in and 13 out
= 45.5 in, 32.5 out; plus one glossary per language. At C = 50, L = 21: input 50 × 45.5 × 21 = 47,775
+ 21 × 5,000 = 105,000 → 152,775 × $1.50/1M = $0.23; output 50 × 32.5 × 21 = 34,125 × $7.50/1M = $0.26;
≈ $0.49.

**Language lookups for notifications** (one indexed read of `profiles` each, no paid service): one per call that rings
in browsers, one when that ringing ends, one per batch of claimed message notifications. With R such calls and C
batches a day: 2R + C reads. A lookup gets 1 second; after that the notification goes out in English.

**AI answers (Part C):** one more indexed read of `profiles` per mirror, clarify, canvas or Support answer. The language
sentence is at most 200 tokens (added after the canvas's size check, so a run at that limit can go 200 tokens, $0.0003, over its reservation; the cost recorded is the real one); Support's button names at most 3,000 tokens by our own estimate (× $1.50/1M = $0.0045 an answer), for members who do not
use English only.

**Model comparison** (at most 3 models × 3 languages = 9 runs): per run, input 1,300 + 1,300 + 5,000 +
1,950 = 9,550 and output 1,950 + 1,300 = 3,250; × 9 = 85,950 in ($0.13) and 29,250 out ($0.22); ≈ $0.35.

**Tap to translate (in app).**

| Measure | Per user | Per hour | Per test run |
|---|---|---|---|
| Requests | T taps/month × (1 edge invocation + 1 look at who asks + 1 source read + 1 cache read for public content + on a miss 1 usage check-and-add + 1 insert) = ≤ 6T Supabase operations, one more for a guest account (is it in a meeting) and one more when the service fails (characters given back); on a miss 1 translation call | On demand only; no timers or polling | Button spec: every answer stubbed in the browser, 0 calls. Database test (`e2e/integration/p1945-translate-content.spec.ts`), run by hand or with the integration project, never on a timer: about 35 requests to the function × 6 = about 210 operations, 3 members and 1 guest account created and deleted. One live smoke tap = 1 call |
| Egress (bytes) | Typical response 800 tokens ≈ 3,200 chars × up to 3 bytes ≈ 10 KB: T × 10 KB. Worst (10,000-char story, × 1.5, × 3 bytes) ≈ 45 KB | n/a | k × 10 KB |
| Log lines | T × 1 invocation line; failures add 1 each | n/a | k |
| Translation characters × price | Typical miss 1,600 characters, worst 10,000; at T = 50 all misses: 50 × 1,600 = 80,000 characters a month. Free tier: 2,000,000 a month at $0, then refusals (no bill) | n/a | 0 while TEST has no key. With one: at most 35 short sentences, under 3,000 characters a run (0.15% of the month); live smoke ≈ 1,600 |
| Database storage | Public content only: P public texts × L languages × ~10 KB, bounded by the 30-day expiry | n/a | 0 (rows removed with the test content) |

1. **Fits the plan limit today?** Edge invocations: active readers × T against the Free plan's
   500,000 a month, e.g. 1,000 × 50 = 50,000 = 10%. Egress: 1,000 × 50 × 10 KB = 500 MB = 10% of
   5 GB. decisions.md records the organisation over the free plan on egress in 2026-10, so the
   reviewer reads current egress and invocation usage from the dashboard before signing off.
   Storage: e.g. 2,000 public texts × 5 languages actually requested × 10 KB = 100 MB = 20% of the
   500 MB database; the reviewer checks current database size. Translation characters: the free
   month holds 2,000,000 / 1,600 = 1,250 typical translations, i.e. 2,000,000 / 80,000 = 25 readers
   translating 50 texts each. At 1,000 such readers (80,000,000 characters) it would cover 1/40 of the
   demand. Repeat reads of public content are free, so real use is lower. Money: $0 (the free tier
   refuses rather than bills). Verdict: Supabase fits if current usage leaves the headroom above; the
   free translation allowance fits today's scale only, and past it readers see "paused until next
   month" until the founder decides on the paid tier.
2. **Fits at 10x?** No: 10,000 readers × 50 × 10 KB = 5 GB, the whole free egress, and 500,000
   invocations, the whole free allowance. The free translation allowance runs out first, well before
   that, and the button then says "try again tomorrow" until the next month.
3. **Upgrade:** Supabase Pro from $25/month (registry), needed before about 5,000 active readers at
   T = 50 alongside today's traffic. Translation past the free allowance: Microsoft's paid tier
   (the price is still unread; the registry row says so), a founder decision when it is reached.


## Landed and left

**On main, switched off:** Parts A, B and C as code, with `LANGUAGES_LIVE = false` ([P1954](done/2026-06-10/p1954_languages_code_lands_hidden.md)), and the texts in 21
languages (P1974).

**Left, in this order:**

1. Done 2026-12-29: the model is chosen (D15, A6).
2. Done 2026-12-29: all texts into 21 languages (A6). `translate.mjs` has its own `claude:` lane, so later texts go the same way.
3. The Microsoft account and its key on TEST only, then the 5-story check (B4).
4. The privacy wording below, read by the founder, put into `privacy.md`, with `LEGAL_LAST_UPDATED`, and live on production. Only
   then the key on production: the function does not know the switch, and with a key it sends what it is asked to.
5. The phone checks, and an Android release with the translated native screens.
6. `LANGUAGES_LIVE = true` (in `language-store.ts` and `index.html`; a test holds the two equal). Then `npm run i18n:android`, which the push
   check asks for.

### Privacy wording, held back until the switch

The privacy page must not describe a button nobody has. The founder has not read this yet. `git apply` takes it.

```diff
diff --git a/src/app/content/privacy.md b/src/app/content/privacy.md
index 298371ef0..8fc83684e 100644
--- a/src/app/content/privacy.md
+++ b/src/app/content/privacy.md
@@ -39,2 +39,5 @@ When you create an account (by magic link or by signing in with Google):
   (see Events and groups).
+- **The language you use Clarity in**: the one you pick or, until you pick one, your browser's language. When you are
+  signed in it is saved with your account, for the app's own text, the notifications we send you, and the answers of AI
+  features. When you are not signed in, it stays on your device.
 - **Terms acceptance record** — the version you accepted, when, your browser's user-agent
@@ -304,2 +307,13 @@ Reporting, below).
 
+**Translations.** When you press Translate under a story, a point, a letter, an agreement or a chat message, our server
+reads that text with your own access and sends it to **Microsoft's translation service**. We do not add your name or the
+author's, but a name inside the text is sent with it. So a message you wrote can be sent there by someone who can read it. Microsoft states that it does not keep
+the text. Nothing is sent before someone presses Translate. The translation of a public story or point is kept on our
+server, so that it need not be sent again. It is removed when the story or point is edited or deleted; after 30 days it is no
+longer used, and it is deleted when the next translation of a public text is saved. The browser of the person who pressed the
+button keeps the latest translations they asked for, for up to 30 days, until they sign out or the text changes. Translations of anything that is
+not public are kept only there. To keep the service within its limits we record how many characters were translated per
+person and day; for someone who is not signed in, or a guest who is not in a meeting, we use a salted one-way hash of the IP
+address. Counts older than 35 days are deleted when the next text is sent to Microsoft, and yours are deleted with your account.
+
 **Speaking instead of typing.** Signed-in people can use the microphone in any chat composer.
@@ -573,2 +587,3 @@ requested. These records are deleted automatically within about 75 minutes.
 | What you write to ClarityPledge Support, the AI's answers, and "Ask the team" emails | Contract — Art. 6(1)(b): answering you |
+| Texts sent for translation, including texts other people wrote, and the count of characters per person | Legitimate interest — Art. 6(1)(f): letting you read what you can already see in your own language, within the service's limits. You can object (see Your Rights) |
 | The team reading support chats to improve the product, and the record of who opened them | Legitimate interest — Art. 6(1)(f): finding out what is unclear, in a chat whose first line says the team can read it. You can object (see Your Rights) |
@@ -624,2 +639,3 @@ by the person's name, never the bare name on its own.
 | Google Gemini API | AI story guide (`/create`) replies; generated banners; live and saved transcription in transcribe rooms; mirror agent answers and portraits; canvas drafts; ClarityPledge Support answers | AI story-guide text; event/story titles and descriptions; recorded voice segments; chat messages and copies, with authors' names, sent to a mirror agent; files, web page text and messages given to draft a canvas; files, pasted conversations and messages given to draft a point or story; your question, recent support messages and name | Google's global infrastructure |
+| Microsoft (Azure Translator) | Translations you ask for with the Translate button | The text of the story, point, letter, agreement or message, with any name inside it; not who wrote it or who asked | Microsoft's global infrastructure, not stored |
 | Mailgun | Letters, agreement, event, newsletter, sign-in and message alert emails; messages you send with "Ask the team" | Email address, sender name, links; the text you send to the team; for message alerts, who wrote and the first ~140 characters of each message | European Union |
@@ -680,2 +696,5 @@ We do not use advertising cookies or cross-site tracking. We use:
   notifications was closed, so it does not show again; it is kept for this browser, whichever account signs in.
+- **Language and translations**: the app's language on this device, picked or taken from your browser, and the account it was
+  last saved to (its identifier); these stay after you sign out. The translations you asked for, with your account identifier
+  (up to 30 days, removed when you sign out).
 - **Mixpanel** — a device identifier and session state, to connect events and session
@@ -790,2 +809,4 @@ any of it whenever you want, and all of it by deleting your account.
   permission or delete your account.
+- **Translations** — a public story's or point's is used for 30 days and the count of translated characters is kept for 35
+  days; older ones are deleted as new ones come in (see Translations).
 - **Rate-limit records for AI features** (user ID and timestamp) — deleted with your account.
```

## Pre-deploy Checklist

### Secrets to provision
- [ ] A Microsoft cloud account under the ops email, a translation resource on the free tier, and its key set as an edge function secret on test, and on prod only after the privacy wording is live there; the key's name and value kept private, the account added to the private account registry
- [ ] `/day` reports the month's translation character use against the free allowance

### Deploy commands
- [ ] Microsoft's current data terms for the translation service read and recorded (no storage of submitted text); Part B does not ship without this
- [ ] Migrations (`profiles.preferred_language`; the public-translations table with no direct grants; the removal triggers on the source tables; the usage table and its check-and-add function; the meeting-scoped read function and its `_held_gate` entry; error codes and `circle_event_text` structured output) applied on test, then prod
- [ ] `supabase functions deploy <tap-to-translate function> --project-ref <ref>` on test, then prod, and every edge function whose error messages became codes
- [ ] Android app rebuilt with the translated native strings (`/push` step 7.5)

### Post-deploy verification
- [ ] One Translate tap on a public story on prod returns a translation, and a second tap is served from the saved copy
- [ ] Sentry shows no new issue from the translate function or the language switch in the first 10 minutes; any new issue blocks Part B's rollout until read

## Alternatives Considered

- **Keyed library (react-i18next, Paraglide):** rejected for the e2e and grep reason in A1.
- **Browser's built-in page translation:** rejected. It rewrites the page under React, a known cause
  of crashes in React apps (general knowledge, not tested here), and cannot translate per element.
- **Pre-translate founder content:** rejected by the founder (D6): an edit would leave it stale.
- **Translate all content automatically:** rejected (D7). The original comes first in a clarity
  product, and it translates text nobody asked for.
- **One server cache for all content, keyed by hash only:** rejected by review. It keeps edited and
  deleted private text, against `privacy.md`.
- **A language column on content tables, filled by detection at write time:** rejected for now: a
  migration on six tables plus a detector or a model call per write, for a hint the first translation
  call already returns.
- **Translating server messages on the server:** rejected. The server would need every catalog;
  codes keep one source of text, in the client.
- **A local open model (Qwen) or rented GPU for translation:** rejected. Catalog translation costs
  about $2 a language, and those models translate Thai and Burmese worse.
- **Calls first, the rest later:** rejected by the founder (D1).
- **Gemini for the Translate button:** rejected (D13). It costs about a cent per new text, and its free
  tier uses the text and is not allowed for EU users.
- **DeepL's free tier:** rejected. Its free terms let DeepL train on the text and forbid personal data.
- **The browser's built-in translator:** rejected for now. It is free and on-device, but works only in
  newer Chrome, not in the Android app's WebView or on iPhones; two systems for part of the users.
- **A benchmark of the free services before choosing:** skipped by the founder (D13); the check
  before release covers the risk, and the service is easy to swap.

## Open Questions

1. **Answered 2026-12-28:** the Translate button uses Microsoft's free tier, with no money ceiling
   to set (D13, B4).
2. **Answered 2026-12-28:** the D10 line reads "Automatically translated from English. See original."
   (founder wording; "See original" opens the English).

**Answered 2026-12-28:** signed texts (D10, D11), push (D12). "LinkedIn tools" was the Tools menu: its
labels are interface and translate with the app; the stories, points and letters it opens are content
and get the Translate action (inventory row "Tools menu").

## Related

- P1409: localize the preparation. Its screen text is covered here; its dubbed audio stays there.
- P1897, P1738: the store-app support filter and Google Play's rule (plan names stay English).
- P985, P986: non-Latin names and titles in slugs (shipped).
- Rulings: decisions.md 2026-12-22 (support answers from the reviewed guide); 2026-10-13 (a Gemini
  key has two spend caps); 2026-06-11 P930 (re-pledge and version); 2026-10-04 P1398 (terms
  updates); private ruling 2026-12-03 (terms version saved only with the person's answer);
  2026-10-01 (public media through `publicMediaUrl()`).
