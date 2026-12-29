/** P1945 A6: the words sent to the models and the reading of their answers. Pure, so tests cover it without a model. */
import { checkTranslation, tooLong } from './message-check.mjs'

/** Languages where people are spoken to in two ways: the app uses the close one (D5). */
const TONE = { ru: 'ты', uk: 'ти', de: 'du', fr: 'tu', es: 'tú', it: 'tu', nl: 'je', pl: 'ty', tr: 'sen', id: 'kamu', ms: 'awak', 'pt-BR': 'você', vi: 'bạn', hi: 'तुम', fil: 'ikaw/mo, without po', ko: '해요체', ja: 'です・ます, short and friendly', th: 'คุณ, friendly, without ครับ/ค่ะ', km: 'អ្នក, friendly', my: 'သင်, friendly and polite', 'zh-Hans': '你' }

export const languageName = (tag) => new Intl.DisplayNames(['en'], { type: 'language' }).of(tag)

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
- Keep these names in English, unchanged: ${keepEnglish.join(', ')}. Also "Free" and "Pro" when they are the name of a plan.
- "about" says where the text stands. It is for you, not to be translated.

House terms. Use these translations every time the word has this meaning, inflected as grammar needs:
${Object.entries(glossary).map(([en, v]) => `- ${en} = ${v}`).join('\n')}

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

/** The JSON object in a model's answer, or an error that says what came instead. */
export function readAnswer(text) {
  const from = text.indexOf('{'); const to = text.lastIndexOf('}')
  if (from < 0 || to < from) throw new Error(`no JSON in the answer: ${text.slice(0, 120)}`)
  const value = JSON.parse(text.slice(from, to + 1))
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
    else good.push({ ...m, translation, long: tooLong(m.message, translation) })
  }
  return { good, again }
}
