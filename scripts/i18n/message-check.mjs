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
      ;(k.type === 'select' ? selects : plurals).push({ arg: k.arg, type: k.type, keys, hash: k.cases.some((c) => c.tokens.some((x) => x.type === 'octothorpe')), branches: k.cases.map((c) => ({ key: c.key, values: valuesIn(c.tokens) })) })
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

/** @returns {string[]} the problems, in words a model can act on; empty when the translation may be used. */
export function checkTranslation(english, translation, tag, keepEnglish = []) {
  if (typeof translation !== 'string' || !translation.trim()) return ['empty']
  let en; let tr
  try { en = shape(english) } catch (e) { return [`the English does not parse: ${e.message}`] }
  try { tr = shape(translation) } catch (e) { return [`does not parse: ${e.message.split('\n')[0]}`] }
  const bad = []
  if (!same(en.values, tr.values)) bad.push(`placeholders must be ${list(en.values)}, not ${list(tr.values)}`)
  if (tr.tags.broken) bad.push('a tag such as <0> is not closed in order')
  if (!same(en.tags.seen, tr.tags.seen)) bad.push(`tags must be ${list(en.tags.seen)}, not ${list(tr.tags.seen)}`)
  for (const p of en.plurals) {
    const mine = tr.plurals.filter((x) => x.arg === p.arg)
    if (!mine.length) { bad.push(`{${p.arg}, ${p.type}, ...} is missing`); continue }
    const want = new Intl.PluralRules(tag, { type: p.type === 'plural' ? 'cardinal' : 'ordinal' }).resolvedOptions().pluralCategories
    for (const m of mine) {
      const missing = want.filter((c) => !m.keys.includes(c))
      const extra = m.keys.filter((c) => !c.startsWith('=') && !want.includes(c))
      if (missing.length) bad.push(`plural of ${p.arg} needs ${want.join(', ')}: missing ${missing.join(', ')}`)
      if (extra.length) bad.push(`plural of ${p.arg} has forms this language does not use: ${extra.join(', ')}`)
      // `one {{name} joined} other {{name} and # more joined}`: a form that loses the name would show a sentence without it.
      const always = [...p.branches[0].values].filter((v) => p.branches.every((b) => b.values.has(v)))
      for (const b of m.branches) for (const v of always) if (!b.values.has(v)) bad.push(`the form "${b.key}" of the plural of ${p.arg} lost {${v}}`)
      if (p.hash && !m.hash) bad.push(`plural of ${p.arg} lost its number (#)`)
    }
  }
  for (const s of en.selects) if (!tr.selects.some((x) => x.arg === s.arg && same(new Set(x.keys), new Set(s.keys)))) bad.push(`{${s.arg}, select, ...} must keep the keys ${s.keys.join(', ')}`)
  if (/^\s/.test(english) !== /^\s/.test(translation) || /\s$/.test(english) !== /\s$/.test(translation)) bad.push('a blank at the start or end was added or lost')
  if (en.text.split('\n').length !== tr.text.split('\n').length && !en.plurals.length) bad.push('the number of lines changed')
  for (const name of keepEnglish) if (hasName(en.words, name) && !hasName(tr.words, name)) bad.push(`"${name}" stays in English`)
  return bad
}

const hasName = (text, name) => new RegExp(`(?<![\\p{L}\\p{N}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![a-z])`, 'u').test(text)

/** A label or button this much longer than English is wider than the pseudo-language proved the screens for. */
export const tooLong = (english, translation) => english.length <= 40 && [...translation].length > Math.max(english.length * 1.35 + 4, 12)
