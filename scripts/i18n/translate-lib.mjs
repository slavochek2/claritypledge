/** P1945 A6: the words sent to the models and the reading of their answers. Pure, so tests cover it without a model. */
import { FULL_WIDTH_END, checkTranslation, looksWrong, roomFor, tooLong } from './message-check.mjs'

/** Languages where people are spoken to in two ways: the app uses the close one (D5). */
const TONE = { ru: 'ты', uk: 'ти', de: 'du', fr: 'tu', es: 'tú', it: 'tu', nl: 'je', pl: 'ty', tr: 'sen', id: 'kamu', ms: 'awak', 'pt-BR': 'você', vi: 'bạn', hi: 'तुम', fil: 'ikaw/mo, without po', ko: '해요체', ja: 'です・ます, short and friendly, with full-width punctuation', th: 'คุณ, friendly, without ครับ/ค่ะ', km: 'អ្នក, friendly', my: 'သင်, friendly and polite', 'zh-Hans': '你, with full-width punctuation' }

/** What every model is told about names and house words, so they come out the same on every screen. */
const names = (keepEnglish) => `Keep these names in English, unchanged: ${keepEnglish.join(', ')}. Also "Free" and "Pro" when they are the name of a plan. In "Clarity Canvas", "Clarity Badge", "Clarity Session", "Clarity Meeting Principle", "Clarity Group Terms" and every other name made of a capital "Clarity" and more words, "Clarity" is the brand and stays English, in Latin letters; the words after it are translated, in the order and spelling the language uses for such names.`
const houseTerms = (glossary) => `House terms. Use these translations every time the word has this meaning, inflected as grammar needs, with a capital letter only where the language itself asks for one:
${Object.entries(glossary).map(([en, v]) => `- ${en} = ${v}`).join('\n')}`

export const languageName = (tag) => new Intl.DisplayNames(['en'], { type: 'language' }).of(tag)

export const glossaryPrompt = (tag, wanted, have, keepEnglish) => `Choose the ${languageName(tag)} (${tag}) words for the house terms of ClarityPledge, an app where two people check that they understood each other. For each term give the one word or short phrase that native speakers will read in the meaning described, in dictionary form, plain and everyday, one that fits on a button. Terms that mean different things must get different words. ${names(keepEnglish)}
${Object.keys(have).length ? `\nThese are chosen already, build on them:\n${Object.entries(have).map(([en, v]) => `- ${en} = ${v}`).join('\n')}\n` : ''}
Answer with one JSON object and nothing else: {"<term>": "<word>", ...}, one entry for every term.

${JSON.stringify(wanted, null, 1)}`

/** Batches by size: about `chars` of English each, so an answer stays well inside a model's limit. */
export function batches(messages, chars = 6000, most = 80) {
  const out = []; let size = Infinity
  for (const m of messages) {
    if (size + m.message.length > chars || out.at(-1).length >= most) { out.push([]); size = 0 }
    out.at(-1).push(m); size += m.message.length
  }
  return out
}

/** What stands where: the screen (from the file) and the note a developer left. */
const about = (m) => [...new Set((m.origin ?? []).map(([f]) => f.replace(/^src\/(app\/)?/, '').replace(/\.tsx?$/, '')))].slice(0, 2).concat(m.comments ?? []).join('; ')

export function translatePrompt(tag, items, glossary, keepEnglish) {
  const plural = new Intl.PluralRules(tag).resolvedOptions().pluralCategories
  return `Translate the interface texts of ClarityPledge into ${languageName(tag)} (${tag}). It is an app where two people check, in calls and letters, that they understood each other.

Rules:
- Write what a native speaker would expect on that button or screen, in plain, short, everyday words. Never word for word when that sounds translated.
- Informal and warm: speak to the reader with ${TONE[tag] ?? 'the informal form'}, everywhere the same. Avoid words that assume the reader's or another person's gender.
- Do not add, drop, soften or explain anything. A label stays about as short as the English.
- Keep every {placeholder} exactly, and every tag such as <0>...</0> around the words it belongs to. You may move them.
- {n, plural, one {...} other {...}}: keep the structure and give exactly these forms: ${plural.join(', ')}. Keep # for the number.
- {x, select, ...}: keep the keys, translate only the words.
- An apostrophe is typed ’ (never ' next to a { or }). Use the language's own quotation marks.
- ${names(keepEnglish)}
- "about" says where the text stands. It is for you, not to be translated.

${houseTerms(glossary)}

Answer with one JSON object and nothing else: {"<id>": "<translation>", ...}, one entry for every id.

${JSON.stringify(items.map((m) => ({ id: m.id, text: m.message, about: about(m), ...(m.problems ? { 'your last translation': m.last, 'what was wrong with it': m.problems } : {}) })), null, 1)}`
}

/** No English and no glossary here, so the second model is not steered to what the first one meant. */
export const backPrompt = (tag, items) => `Translate these ${languageName(tag)} texts of an app into plain English, faithfully: also what sounds odd, wrong or rude. Keep {placeholders} and tags such as <0>. Answer with one JSON object and nothing else: {"<id>": "<English>", ...}.

${JSON.stringify(items.map((m) => ({ id: m.id, text: m.translation })), null, 1)}`

export const comparePrompt = (items) => `For each entry, "a" is an app's original English and "b" is a translation of it brought back into English by someone who did not see "a". Say whether a user would understand something different or would be told to do something different. Another wording, word order, tone or synonym is not a difference. A changed fact, number, person, negation, condition, action or name is.
Answer with one JSON object and nothing else, with every id: {"<id>": "same"}, or {"<id>": "DIFFERS: <the difference in one short sentence>"}. Decide first; when you doubt whether it matters to the user, it is "same".

${JSON.stringify(items.map((m) => ({ id: m.id, a: m.message, b: m.back })), null, 1)}`

/** A verdict per text: asked only for the differences, a small model also listed hundreds of texts to say "no difference". */
export function differsIn(verdict) {
  const said = typeof verdict === 'string' ? verdict.trim() : ''
  if (/^same[.!]?$/i.test(said)) return ''
  // Only a clear "same" passes: a missing or odd verdict counts as a difference, so the text is looked at.
  return said.replace(/^differs:?\s*/i, '') || 'no verdict'
}

/**
 * The second look, by a stronger model that sees everything: a text that read differently when brought back, or a label
 * longer than the screens were tested for. It keeps the translation or writes a better one.
 */
export function settlePrompt(tag, items, glossary, keepEnglish) {
  return `You are the last reader of the ${languageName(tag)} (${tag}) interface texts of ClarityPledge, an app where two people check, in calls and letters, that they understood each other. Each text below was marked by a program. Many marks are wrong: a smaller model translated the text back without knowing the screen.

For each text decide as a native speaker who knows the screen ("about"):
- "KEEP" when the translation says what the English says, reads naturally and is right for that place. Do not change a good translation.
- "FIX: <new translation>" when a reader would understand something else, would do something else, or would stumble over the words.
- With "room": the label is longer than its place was tested for. Give a shorter one of at most that many letters when it stays clear and natural (drop what the screen already says, use the shorter everyday word); otherwise KEEP. Never cut a word off and never invent an abbreviation.

A new translation keeps every {placeholder}, every tag such as <0>...</0>, and the plural and select structure with the forms it has now. Speak to the reader with ${TONE[tag] ?? 'the informal form'}. An apostrophe is typed ’. ${names(keepEnglish)}

${houseTerms(glossary)}

Answer with one JSON object and nothing else, with every id: {"<id>": "KEEP"} or {"<id>": "FIX: <new translation>"}.

${JSON.stringify(items.map((m) => ({ id: m.id, english: m.message, translation: m.translation, about: about(m), ...(m.problems ? { mark: m.problems.join('; ') } : {}), ...(m.long ? { room: /^(ja|ko|zh)/.test(tag) ? Math.floor(roomFor(m.message) / 2) : roomFor(m.message) } : {}) })), null, 1)}`
}

/** The whole language once, English beside translation: marks only find what a back-translation shows, not every mistake. */
export function readPrompt(tag, items, glossary, keepEnglish) {
  return `You are the last reader of the ${languageName(tag)} (${tag}) interface texts of ClarityPledge, an app where two people check, in calls and letters, that they understood each other. Read every line below as a native speaker who sees that screen: [id, English, translation, where it stands].

Write a better translation only where a reader would
- understand or do something else than the English says (also a lost "not", a wrong person, a label read as an order or the other way round, a fragment that does not join the words around it),
- stumble: ungrammatical, translated word for word, or a word nobody uses there,
- meet another word for a house term or a name than the list below gives, or a capital letter the language does not use,
- be spoken to in another way than ${TONE[tag] ?? 'the informal form'}.
Everything else stays: another good wording is no reason. Most lines are fine.

A new translation is about as short as the old one, keeps every {placeholder}, every tag such as <0>...</0>, and the plural and select structure with the forms it has now. An apostrophe is typed ’. ${names(keepEnglish)}

${houseTerms(glossary)}

Answer with one JSON object and nothing else: {"read": <how many lines you read>, "fix": {"<id>": "<new translation>", ...}}. "fix" is {} when all are fine.

${items.map((m) => JSON.stringify([m.id, m.message, m.translation, about(m)])).join('\n')}`
}

/** What the last reader said about one text: '' keeps it; an unclear answer throws, so it is never taken for a yes. */
export function fixIn(verdict) {
  const said = typeof verdict === 'string' ? verdict.trim() : ''
  if (/^keep[.!]?$/i.test(said)) return ''
  const fix = /^fix:\s*([\s\S]+)$/i.exec(said)?.[1].trim()
  if (!fix) throw new Error(`neither KEEP nor FIX: ${said.slice(0, 80) || 'no verdict'}`)
  return fix
}

/** One answer given in pieces: lists of fixes are joined and counts added, so no piece replaces another. */
const join = (pieces) => pieces.reduce((all, piece) => {
  for (const [key, value] of Object.entries(piece)) {
    if (key === 'fix' && typeof value === 'object') all[key] = { ...all[key], ...value }
    else if (key === 'read' && typeof value === 'number') all[key] = (all[key] ?? 0) + value
    else all[key] = value
  }
  return all
}, {})

/** The JSON object in a model's answer, or an error that says what came instead. */
export function readAnswer(text) {
  const from = text.indexOf('{'); const to = text.lastIndexOf('}')
  if (from < 0 || to < from) throw new Error(`no JSON in the answer: ${text.slice(0, 120)}`)
  const body = text.slice(from, to + 1)
  let value
  // Some answers give one object per line instead of one for all.
  try { value = JSON.parse(body) } catch (e) { try { value = join(body.split(/\n+/).map((l) => JSON.parse(l))) } catch { throw e } }
  if (typeof value !== 'object' || Array.isArray(value)) throw new Error('the answer is not an object')
  return value
}

/** Splits an answer into what may be used and what must be asked again, with the reasons. */
export function judge(tag, items, answer, keepEnglish) {
  const good = []; const again = []
  for (const m of items) {
    const translation = answer[m.id]
    const problems = translation === undefined ? ['no answer for this id'] : checkTranslation(m.message, translation, tag, keepEnglish)
    if (problems.length) again.push({ ...m, last: translation, problems })
    else good.push({ ...m, translation, long: tooLong(m.message, translation), look: looksWrong(m.message, translation, keepEnglish) })
  }
  return { good, again }
}

/** The full read is only a read when it counted every line; a fix for a line that was not there means the lines were mixed up. */
export function readFixes(items, answer) {
  if (typeof answer.fix !== 'object' || answer.fix === null) throw new Error('the answer has no "fix"')
  if (answer.read !== items.length) throw new Error(`it read ${answer.read} of ${items.length} lines`)
  const unknown = Object.keys(answer.fix).filter((id) => !items.some((m) => m.id === id))
  if (unknown.length) throw new Error(`it changed lines that were not there: ${unknown.join(', ')}`)
  return items.filter((m) => typeof answer.fix[m.id] === 'string').map((m) => ({ ...m, was: m.translation, translation: sameEdges(m.message, answer.fix[m.id]) }))
    .filter((m) => m.translation !== m.was)
}

/** A piece of a sentence starts or ends with a blank as in English; a reader's answer comes without. */
export const sameEdges = (english, better) => /^\s*/.exec(english)[0] + better.trim() + (FULL_WIDTH_END.test(better.trim()) ? '' : /\s*$/.exec(english)[0])
