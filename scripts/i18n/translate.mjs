#!/usr/bin/env node
/**
 * P1945 A6: fills the catalogs. Sends only messages without a translation; an English text that changed is a new message.
 *
 *   node scripts/i18n/translate.mjs --glossary <tag>...    drafts the house terms of a language (once, then read by a person)
 *   node scripts/i18n/translate.mjs <tag>... | all         translates what is missing
 *     --limit N         at most N messages       --only <file>   ids from a JSON list
 *     --model M         the translating model    --back M        the model that translates back
 *     --judge M         the last reader          --settle <dir>  only a second look at written texts: <dir>/<tag>.json is {id: mark}
 *     --read            the last reader reads every written text once, and writes better ones
 *     --allowance N     stops at N% of the week's Claude allowance (65)
 *     --dry             counts only              --out <dir>     writes JSON there, not to the catalogs (model comparison)
 *
 * One message: translate -> the program's check (message-check.mjs) -> back to English by another model that sees neither
 * the English nor the glossary -> compared. A failed check or a changed meaning is asked again once with the reason. What
 * still fails the check is left empty and shows English. What still reads differently, or is longer than the screens were
 * tested for, goes to the last reader, a stronger model that sees the English, the screen and the mark (P1945 D15).
 * 'claude:<name>' runs Claude Code on the subscription (no bill per use); a bare name is a Gemini model and
 * 'openrouter:<id>' another vendor, both through ~/.agents/bin/ask-model. The texts are the app's public interface, no
 * one's data. Answers are kept in node_modules/.cache/i18n-translate, so a stopped run goes on where it was.
 */
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { LANGUAGES, SOURCE_LANGUAGE } from '../../src/i18n/languages.ts'
import { collectMessages, readTranslations, writeTranslations } from './catalogs.ts'
import { checkTranslation, looksWrong, tooLong } from './message-check.mjs'
import { backPrompt, batches, comparePrompt, differsIn, fixIn, glossaryPrompt, judge, languageName, readAnswer, readFixes, readPrompt, sameEdges, settlePrompt, translatePrompt } from './translate-lib.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const { terms, keepEnglish } = JSON.parse(readFileSync(path.join(here, 'glossary/terms.json'), 'utf8'))
const glossaryFile = (tag) => path.join(here, 'glossary', `${tag}.json`)

const args = process.argv.slice(2)
const stop = (why) => { console.error(why); process.exit(1) }
const option = (name, fallback) => {
  const i = args.indexOf(name)
  if (i < 0) return fallback
  const [, value] = args.splice(i, 2)
  return !value || value.startsWith('--') ? stop(`${name} needs a value`) : value
}
const number = (name, fallback) => { const n = Number(option(name, fallback)); return n > 0 ? n : stop(`${name} must be a number above 0`) }
const flag = (name) => { const i = args.indexOf(name); return i >= 0 && !!args.splice(i, 1) }
const MODEL = option('--model', 'claude:sonnet')
const BACK = option('--back', 'claude:haiku')
const JUDGE = option('--judge', 'claude:opus')
const ALLOWANCE = number('--allowance', 65)
const LIMIT = number('--limit', Infinity)
const ONLY = option('--only'); const OUT = option('--out'); const SETTLE = option('--settle'); const READ = flag('--read')
const DRY = flag('--dry'); const GLOSSARY = flag('--glossary')
const known = LANGUAGES.map((l) => l.tag).filter((t) => t !== SOURCE_LANGUAGE)
const tags = args[0] === 'all' ? known : [...new Set(args)]
const wrong = tags.filter((t) => !known.includes(t))
if (!tags.length || wrong.length) stop(wrong.length ? `not a language of the app: ${wrong}` : 'name a language, or all')
if (MODEL === BACK) stop('--back must be another model than --model')

/** At most this many requests at once, over all languages. */
let free = 8; const queue = []
const slot = () => new Promise((go) => { if (free > 0) { free--; go() } else queue.push(go) })
const release = () => { const next = queue.shift(); if (next) next(); else free++ }

const CACHE = path.join(here, '../../node_modules/.cache/i18n-translate')
const kept = (model, prompt) => path.join(CACHE, createHash('sha256').update(`${model}\0${prompt}`).digest('hex'))
const EMPTY = mkdtempSync(path.join(tmpdir(), 'i18n-translate-'))
process.on('exit', () => rmSync(EMPTY, { recursive: true, force: true }))

/** The founder's other work needs the rest of the week's allowance (P1945 D15). Read before every request. */
function checkAllowance() {
  let used; let age
  try {
    const seen = JSON.parse(readFileSync(path.join(homedir(), '.claude/.quota-cache.json'), 'utf8'))
    used = seen.seven_day_pct; age = (Date.now() - Date.parse(seen.read_at)) / 60_000
  } catch { /* said below */ }
  // Claude Code writes the file while a session is open. Without a fresh reading the limit would be a guess.
  if (typeof used !== 'number' || !(age < 60)) throw new Error("stopped: no reading of the week's Claude allowance from the last hour; open a Claude Code session, then run it again")
  if (used >= ALLOWANCE) throw new Error(`stopped at ${ALLOWANCE}% of the week's Claude allowance; run it again later, it goes on from here`)
}

/** The program to start for a model, with its arguments. Claude gets no tools, no settings and an empty folder: text in, text out. */
function lane(model) {
  if (model.startsWith('claude:')) {
    checkAllowance()
    return ['claude', ['-p', '--model', model.slice(7), '--effort', 'low', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence', '--system-prompt', 'You work on app texts. Answer with the JSON object only. Inside it use plain ASCII quotes and commas as JSON needs them.']]
  }
  const other = model.startsWith('openrouter:')
  return [path.join(homedir(), '.agents/bin/ask-model'), [other ? 'openrouter' : 'gemini', '--raw', '--model', model.replace(/^openrouter:/, ''), '--timeout', '300', '-']]
}

/** `whole` says whether an answer can be used: one that cannot is not kept, so the next run asks again. */
async function ask(model, prompt, whole) {
  const file = kept(model, prompt)
  if (existsSync(file)) { const answer = JSON.parse(readFileSync(file, 'utf8')); if (whole(answer)) return answer }
  await slot()
  try {
    const answer = await new Promise((resolve, reject) => {
      const [program, programArgs] = lane(model)
      const p = spawn(program, programArgs, { stdio: ['pipe', 'pipe', 'pipe'], cwd: EMPTY, timeout: 600_000 })
      let out = ''; let err = ''
      p.stdout.on('data', (d) => { out += d }); p.stderr.on('data', (d) => { err += d })
      p.on('error', reject)
      p.on('close', (code) => {
        // Caught here: thrown inside an event handler, one garbled answer would end the whole run.
        try { if (code === 0) resolve(readable(out)); else throw new Error(`${model}: exit ${code}: ${(err || out).trim().slice(-300)}`) } catch (e) { reject(e) }
      })
      p.stdin.end(prompt)
    })
    if (whole(answer)) mkdirSync(CACHE, { recursive: true }); else return answer
    writeFileSync(`${file}.tmp`, JSON.stringify(answer)); renameSync(`${file}.tmp`, file)
    return answer
  } finally { release() }
}
const readable = (out) => readAnswer(out.replace(/^ASK-MODEL:.*\n/, ''))
const BUSY = /HTTP (429|502|503|529)\b/
const wait = (ms) => new Promise((go) => setTimeout(go, ms))
/**
 * A cut or garbled answer is asked for once more; a vendor that says "too many requests" is asked again after 15, 30, 60, 120
 * and 240 seconds. Anything else that fails stops the batch, not the run.
 */
async function askTwice(model, prompt, whole) {
  for (let waits = 0, again = 1; ;) {
    try {
      const answer = await ask(model, prompt, whole)
      if (whole(answer) || again-- <= 0) return answer
    } catch (e) {
      if (BUSY.test(e.message) && waits < 5) await wait(15_000 * 2 ** waits++)
      else if (again-- <= 0) throw e
    }
  }
}

const hasAll = (list) => (answer) => list.every((m) => answer[m.id] !== undefined)

/** The texts of `list` that say something else when another model brings them back into English. */
async function drift(tag, list) {
  if (!list.length) return []
  const back = await askTwice(BACK, backPrompt(tag, list), hasAll(list))
  const withBack = list.map((m) => ({ ...m, back: back[m.id] ?? '' }))
  const differs = await askTwice(BACK, comparePrompt(withBack), hasAll(list))
  return withBack.filter((m) => differsIn(differs[m.id])).map((m) => ({ ...m, problems: [`read back, it says "${m.back}": ${differsIn(differs[m.id])}`] }))
}

async function translateBatch(tag, items, glossary) {
  const translate = async (list) => judge(tag, list, await askTwice(MODEL, translatePrompt(tag, list, glossary, keepEnglish), hasAll(list)), keepEnglish)
  const first = await translate(items)
  let { good } = first; let failed = []
  const retry = async (list) => {
    if (!list.length) return []
    const r = await translate(list)
    failed.push(...r.again)
    return r.good
  }
  good.push(...(await retry(first.again)))
  let drifted = await drift(tag, good)
  if (drifted.length) {
    const better = await retry(drifted.map((m) => ({ ...m, last: m.translation })))
    const still = new Map((await drift(tag, better)).map((m) => [m.id, m]))
    // A second answer that breaks the check leaves the first one, which passed it.
    failed = failed.filter((f) => !drifted.some((d) => d.id === f.id))
    const byId = new Map(better.map((m) => [m.id, m]))
    good = good.map((m) => byId.get(m.id) ?? m)
    drifted = drifted.filter((d) => !byId.has(d.id) || still.has(d.id)).map((d) => still.get(d.id) ?? d)
  }
  const marks = new Map(drifted.map((m) => [m.id, m.problems]))
  const last = await settle(tag, good.map((m) => ({ ...m, problems: marks.get(m.id) ?? (m.look ? [m.look] : undefined) })), glossary)
  return { failed, drifted, ...last, good: last.good.filter((m) => !last.open.has(m.id)) }
}

/** The last reader looks at the marked texts of `good` (`problems` or `long`). A better one must pass the check; if it does not, the old one, which did, stays. `open`: marked as wrong and nobody decided; a new text of these is not written, so the next run asks for it again. */
async function settle(tag, good, glossary) {
  const marked = good.filter((m) => m.problems || m.long); const fixes = new Map(); const unread = []
  await Promise.all(batches(marked, 5000, 40).map(async (list) => {
    let answer
    try { answer = await askTwice(JUDGE, settlePrompt(tag, list, glossary, keepEnglish), hasAll(list)) } catch (e) { unread.push(...list.map((m) => ({ ...m, problems: [`no second look: ${e.message}`] }))); return }
    for (const m of list) {
      try {
        const better = fixIn(answer[m.id])
        if (!better) continue
        const fix = sameEdges(m.message, better)
        if (fix === m.translation) continue
        if (fix.trim() === m.message.trim()) throw new Error('its answer is the English text')
        const bad = checkTranslation(m.message, fix, tag, keepEnglish)
        if (bad.length) throw new Error(`its answer breaks the check: ${bad.join('; ')}: ${fix}`)
        fixes.set(m.id, fix)
      } catch (e) { unread.push({ ...m, problems: [e.message] }) }
    }
  }))
  const undecided = new Set(unread.map((m) => m.id))
  return {
    open: new Set(marked.filter((m) => m.problems && undecided.has(m.id)).map((m) => m.id)),
    good: good.map((m) => (fixes.has(m.id) ? { ...m, translation: fixes.get(m.id), long: tooLong(m.message, fixes.get(m.id)) } : m)),
    looked: marked.length, fixed: marked.filter((m) => fixes.has(m.id)).map((m) => ({ ...m, was: m.translation, translation: fixes.get(m.id) })), unread,
  }
}

/** Only the terms that have no word yet: a word that is in use is changed by hand, with its texts. */
async function draftGlossary(tag) {
  const have = existsSync(glossaryFile(tag)) ? JSON.parse(readFileSync(glossaryFile(tag), 'utf8')) : {}
  const wanted = Object.fromEntries(Object.entries(terms).filter(([k]) => !have[k]))
  if (!Object.keys(wanted).length) { console.log(`${tag}: every term has a word`); return }
  const lacking = (answer) => Object.keys(wanted).filter((k) => typeof answer[k] !== 'string' || !answer[k].trim())
  const answer = await askTwice(MODEL, glossaryPrompt(tag, wanted, have, keepEnglish), (a) => !lacking(a).length)
  const missing = lacking(answer)
  if (missing.length) throw new Error(`${tag}: no word for ${missing}`)
  writeFileSync(glossaryFile(tag), `${JSON.stringify(Object.fromEntries(Object.keys(terms).map((k) => [k, have[k] ?? answer[k].trim()])), null, 2)}\n`)
  console.log(`${tag}: ${Object.keys(wanted).map((k) => `${k} = ${answer[k]}`).join(', ')}`)
}

async function translateLanguage(tag, source) {
  const mine = readTranslations(tag)
  const houseWords = () => {
    if (!existsSync(glossaryFile(tag))) throw new Error(`${tag}: no glossary yet. Run --glossary ${tag} and have it read`)
    const glossary = JSON.parse(readFileSync(glossaryFile(tag), 'utf8'))
    const missingTerms = Object.keys(terms).filter((k) => !glossary[k])
    if (missingTerms.length) throw new Error(`${tag}: the glossary has no word for ${missingTerms}`)
    return glossary
  }
  const write = (good) => {
    // Only messages the app still has: the translation of a removed one goes, a failed one is left out.
    // The file is read again: someone may have changed it in the hours this took, and their words stay.
    const now = readTranslations(tag); const changed = good.filter((m) => (now[m.id] ?? '') !== (mine[m.id] ?? ''))
    const byId = new Map(good.filter((m) => !changed.includes(m)).map((m) => [m.id, m.translation]))
    const added = Object.keys(now).filter((id) => !source[id] && !mine[id]) // new in the app since this run began
    writeTranslations(tag, Object.fromEntries([...Object.keys(source), ...added].map((id) => [id, byId.get(id) ?? now[id] ?? ''])))
    for (const m of changed) console.log(`  NOT WRITTEN, changed by someone else meanwhile: ${JSON.stringify(m.message)}`)
  }
  const report = ({ fixed, unread }) => {
    for (const m of fixed) console.log(`  fixed    ${JSON.stringify(m.message)}\n           ${JSON.stringify(m.was)} -> ${JSON.stringify(m.translation)}`)
    for (const m of unread) console.log(`  UNREAD   ${JSON.stringify(m.message)}\n           ${JSON.stringify(m.translation)}\n           ${m.problems.join('; ')}`)
  }
  if (SETTLE) {
    const marks = JSON.parse(readFileSync(path.join(SETTLE, `${tag}.json`), 'utf8'))
    const list = Object.entries(marks).filter(([id]) => source[id] && mine[id]).slice(0, LIMIT)
      .map(([id, mark]) => ({ id, message: source[id].message, origin: source[id].origin, comments: source[id].comments, translation: mine[id], long: tooLong(source[id].message, mine[id]), ...(mark ? { problems: [mark] } : {}) }))
    const r = await settle(tag, list, houseWords())
    if (OUT) { mkdirSync(OUT, { recursive: true }); writeFileSync(path.join(OUT, `${tag}-settled.json`), JSON.stringify({ tag, judge: JUDGE, fixed: r.fixed, unread: r.unread }, null, 1)) } else write(r.good)
    console.log(`${tag}: ${r.looked} looked at again, ${r.fixed.length} written better, ${r.unread.length} without a clear answer, ${r.good.filter((m) => m.long).length} still longer than the screens were tested for`)
    report(r)
    return r.unread.length === 0
  }
  if (READ) {
    const list = Object.entries(source).filter(([id]) => mine[id]).slice(0, LIMIT).map(([id, m]) => ({ id, message: m.message, origin: m.origin, comments: m.comments, translation: mine[id] }))
    const glossary = houseWords(); const fixed = []; const unread = []
    await Promise.all(batches(list, 7000, 120).map(async (part) => {
      try {
        const usable = (answer) => { try { readFixes(part, answer); return true } catch { return false } }
        const better = readFixes(part, await askTwice(JUDGE, readPrompt(tag, part, glossary, keepEnglish), usable)); const sound = []
        for (const m of better) {
          const bad = checkTranslation(m.message, m.translation, tag, keepEnglish)
          if (bad.length) unread.push({ ...m, translation: m.was, problems: [`its answer breaks the check: ${bad.join('; ')}: ${m.translation}`] })
          else sound.push(m)
        }
        // Its own words are read back like any others: an answer under the wrong id would pass the check.
        const marks = new Map((await drift(tag, sound)).map((m) => [m.id, m.problems]))
        const last = await settle(tag, sound.map((m) => ({ ...m, problems: marks.get(m.id) ?? (looksWrong(m.message, m.translation, keepEnglish) ? [looksWrong(m.message, m.translation, keepEnglish)] : undefined) })), glossary)
        fixed.push(...last.good.filter((m) => !last.open.has(m.id) && m.translation !== m.was))
        unread.push(...last.unread)
      } catch (e) { unread.push(...part.map((m) => ({ ...m, problems: [`not read: ${e.message}`] }))) }
    }))
    if (OUT) { mkdirSync(OUT, { recursive: true }); writeFileSync(path.join(OUT, `${tag}-read.json`), JSON.stringify({ tag, judge: JUDGE, fixed, unread }, null, 1)) } else write(fixed)
    console.log(`${tag}: ${list.length} read, ${fixed.length} written better, ${unread.length} without a usable answer, ${list.filter((m) => checkTranslation(m.message, fixed.find((f) => f.id === m.id)?.translation ?? m.translation, tag, keepEnglish).length).length} still break the check`)
    report({ fixed, unread })
    return unread.length === 0
  }
  const wanted = ONLY ? new Set(JSON.parse(readFileSync(ONLY, 'utf8'))) : null
  const todo = Object.entries(source).filter(([id]) => (wanted ? wanted.has(id) : OUT || !mine[id])).slice(0, LIMIT)
    .map(([id, m]) => ({ id, message: m.message, origin: m.origin, comments: m.comments }))
  if (DRY || !todo.length) { console.log(`${tag}: ${todo.length} to translate`); return true }
  const glossary = houseWords()
  const parts = await Promise.all(batches(todo).map((b) => translateBatch(tag, b, glossary).catch((e) => ({ good: [], failed: [], unasked: b.map((m) => ({ ...m, problems: [e.message] })), drifted: [], fixed: [], unread: [] }))))
  const good = parts.flatMap((p) => p.good); const failed = parts.flatMap((p) => p.failed); const drifted = parts.flatMap((p) => p.drifted)
  const fixed = parts.flatMap((p) => p.fixed); const unread = parts.flatMap((p) => p.unread); const unasked = parts.flatMap((p) => p.unasked ?? [])
  if (OUT) {
    mkdirSync(OUT, { recursive: true })
    writeFileSync(path.join(OUT, `${tag}-${MODEL.replace(/\W+/g, '-')}.json`), JSON.stringify({ tag, model: MODEL, back: BACK, good, failed, unasked, drifted, fixed, unread }, null, 1))
  } else write(good)
  console.log(`${tag}: ${good.length} translated, ${failed.length} refused by the check, ${unasked.length} not done because a request failed, ${drifted.length} read differently when translated back, ${fixed.length} written better by the last reader, ${unread.length} it gave no clear answer on (marked ones are not written), ${good.filter((m) => m.look && m.translation.trim() === m.message.trim()).length} kept in English, ${good.filter((m) => m.long).length} longer than the screens were tested for`)
  for (const why of new Set(unasked.map((m) => m.problems[0]))) console.log(`  not done ${unasked.filter((m) => m.problems[0] === why).length} texts: ${why}`)
  for (const m of good) if (m.look && m.translation.trim() === m.message.trim()) console.log(`  English  ${JSON.stringify(m.message)}`)
  for (const m of failed) console.log(`  refused  ${JSON.stringify(m.message)}\n           ${m.problems.join('; ')}`)
  report({ fixed, unread })
  return failed.length + unread.length + unasked.length === 0
}

const run = GLOSSARY
  ? tags.map((t) => draftGlossary(t).then(() => true))
  : await (async () => {
    const source = await collectMessages()
    return tags.map((t) => translateLanguage(t, source))
  })()
const results = await Promise.allSettled(run)
for (const r of results) if (r.status === 'rejected') console.error(r.reason.message)
process.exit(results.every((r) => r.status === 'fulfilled' && r.value) ? 0 : 1)
