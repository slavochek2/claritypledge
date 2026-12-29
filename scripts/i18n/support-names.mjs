/**
 * P1945 Part C: takes the button and menu names the support guide uses out of the app's catalogs into the file the support agent
 * reads. Runs with `npm run i18n:push`; `--check` exits 1 when the file is not what the catalogs and the guide give now.
 */
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { LANGUAGES, SOURCE_LANGUAGE } from '../../src/i18n/languages.ts'
import { speaksOfPlans } from '../../supabase/functions/_shared/support-store-app.ts'
import { readTranslations, translationOf } from './catalogs.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const GENERATED = path.join(root, 'supabase/functions/_shared/support-names.generated.ts')
export const readGuide = () => readFileSync(path.join(root, 'docs/support-guide.md'), 'utf8')

/** Names the guide writes without quotation marks. Everything in quotation marks is found by itself. */
export const PLAIN_NAMES = ['Chats', 'Feed', 'Events', 'Artifacts', 'My Profile', 'Partners', 'Groups', 'Session History', 'Help', 'Usage', 'Settings', 'Log Out', 'Tools',
  'Stories', 'Points', 'Letters', 'Canvases', 'Accept', 'People']
/**
 * Every name in the guide that could be a button: what is in quotation marks, and PLAIN_NAMES. The names the store-app filter
 * matches are left out: it reads them in English (the spec's invariant), whatever a catalog says.
 */
export function guideNames(guide) {
  const quoted = [...guide.replace(/<!--[\s\S]*?-->/g, '').matchAll(/"([^"\n]{1,60})"/g)].map((m) => m[1].replace(/[.,:]$/, ''))
  return [...new Set([...PLAIN_NAMES, ...quoted])].filter((name) => !speaksOfPlans(name)).sort()
}

/** `read(tag)` gives a language's translations by message id. A quoted sentence that is no message of the app has none, and is left out. */
export function supportNamesFile(guide, read) {
  const names = guideNames(guide)
  const all = []
  for (const { tag } of LANGUAGES) {
    if (tag === SOURCE_LANGUAGE) continue
    const translations = read(tag)
    // a button may end in an arrow that the guide leaves out
    const own = names.map((name) => [name, translationOf(translations, name) ?? translationOf(translations, `${name} →`)?.replace(/\s*→$/, '')]).filter(([name, words]) => words && words !== name)
    if (own.length) all.push([tag, Object.fromEntries(own)])
  }
  // A text per language, as in support-guide.generated.ts: it is data, and the size rule for code would count every word as a line.
  const lines = all.map(([tag, own]) => `  ${JSON.stringify(tag)}: JSON.parse(${JSON.stringify(JSON.stringify(own))}),`).join('\n')
  return `// Made by \`npm run i18n:push\` from docs/support-guide.md and src/locales. Do not edit.\nexport const SUPPORT_NAMES: Record<string, Record<string, string>> = {${lines && `\n${lines}\n`}};\n`
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const made = supportNamesFile(readGuide(), readTranslations)
  if (!process.argv.includes('--check')) writeFileSync(GENERATED, made)
  else if (readFileSync(GENERATED, 'utf8') !== made) {
    console.error('The button names of the support agent are not those of the catalogs. Run: npm run i18n:push')
    process.exit(1)
  }
}
