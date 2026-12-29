/**
 * P1945 A6: what a translation must keep, checked by a program: the placeholders, the tags, the plural forms of its
 * language, and the names that stay English. Pure; a translation with a problem here is never written to a catalog.
 */
import { parse } from '@messageformat/parser'

const NAMED = new Set(['argument', 'function', 'plural', 'select', 'selectordinal'])

/** Every placeholder in a piece of a message, also those inside a plural within it. */
function valuesIn(tokens, into = new Set()) {
  for (const k of tokens) if (NAMED.has(k.type)) { into.add(k.arg); k.cases?.forEach((c) => valuesIn(c.tokens, into)) }
  return into
}

function shape(message) {
  const values = new Set(); const plurals = []; const selects = []; let text = ''; let words = ''
  const walk = (tokens) => {
    for (const k of tokens) {
      if (k.type === 'content') { text += k.value; words += k.value.replace(/<\/?\d+\/?>/g, '') } else if (k.type === 'octothorpe') text += '#'
      if (!NAMED.has(k.type)) continue
      values.add(k.arg)
      if (!k.cases) continue
      const keys = k.cases.map((c) => c.key)
      ;(k.type === 'select' ? selects : plurals).push({ arg: k.arg, type: k.type, keys, branches: k.cases.map((c) => ({ key: c.key, values: valuesIn(c.tokens), number: c.tokens.some((x) => x.type === 'octothorpe') || valuesIn(c.tokens).has(k.arg) })) })
      k.cases.forEach((c) => walk(c.tokens))
    }
  }
  walk(parse(message))
  return { values, plurals, selects, text, words, tags: tagsOf(message) }
}

/** Every branch of a plural repeats its tags, so tags are compared as a set, and each piece of text must close its own. */
function tagsOf(message) {
  const open = []; const seen = new Set(); let broken = false
  for (const [, close, n, self] of message.matchAll(/<(\/?)(\d+)(\/?)>/g)) {
    if (self) { seen.add(`${n}/`); continue }
    if (!close) { open.push(n); seen.add(n) } else if (open.pop() !== n) broken = true
  }
  return { seen, broken: broken || open.length > 0 }
}

const same = (a, b) => a.size === b.size && [...a].every((x) => b.has(x))
const list = (s) => [...s].join(', ') || 'none'

/** How many of the numbers 0 to 200 a plural form stands for: "one" is only 1 in German, but 1, 21, 31 ... in Russian. */
function covers(tag, type, key) {
  const rules = new Intl.PluralRules(tag, { type: type === 'plural' ? 'cardinal' : 'ordinal' })
  let n = 0
  for (let i = 0; i <= 200; i++) if (rules.select(i) === key) n++
  return n
}

/** @returns {string[]} the problems, in words a model can act on; empty when the translation may be used. */
export function checkTranslation(english, translation, tag, keepEnglish = []) {
  if (typeof translation !== 'string' || !translation.trim()) return ['empty']
  if (/^\s*(KEEP\W*$|FIX:|DIFFERS:)/.test(translation)) return ['this is an answer to the program, not a translation']
  let en; let tr
  try { en = shape(english) } catch (e) { return [`the English does not parse: ${e.message}`] }
  try { tr = shape(translation) } catch (e) { return [`does not parse: ${e.message.split('\n')[0]}`] }
  const bad = []
  if (!same(en.values, tr.values)) bad.push(`placeholders must be ${list(en.values)}, not ${list(tr.values)}`)
  if (tr.tags.broken) bad.push('a tag such as <0> is not closed in order')
  if (!same(en.tags.seen, tr.tags.seen)) bad.push(`tags must be ${list(en.tags.seen)}, not ${list(tr.tags.seen)}`)
  if (/<(\d+)>\s*<\/\1>/.test(translation) && !/<(\d+)>\s*<\/\1>/.test(english)) bad.push('a tag such as <0></0> has no words in it')
  // Every branch of a plural repeats its tags; without one, a tag that stands alone (a field, an icon) must come as often as in
  // English. One around words may come twice: German splits a verb, and both halves are bold.
  if (!en.plurals.length && !en.selects.length) for (const t of en.tags.seen) if (t.endsWith('/') && translation.split(`<${t}>`).length !== english.split(`<${t}>`).length) bad.push(`<${t}> must stand there as often as in the English`)
  for (const p of en.plurals) {
    const mine = tr.plurals.filter((x) => x.arg === p.arg)
    if (!mine.length) { bad.push(`{${p.arg}, ${p.type}, ...} is missing`); continue }
    const want = new Intl.PluralRules(tag, { type: p.type === 'plural' ? 'cardinal' : 'ordinal' }).resolvedOptions().pluralCategories
    for (const m of mine) {
      const missing = want.filter((c) => !m.keys.includes(c))
      const exact = p.keys.filter((c) => c.startsWith('=') && !m.keys.includes(c))
      if (exact.length) bad.push(`plural of ${p.arg} lost the form ${exact.join(', ')}`)
      const extra = m.keys.filter((c) => !c.startsWith('=') && !want.includes(c))
      if (missing.length) bad.push(`plural of ${p.arg} needs ${want.join(', ')}: missing ${missing.join(', ')}`)
      if (extra.length) bad.push(`plural of ${p.arg} has forms this language does not use: ${extra.join(', ')}`)
      // `one {{name} joined} other {{name} and # more joined}`: a form that loses the name would show a sentence without it.
      const always = [...p.branches[0].values].filter((v) => p.branches.every((b) => b.values.has(v)))
      for (const b of m.branches) for (const v of always) if (!b.values.has(v)) bad.push(`the form "${b.key}" of the plural of ${p.arg} lost {${v}}`)
      const other = (x) => x.branches.find((b) => b.key === 'other')
      const silent = m.branches.filter((b) => !b.number && !b.key.startsWith('=') && covers(tag, p.type, b.key) !== 1).map((b) => b.key)
      if (other(p)?.number && silent.length) bad.push(`plural of ${p.arg} lost its number (#) in ${silent.join(', ')}`)
    }
  }
  for (const s of en.selects) if (!tr.selects.some((x) => x.arg === s.arg && same(new Set(x.keys), new Set(s.keys)))) bad.push(`{${s.arg}, select, ...} must keep the keys ${s.keys.join(', ')}`)
  if (/^\s/.test(english) !== /^\s/.test(translation) || (/\s$/.test(english) !== /\s$/.test(translation) && !FULL_WIDTH_END.test(translation))) bad.push('a blank at the start or end was added or lost')
  if (en.text.split('\n').length !== tr.text.split('\n').length && !en.plurals.length) bad.push('the number of lines changed')
  // "Clarity Canvas", "Clarity Badge": the first word is the brand, the second is translated. ("Clarity Tax" is a figure of speech.)
  if (/(?<!Partnership )\bClarity (?!Pledge\b|Tax\b)[A-Z]/.test(en.words) && !hasName(tr.words.replaceAll('ClarityPledge', ''), 'Clarity')) bad.push('"Clarity" before a name such as Canvas or Badge is the brand and stays in English')
  // A box of the canvas is about the reader's own prices, not about our Pricing page.
  const ours = en.words.replace('Offers & Pricing', '')
  for (const name of keepEnglish) if (hasName(ours, name) && !hasName(tr.words, name)) bad.push(`"${name}" stays in English`)
  return bad
}

/** Only a Latin letter or a digit before it makes another word of a name: Japanese writes 「でWhatsAppを」 without spaces. */
const hasName = (text, name) => new RegExp(`(?<![\\p{Script=Latin}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z])`, 'u').test(text)

/** These signs carry their own space, so no blank follows them. */
export const FULL_WIDTH_END = /[、。，：；！？」』）]$/
const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303F\u30FC\uFF01-\uFF60]/u
/** The room words take, in Latin letters: marks above and below a letter (Burmese, Thai, Khmer, Hindi, Vietnamese) take none, a Chinese, Japanese or Korean letter takes two. */
const width = (text) => [...text.replace(/\p{Mn}/gu, '')].reduce((n, c) => n + (WIDE.test(c) ? 2 : 1), 0)
export const roomFor = (english) => Math.floor(Math.max(english.length * 1.35 + 4, 12))
/** A label or button this much longer than English is wider than the pseudo-language proved the screens for. A plural is not measured: its text holds every form at once. */
export const tooLong = (english, translation) => english.length <= 40 && !/, (plural|select|selectordinal),/.test(english) && width(translation) > roomFor(english)

/**
 * What the check cannot refuse but someone must look at: words left in English (right for a name or "Feedback"), and a sentence that
 * became much shorter than any language needs. The last reader decides.
 * @returns {string} what looks wrong, or ''
 */
export function looksWrong(english, translation, keepEnglish = []) {
  const own = keepEnglish.reduce((text, name) => text.replaceAll(name, ''), shape(english).words)
  if (translation.trim() === english.trim() && /\p{L}{3}/u.test(own)) return 'it is still the English text'
  if (english.length >= 40 && !shape(english).plurals.length && width(translation) < english.length * 0.35) return 'it is so short that a part may be missing'
  return ''
}
