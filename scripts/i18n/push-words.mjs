/**
 * P1945 D12: takes the words of push notifications out of the app's catalogs into the file the server reads.
 *   npm run i18n:push            writes supabase/functions/_shared/push-words.generated.ts
 *   npm run i18n:push -- --check exits 1 when that file is not what the catalogs give now
 */
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { LANGUAGES, SOURCE_LANGUAGE } from '../../src/i18n/languages.ts'
import { PUSH_ENGLISH } from '../../supabase/functions/_shared/push-words.ts'
import { readTranslations, translationOf } from './catalogs.ts'

const here = path.dirname(fileURLToPath(import.meta.url))
export const GENERATED = path.resolve(here, '../../supabase/functions/_shared/push-words.generated.ts')
const holes = (s) => (s.match(/\{\w+\}/g) ?? []).sort().join()

/** `read(tag)` gives a language's translations by message id. */
export function pushWordsFile(read) {
  const all = {}
  for (const { tag } of LANGUAGES) {
    if (tag === SOURCE_LANGUAGE) continue
    const translations = read(tag)
    const words = {}
    for (const [key, english] of Object.entries(PUSH_ENGLISH)) {
      const translation = translationOf(translations, english)
      if (!translation) continue
      // Only plain holes: the server fills them by name and knows no plural forms.
      if (holes(translation) !== holes(english) || /\{\w+,/.test(translation)) throw new Error(`${tag}: ${key} has other placeholders than the English: ${translation}`)
      words[key] = translation
    }
    if (Object.keys(words).length) all[tag] = words
  }
  return `// Made by \`npm run i18n:push\` from src/locales. Do not edit.\nexport const PUSH_TRANSLATIONS: Record<string, Record<string, string>> = ${JSON.stringify(all, null, 2)};\n`
}

// Real paths: through a symlink the two differ, and the command would do nothing and exit 0.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const made = pushWordsFile(readTranslations)
  if (!process.argv.includes('--check')) writeFileSync(GENERATED, made)
  else if (readFileSync(GENERATED, 'utf8') !== made) {
    console.error('The words of push notifications are not those of the catalogs. Run: npm run i18n:push')
    process.exit(1)
  }
}
