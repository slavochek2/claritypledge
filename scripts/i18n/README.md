# Putting words into the translation system (P1945)

Every word people read goes through Lingui. The English stays in the code and is what a reader sees when a
translation is missing. `node scripts/i18n/wrap.mjs <folder>` does the plain cases; `node scripts/i18n/check.mjs [files]`
says what is left. This file is for what is left.

## The one rule above all

**The English on screen does not change, not by one character or space.** No copy edits, no fixed typos, no "nicer"
plural. If the only way to wrap something changes the English, leave it and say so.

## How to write each case

| Case | Write |
|---|---|
| Text between tags | `<Trans>Start call</Trans>`; keep a whole sentence in one `<Trans>`, with its `<b>` and `{name}` inside |
| A string (attribute, toast, title, return value) | `` t`Close` `` from `@lingui/core/macro` |
| A count | `` plural(n, { one: '# person', other: '# people' }) `` in code, `<Plural value={n} one="# person" other="# people" />` in tags |
| A count inside a sentence | `` t`Add ${plural(n, { one: '# guest', other: '# guests' })} to the call` ``: the whole sentence is one message |
| Two wordings in one sentence | two whole messages: `` self ? t`You muted ${name}` : t`${host} muted ${name}` ``. Never join pieces: word order and verb forms differ per language. A helper that returns "Ada" or "Ada and 3 others" to be followed by "joined" is joining pieces: write the three sentences |
| Module-level object or list of words | `export const X = copyOf(() => ({ close: t`Close` }))` from `@/i18n/copy` |
| Module-level single string | `` export let X = follow(() => t`Close`, (words) => { X = words; }); `` |
| Reads such an object at module level (`const A = X.close`, "read once at import") | read it where it is used: inside the function, or make the reader `copyOf(() => ...)` too. Never drop the `copyOf` of the source |
| A component whose text comes from `t` or a copy object | `useLanguage();` from `@/i18n/use-language`, first line of the component |
| `useMemo` that makes words | `const language = useLanguage();` and `language` in the dependencies. When lint calls it unnecessary: `// eslint-disable-next-line react-hooks/exhaustive-deps` above the list, with the reason |
| `useMemo` reported for a callback parameter that is called `t` | rename the parameter; it is not our `t` |
| A date, time or number | `uiLocale()` (was `'en-US'`) `uiLocale('en-GB')` (was `'en-GB'`) or `uiLocale('device')` (was nothing, `undefined` or `[]`) from `@/i18n/format`; `MACHINE_LOCALE` when a program reads the result |
| A string that is also a value (compared, a key, a type, saved, sent to the server) | keep the value; add a separate label: `const LABEL = copyOf(() => ({ camera: t`camera` }))` |
| A placeholder that may be missing | decide what it printed before and keep that: `` ${name ?? ''} `` only if it printed nothing |
| A count next to its word | the number inside the plural, `#`: never `${n} ${plural(...)}` |
| A placeholder that is an expression | give it a name first (`const name = first(person)`): the translator sees `{name}`, not `{0}` |
| A list joined into a sentence | one message per length, or `new Intl.ListFormat(uiLocale(), { type: 'conjunction' })` only if the English comes out identical |

## Words are never a value

`` if (status === t`Saved`) ``, `` LABELS[t`Speaker`] `` and `text.includes(CLOSE)` work in English and fail in every other
language, or right after a change of language. Keep a code (`'saved'`) and look its words up where they are shown. For a
sentence already kept in state: `isSameLine(kept, LINE)`. Texts that come from the browser or are thrown by our own code are
English in every language: compare them with plain English under `// i18n-ignore-statement: <why>`. A comparison of the same
message on both sides is fine: `// i18n-ignore: the same message on both sides`.

## Files loaded without the app's build

A browser test or a script run with `tsx` that imports app words gets them in English (`plain-macros.ts`, through
tsconfig.json); the type check of the app keeps the package's own types. `<Trans>` has no such stand-in, so words that a test or
script imports live in a `.ts` file. A file that `api/` or an edge function imports must not use a macro at all, nor import one that does. Another
Vite build that draws the app's components puts `i18nPlugin()` before `react()`.

## Do not

- Do not use `const { t } = useLingui()`: that `t` changes with the language, so effects that use it run again, which in a
  call means joining again. Do not put `language` in the dependencies of a `useEffect` or `useCallback`.
- Do not call `useLanguage()` in a function that is not a component or a hook.
- Do not wrap: plan and product names (Free, Pro, Premium, "Pricing page", "Plans page", "Pay by card",
  `STORE_APP_PLAN_LINE`), class names, ids, routes, log lines, analytics names, text sent to an AI model, or anything saved
  in the database. If the check still reports one, put `// i18n-ignore: <why>` on the line above.
- One long text over many lines that is not for people (a prompt for an AI): `// i18n-ignore-statement: <why>` on the line above
  the statement.
- Do not write `i18n-ignore` to get past a hard case.
- Do not change tests, other than one that compares raw source text and fails only because of the wrapping.

## Done means

`node scripts/i18n/check.mjs <your files>` prints `0 findings`, `npx tsc -p tsconfig.app.json --noEmit` shows no new error in
your files, and the unit tests that cover them pass with no change to an expected English text.

## Where the translations are, and what keeps them complete

`src/locales/<tag>.json` holds a language: message id and translation, one per line, no English. Nobody edits the English
there: it is in the code, and changing it makes a new message that waits for its translation (`catalogs.ts`).

| Command | Does |
|---|---|
| `npm run i18n:check` | words that are not wrapped, locale arguments (also on every commit) |
| `npm run i18n:code-words` | code words shown in English from another file, such as `Loading {kind}` (20 s; run it before translating) |
| `node scripts/i18n/server-check.mjs --all` | sentences of the server the app cannot say in other languages (new ones: on every commit) |
| `node scripts/i18n/translate.mjs --glossary <tag>` | drafts the house terms of a language, once; a person reads them |
| `node scripts/i18n/translate.mjs <tag>` or `all` | translates what is missing, drops what the app no longer has; a last reader goes over the new texts |
| `node scripts/i18n/translate.mjs <tag> --settle <dir>` | a second look at the texts named in `<dir>/<tag>.json` (`{id: what is wrong or how much room there is}`) |
| `node scripts/i18n/translate.mjs <tag> --read` | the last reader over the whole language; what it writes is read back like any other text |
| `npm run i18n:push`, `npm run i18n:android` | takes the words of push notifications and of the Android app out of the translations |
| `node scripts/i18n/push-gate.mjs <commit>` | what a push checks: every language says everything |

An urgent fix may go out before its translation: `I18N_ENGLISH_ONLY="<why>"` in front of the push.

To look at the app in another language before the languages are live, on one device:
`localStorage.setItem('cp_languages_preview', '1')`, then choose it in settings. `en-XA` there is a made-up language: accents on
everything that is translated, brackets around each message, about 35% longer.
