/**
 * P1945 A5: a push waits until every language says everything the app says.
 *
 *   node scripts/i18n/push-gate.mjs <commit>     (scripts/pre-push-checks.sh runs this; from the repository's root)
 *
 * Reads the pushed commit, not this checkout. Refuses when a language misses a message, holds one that is blank or lost its name or
 * number (message-check.mjs, the same rules the translation script applies), still holds one the app no longer has,
 * or when the words of push notifications, of support's button names or of the Android app are not those of the catalogs. While the language switch is
 * hidden (LANGUAGES_LIVE = false) nobody sees a gap, so nothing is checked; nor is anything in a commit that takes the feature back.
 *
 * An urgent fix may go out before its translation: I18N_ENGLISH_ONLY="<why>" in front of the push. The new words then show in
 * English in every language until the next push, which is refused again.
 *
 * Exit 0: complete, hidden, or let through with a reason. Exit 1: something is missing. Exit 2: the check could not run.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** Per language: the messages without a translation, those whose translation may not be shown, and those the app no longer has. */
export function gaps(collected, catalogs, problemsOf) {
  const ids = Object.keys(collected)
  if (ids.length < 1000 && !process.env.I18N_CHECK_SMALL) throw new Error(`only ${ids.length} messages found in the source`)
  return Object.entries(catalogs).map(([tag, catalog]) => ({
    tag,
    missing: ids.filter((id) => !catalog[id]).map((id) => collected[id].message),
    broken: ids.filter((id) => catalog[id]).flatMap((id) => {
      const problems = problemsOf(collected[id].message, catalog[id], tag)
      return problems.length ? [`"${catalog[id]}": ${problems.join('; ')}`] : []
    }),
    obsolete: Object.keys(catalog).filter((id) => !collected[id]),
  })).filter((g) => g.missing.length || g.broken.length || g.obsolete.length)
}

export function report(found) {
  return found.map(({ tag, missing, broken, obsolete }) => [
    `  ${tag}: ${missing.length} not translated, ${broken.length ? `${broken.length} wrong, ` : ''}${obsolete.length} no longer used`,
    ...broken.slice(0, 3).map((b) => `      ${b}`),
    ...missing.slice(0, 3).map((m) => `      "${m.length > 90 ? `${m.slice(0, 90)}...` : m}"`),
  ].join('\n')).join('\n')
}

/** Runs inside the exported commit. pre-push-checks.sh starts this file alone, so nothing beside it is imported at the top. */
async function inTree() {
  const { checkTranslation } = await import(pathToFileURL(path.resolve('scripts/i18n/message-check.mjs')))
  const { collectMessages, readTranslations } = await import(pathToFileURL(path.resolve('scripts/i18n/catalogs.ts')))
  const { LANGUAGES, SOURCE_LANGUAGE } = await import(pathToFileURL(path.resolve('src/i18n/languages.ts')))
  const collected = await collectMessages()
  const catalogs = {}
  for (const { tag } of LANGUAGES) if (tag !== SOURCE_LANGUAGE) catalogs[tag] = readTranslations(tag)
  const { keepEnglish } = JSON.parse(readFileSync('scripts/i18n/glossary/terms.json', 'utf8'))
  const found = gaps(collected, catalogs, (english, translation, tag) => checkTranslation(english, translation, tag, keepEnglish))
  if (found.length) console.log(report(found))
  const words = ['push-words.mjs', 'support-names.mjs', 'android-strings.mjs'].map((s) => spawnSync('node', [`scripts/i18n/${s}`, '--check'], { stdio: 'inherit' }).status)
  process.exit(words.some((s) => s !== 0 && s !== 1) ? 2 : found.length || words.includes(1) ? 1 : 0)
}

function main(sha) {
  if (!sha) throw new Error('which commit? push-gate.mjs <commit>')
  const show = (file) => execFileSync('git', ['show', `${sha}:${file}`], { encoding: 'utf8', maxBuffer: 1 << 28 })
  // A push that takes the whole feature back must not be held by it. One that lost a part of it is refused, hidden or not.
  const parts = ['src/i18n', 'src/locales', 'scripts/i18n']
  const lost = parts.filter((p) => !execFileSync('git', ['ls-tree', '-r', '--name-only', sha, '--', p], { encoding: 'utf8' }))
  if (lost.length === parts.length) { console.log('Translations: this commit has no languages, not checked'); return 0 }
  if (lost.length) throw new Error(`${lost.join(' and ')} missing from the commit`)
  const live = /^export const LANGUAGES_LIVE = (true|false);$/m.exec(show('src/i18n/language-store.ts'))?.[1]
  if (!live) throw new Error('LANGUAGES_LIVE not found in src/i18n/language-store.ts')
  if (live === 'false') { console.log('Translations: the languages are still hidden, not checked'); return 0 }
  const dir = mkdtempSync(path.join(tmpdir(), 'i18n-push-gate-'))
  try {
    const wanted = ['src', 'scripts/i18n', 'supabase/functions/_shared', 'docs/support-guide.md', 'android/app/android/app/src/main/res', 'package.json', 'tsconfig.json', 'tsconfig.app.json']
      .filter((p) => execFileSync('git', ['ls-tree', '-d', '-r', '-t', '--name-only', sha, '--', p], { encoding: 'utf8' }) || execFileSync('git', ['ls-tree', '--name-only', sha, '--', p], { encoding: 'utf8' }))
    writeFileSync(path.join(dir, 'tree.tar'), execFileSync('git', ['archive', sha, '--', ...wanted], { maxBuffer: 1 << 30 }))
    const tree = path.join(dir, 'tree')
    mkdirSync(tree)
    execFileSync('tar', ['-xf', path.join(dir, 'tree.tar'), '-C', tree])
    symlinkSync(realpathSync('node_modules'), path.join(tree, 'node_modules'))
    const status = spawnSync('node', ['scripts/i18n/push-gate.mjs', '--in-tree'], { cwd: tree, stdio: 'inherit' }).status ?? 2
    if (status === 0) console.log('Translations: complete')
    if (status !== 1) return status
    const why = (process.env.I18N_ENGLISH_ONLY ?? '').trim()
    if (why) { console.log(`Translations: the words above go out in English (${why}). The next push is refused until they are translated.`); return 0 }
    console.log('Translate them: node scripts/i18n/translate.mjs all, npm run i18n:push, npm run i18n:android. Then commit.')
    console.log('An urgent fix may go first: I18N_ENGLISH_ONLY="<why>" in front of the push.')
    return 1
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  try {
    if (process.argv[2] === '--in-tree') await inTree()
    else process.exitCode = main(process.argv[2])
  } catch (e) {
    console.error(`the check of the translations could not run: ${e.stack ?? e}`)
    process.exitCode = 2
  }
}
