#!/usr/bin/env node
/**
 * P1945 A5: refuses words people read that do not go through the translation system.
 *
 *   node scripts/i18n/check.mjs                 every file production reaches
 *   node scripts/i18n/check.mjs <file>...       those files (the commit check passes the staged ones)
 *   node scripts/i18n/check.mjs --count         only the totals per kind
 *
 * While the app is moved over folder by folder, scripts/i18n/pending.txt lists the folders and files not done yet; a file
 * under one of them is not checked. A line leaves that list when its folder is wrapped, and the list ends empty.
 * Exit 0: nothing found. Exit 1: findings. Exit 2: the check itself could not run.
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { analyse, isInScope } from './analyse.mjs'
import { reachable } from './reach.mjs'

const HELP = {
  text: 'Not translated. Between tags: <Trans>...</Trans>. In code: t`...` from @lingui/core/macro.',
  locale: "A fixed locale. Use uiLocale() from '@/i18n/format' (MACHINE_LOCALE when a program reads the result).",
  quote: "A ' right before a value hides it: the reader sees its name in braces. Write two: ''{name}''.",
  frozen: 'Read once at import, so it stays in the first language. Use copyOf / follow from @/i18n/copy.',
  subscribe: "Add useLanguage() from '@/i18n/use-language' at the top of the component.",
  selector: 'Found by its English words. Put a data- attribute on the element and look for that.',
  value: 'Translated words used as a value: this works in English only. Compare or look up an id or a code, and find its words when showing it. For a sentence kept in state: isSameLine() from @/i18n/copy. An error of the browser or of our own is compared in English, as it is thrown.',
  memo: 'const language = useLanguage(), and list `language` in the dependencies.',
}

export function pendingList(root) {
  const file = path.join(root, 'scripts/i18n/pending.txt')
  if (!existsSync(file)) return []
  return readFileSync(file, 'utf8').split('\n').map((l) => l.replace(/#.*/, '').trim()).filter(Boolean)
}
/** `a/b/` is everything below a/b, `a/b/*` only the files directly in it, anything else one file. */
export const isPending = (rel, list) =>
  list.some((p) => (p.endsWith('/*') ? path.dirname(rel) === p.slice(0, -2) : p.endsWith('/') ? rel.startsWith(p) : rel === p))

export function check(root, only) {
  const pending = pendingList(root)
  const live = reachable(root)
  // Fewer than this means the walk broke, not that the app shrank: a check that looks at nothing must not pass.
  if (live.size < 200 && !process.env.I18N_CHECK_SMALL) throw new Error(`only ${live.size} files reached from src/main.tsx`)
  const { files, findings } = analyse(root, only)
  const counted = (f) => live.has(f) && !isPending(f, pending)
  return { checked: files.filter(counted).length, findings: findings.filter((f) => f.kind !== 'error' && counted(f.file)) }
}

// Real paths: through a symlink the two differ, and the command would do nothing and exit 0.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const args = process.argv.slice(2)
  const named = args.filter((a) => !a.startsWith('--')).map((a) => path.relative(process.cwd(), path.resolve(a)))
  const wanted = named.filter(isInScope)
  if (named.length && !wanted.length) process.exit(0) // nothing staged that people read
  let result
  try {
    result = check(process.cwd(), named.length ? new Set(wanted) : undefined)
  } catch (e) {
    console.error(`i18n check could not run: ${e.stack ?? e}`)
    process.exit(2)
  }
  const { checked, findings } = result
  const byKind = Map.groupBy(findings, (f) => f.kind)
  for (const [kind, list] of byKind) {
    console.log(`\n${kind}: ${list.length}. ${HELP[kind]}`)
    if (!args.includes('--count')) for (const f of list) console.log(`  ${f.file}:${f.line}:${f.col}  ${f.text}`)
  }
  console.log(`\ni18n check: ${checked} files, ${findings.length} finding${findings.length === 1 ? '' : 's'}`)
  process.exit(findings.length ? 1 : 0)
}
