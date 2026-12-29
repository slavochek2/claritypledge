#!/usr/bin/env node
/**
 * P1945 A5: a sentence the server writes for people must be one the app can say in the reader's language.
 *
 *   node scripts/i18n/server-check.mjs            the lines added in the index (the commit check runs this)
 *   node scripts/i18n/server-check.mjs --all      every line, to see what is there
 *
 * Looks at `error:` and `message:` in supabase/functions and at RAISE EXCEPTION in supabase/migrations. A code ('NO_EMAIL') or a
 * note for developers ('calls: not open') passes: the app shows its own words for those. A sentence ('This letter is closed.')
 * must be in SENTENCES of src/i18n/shown-error.ts; elsewhere than in English the app would replace it with a general one.
 * Only a sentence the server did not have yet is refused: a migration that writes a function again repeats its old ones.
 * A sentence nobody is shown: `i18n-ignore: <why>` in a comment on its line or the line above.
 * Exit 0: nothing found. Exit 1: findings. Exit 2: the check itself could not run.
 */
import { execFileSync } from 'node:child_process'
import { globSync, readFileSync, realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const FUNCTIONS = /^supabase\/functions\/.*(?<!\.test|\.generated)\.ts$/
const MIGRATIONS = /^supabase\/migrations\/.*\.sql$/
const SAID = new Set(['error', 'message'])

/** Written for people: starts with a capital and has three words, or ends as a sentence does. "P1945: ..." is a migration's own guard. */
export const isSentence = (text) => !/^P\d+\b/.test(text) && (/^[“"(]?\p{Lu}[\p{L}'’]*,?(\s+\S+){2,}/u.test(text) || (/\s/.test(text) && /\p{L}{2}[.!?…]$/u.test(text)))

/** The sentences the app knows, read from its list. */
export function knownSentences(source) {
  const found = [...source.slice(source.indexOf('export const SENTENCES')).matchAll(/^\s*msg`([^`]+)`,$/gm)].map((m) => m[1])
  if (!found.length) throw new Error('no sentences found in src/i18n/shown-error.ts')
  return new Set(found)
}

function inFunction(file, source) {
  const out = []
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const texts = (n) => {
    if (ts.isStringLiteralLike(n)) return [[n, n.text, n.getText(sf).slice(1, -1)]]
    if (ts.isTemplateExpression(n)) {
      const pieces = [n.head, ...n.templateSpans.map((s) => s.literal)]
      return [[n, pieces.map((x) => x.text).join('…'), pieces.map((x) => x.rawText ?? x.text).sort((a, b) => b.length - a.length)[0]]]
    }
    if (ts.isConditionalExpression(n)) return [...texts(n.whenTrue), ...texts(n.whenFalse)]
    if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n)) return texts(n.expression)
    if (ts.isBinaryExpression(n)) return [...texts(n.left), ...texts(n.right)]
    return []
  }
  const visit = (n) => {
    if (ts.isCallExpression(n) && /^console\./.test(n.expression.getText(sf))) return
    if (ts.isPropertyAssignment(n) && SAID.has(n.name.text)) for (const [at, text, written] of texts(n.initializer)) {
      const [from, to] = [at.getStart(sf), at.getEnd()].map((p) => sf.getLineAndCharacterOfPosition(p).line + 1)
      out.push({ file, from, to, text: text.trim(), written })
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return out
}

function inMigration(file, source) {
  const lineAt = (i) => source.slice(0, i).split('\n').length
  return [...source.matchAll(/RAISE\s+EXCEPTION\s+'((?:[^']|'')*)'/gi)].filter((m) => !/^\s*--/.test(source.slice(source.lastIndexOf('\n', m.index) + 1, m.index)))
    .map((m) => ({ file, from: lineAt(m.index), to: lineAt(m.index + m[0].length), text: m[1].replaceAll("''", "'").trim(), written: m[1] }))
}

/** `added(line)` says whether the change adds that line. */
export function serverFindings(file, source, known, added = () => true) {
  const lines = source.split('\n')
  return (MIGRATIONS.test(file) ? inMigration : inFunction)(file, source).filter((f) => {
    if (!isSentence(f.text) || known.has(f.text)) return false
    if ([lines[f.from - 2], ...lines.slice(f.from - 1, f.to)].some((l) => /(\/\/|--).*i18n-ignore: \S/.test(l ?? ''))) return false
    for (let l = f.from; l <= f.to; l++) if (added(l)) return true
    return false
  })
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 })

/** The server said this before the change: `git grep` finds it in the last commit. */
export function saidBefore({ written }) {
  try {
    git('grep', '-qF', '-e', written, 'HEAD', '--', 'supabase/functions', 'supabase/migrations')
    return true
  } catch (e) {
    if (e.status === 1) return false
    throw e
  }
}

/** The new lines of each file in the index: `Map { file => Set of line numbers }`. */
export function addedLines(diff) {
  const files = new Map(); let lines
  for (const l of diff.split('\n')) {
    const file = /^\+\+\+ b\/(.+?)\t?$/.exec(l)
    if (file) files.set(file[1], (lines = new Set()))
    const at = /^@@ -\S+ \+(\d+)(?:,(\d+))? @@/.exec(l)
    if (at) for (let i = 0; i < Number(at[2] ?? 1); i++) lines.add(Number(at[1]) + i)
  }
  return files
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    const all = process.argv.includes('--all')
    const inScope = (f) => FUNCTIONS.test(f) || MIGRATIONS.test(f)
    const changed = all ? null : addedLines(git('-c', 'core.quotePath=false', 'diff', '--cached', '-U0', '--no-ext-diff', '--no-color', '--src-prefix=a/', '--dst-prefix=b/', '--diff-filter=d', '--', 'supabase/functions', 'supabase/migrations'))
    const files = (all ? globSync('supabase/{functions,migrations}/**/*.{ts,sql}') : [...changed.keys()]).filter(inScope)
    const known = knownSentences(all ? readFileSync('src/i18n/shown-error.ts', 'utf8') : git('show', ':src/i18n/shown-error.ts'))
    const found = files.flatMap((f) => serverFindings(f, all ? readFileSync(f, 'utf8') : git('show', `:${f}`), known, all ? undefined : (l) => changed.get(f).has(l)))
      .filter((f) => all || !saidBefore(f))
    for (const f of found) console.log(`  ${f.file}:${f.from}  ${f.text}`)
    if (found.length) console.log('Sentences the app cannot say in another language. Send a code instead, or add the sentence to SENTENCES in src/i18n/shown-error.ts.')
    console.log(`server words: ${files.length} files, ${found.length} finding${found.length === 1 ? '' : 's'}`)
    process.exit(found.length ? 1 : 0)
  } catch (e) {
    console.error(`the check of the server's words could not run: ${e.stack ?? e}`)
    process.exit(2)
  }
}
