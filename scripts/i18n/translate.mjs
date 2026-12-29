#!/usr/bin/env node
/**
 * P1945 A6: fills the catalogs. Sends only messages without a translation; an English text that changed is a new message.
 *
 *   node scripts/i18n/translate.mjs --glossary <tag>...    drafts the house terms of a language (once, then read by a person)
 *   node scripts/i18n/translate.mjs <tag>... | all         translates what is missing
 *     --limit N         at most N messages       --only <file>   ids from a JSON list
 *     --model M         the translating model    --back M        the model that translates back
 *     --dry             counts only              --out <dir>     writes JSON there, not to the catalogs (model comparison)
 *
 * One message: translate -> the program's check (message-check.mjs) -> back to English by another model that sees neither
 * the English nor the glossary -> compared. A failed check or a changed meaning is asked again once with the reason. What
 * still fails the check is left empty and shows English; what still reads differently is written and listed.
 * Texts go to Gemini through ~/.agents/bin/ask-model: they are the app's public interface, no one's data.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { LANGUAGES, SOURCE_LANGUAGE } from '../../src/i18n/languages.ts'
import { collectMessages, readTranslations, writeTranslations } from './catalogs.ts'
import { backPrompt, batches, comparePrompt, differsIn, judge, languageName, readAnswer, translatePrompt } from './translate-lib.mjs'

const here = path.dirname(fileURLToPath(import.meta.url))
const { terms, keepEnglish } = JSON.parse(readFileSync(path.join(here, 'glossary/terms.json'), 'utf8'))
const glossaryFile = (tag) => path.join(here, 'glossary', `${tag}.json`)

const args = process.argv.slice(2)
const option = (name, fallback) => { const i = args.indexOf(name); return i < 0 ? fallback : args.splice(i, 2)[1] }
const flag = (name) => { const i = args.indexOf(name); return i >= 0 && !!args.splice(i, 1) }
const MODEL = option('--model', 'gemini-4-carbon')
const BACK = option('--back', 'gemini-3.8-flash')
const LIMIT = Number(option('--limit', Infinity))
const ONLY = option('--only'); const OUT = option('--out')
const DRY = flag('--dry'); const GLOSSARY = flag('--glossary')
const known = LANGUAGES.map((l) => l.tag).filter((t) => t !== SOURCE_LANGUAGE)
const tags = args[0] === 'all' ? known : args
const wrong = tags.filter((t) => !known.includes(t))
if (!tags.length || wrong.length) { console.error(wrong.length ? `not a language of the app: ${wrong}` : 'name a language, or all'); process.exit(1) }
if (MODEL === BACK) { console.error('--back must be another model than --model'); process.exit(1) }

/** At most this many requests at once, over all languages. */
let free = 6; const queue = []
const slot = () => new Promise((go) => { if (free > 0) { free--; go() } else queue.push(go) })
const release = () => { const next = queue.shift(); if (next) next(); else free++ }

async function ask(model, prompt) {
  await slot()
  try {
    return await new Promise((resolve, reject) => {
      // 'openrouter:<id>' asks another vendor (a paid lane, cents); a bare name is a Gemini model.
      const other = model.startsWith('openrouter:')
      const p = spawn(path.join(homedir(), '.agents/bin/ask-model'), [other ? 'openrouter' : 'gemini', '--raw', '--model', model.replace(/^openrouter:/, ''), '--timeout', '300', '-'], { stdio: ['pipe', 'pipe', 'pipe'] })
      let out = ''; let err = ''
      p.stdout.on('data', (d) => { out += d }); p.stderr.on('data', (d) => { err += d })
      p.on('error', reject)
      p.on('close', (code) => {
        // Caught here: thrown inside an event handler, one garbled answer would end the whole run.
        try { if (code === 0) resolve(readable(out)); else throw new Error(`${model}: exit ${code}: ${(err || out).trim().slice(-300)}`) } catch (e) { reject(e) }
      })
      p.stdin.end(prompt)
    })
  } finally { release() }
}
const readable = (out) => readAnswer(out.replace(/^ASK-MODEL:.*\n/, ''))
const BUSY = /HTTP (429|502|503|529)\b/
const wait = (ms) => new Promise((go) => setTimeout(go, ms))
/**
 * A cut or garbled answer is asked for once more; a vendor that says "too many requests" is asked again after 15, 30, 60, 120
 * and 240 seconds. Anything else that fails stops the batch, not the run.
 */
async function askTwice(model, prompt) {
  for (let waits = 0, again = 1; ;) {
    try { return await ask(model, prompt) } catch (e) {
      if (BUSY.test(e.message) && waits < 5) await wait(15_000 * 2 ** waits++)
      else if (again-- <= 0) throw e
    }
  }
}

async function translateBatch(tag, items, glossary) {
  const first = judge(tag, items, await askTwice(MODEL, translatePrompt(tag, items, glossary, keepEnglish)), keepEnglish)
  let { good } = first; let failed = []
  const retry = async (list) => {
    if (!list.length) return []
    const r = judge(tag, list, await askTwice(MODEL, translatePrompt(tag, list, glossary, keepEnglish)), keepEnglish)
    failed.push(...r.again)
    return r.good
  }
  good.push(...(await retry(first.again)))
  const drift = async (list) => {
    if (!list.length) return []
    const back = await askTwice(BACK, backPrompt(tag, list))
    const withBack = list.map((m) => ({ ...m, back: back[m.id] ?? '' }))
    const differs = await askTwice(BACK, comparePrompt(withBack))
    return withBack.filter((m) => differsIn(differs[m.id])).map((m) => ({ ...m, problems: [`read back, it says "${m.back}": ${differsIn(differs[m.id])}`] }))
  }
  let drifted = await drift(good)
  if (drifted.length) {
    const better = await retry(drifted.map((m) => ({ ...m, last: m.translation })))
    const still = new Map((await drift(better)).map((m) => [m.id, m]))
    // A second answer that breaks the check leaves the first one, which passed it.
    failed = failed.filter((f) => !drifted.some((d) => d.id === f.id))
    const byId = new Map(better.map((m) => [m.id, m]))
    good = good.map((m) => byId.get(m.id) ?? m)
    drifted = drifted.filter((d) => !byId.has(d.id) || still.has(d.id)).map((d) => still.get(d.id) ?? d)
  }
  return { good, failed, drifted }
}

async function draftGlossary(tag) {
  const answer = await askTwice(MODEL, `Choose the ${languageName(tag)} (${tag}) words for the house terms of ClarityPledge, an app where two people check that they understood each other. For each term give the one word or short phrase that native speakers will read in the meaning described, in dictionary form, plain and everyday, one that fits on a button. Terms that mean different things must get different words. Answer with one JSON object and nothing else: {"<term>": "<word>", ...}, one entry for every term.\n\n${JSON.stringify(terms, null, 1)}`)
  const missing = Object.keys(terms).filter((k) => typeof answer[k] !== 'string' || !answer[k].trim())
  if (missing.length) throw new Error(`${tag}: no word for ${missing}`)
  writeFileSync(glossaryFile(tag), `${JSON.stringify(Object.fromEntries(Object.keys(terms).map((k) => [k, answer[k].trim()])), null, 2)}\n`)
  console.log(`${tag}: ${Object.keys(terms).map((k) => `${k} = ${answer[k]}`).join(', ')}`)
}

async function translateLanguage(tag, source) {
  const mine = readTranslations(tag)
  const wanted = ONLY ? new Set(JSON.parse(readFileSync(ONLY, 'utf8'))) : null
  const todo = Object.entries(source).filter(([id]) => (wanted ? wanted.has(id) : OUT || !mine[id])).slice(0, LIMIT)
    .map(([id, m]) => ({ id, message: m.message, origin: m.origin, comments: m.comments }))
  if (DRY || !todo.length) { console.log(`${tag}: ${todo.length} to translate`); return true }
  if (!existsSync(glossaryFile(tag))) throw new Error(`${tag}: no glossary yet. Run --glossary ${tag} and have it read`)
  const glossary = JSON.parse(readFileSync(glossaryFile(tag), 'utf8'))
  const missingTerms = Object.keys(terms).filter((k) => !glossary[k])
  if (missingTerms.length) throw new Error(`${tag}: the glossary has no word for ${missingTerms}`)
  const parts = await Promise.all(batches(todo).map((b) => translateBatch(tag, b, glossary).catch((e) => ({ good: [], failed: b.map((m) => ({ ...m, problems: [e.message] })), drifted: [] }))))
  const good = parts.flatMap((p) => p.good); const failed = parts.flatMap((p) => p.failed); const drifted = parts.flatMap((p) => p.drifted)
  if (OUT) {
    mkdirSync(OUT, { recursive: true })
    writeFileSync(path.join(OUT, `${tag}-${MODEL.replace(/\W+/g, '-')}.json`), JSON.stringify({ tag, model: MODEL, back: BACK, good, failed, drifted }, null, 1))
  } else {
    // Only messages the app still has: the translation of a removed one goes, a failed one is left out.
    const byId = new Map(good.map((m) => [m.id, m.translation]))
    writeTranslations(tag, Object.fromEntries(Object.keys(source).map((id) => [id, byId.get(id) ?? mine[id] ?? ''])))
  }
  console.log(`${tag}: ${good.length} translated, ${failed.length} refused by the check, ${drifted.length} read differently when translated back, ${good.filter((m) => m.long).length} longer than the screens were tested for`)
  for (const m of failed) console.log(`  refused  ${JSON.stringify(m.message)}\n           ${m.problems.join('; ')}`)
  for (const m of drifted) console.log(`  differs  ${JSON.stringify(m.message)}\n           ${JSON.stringify(m.translation ?? m.last)}\n           ${m.problems.join('; ')}`)
  return failed.length === 0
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
