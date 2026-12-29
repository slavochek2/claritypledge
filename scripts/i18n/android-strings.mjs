/**
 * P1945 A10: writes the Android app's words in every language from the app's catalogs.
 *   npm run i18n:android            writes res/values-<language>/strings.xml for each language that has them
 *   npm run i18n:android -- --check exits 1 when those files are not what the catalogs give now
 * While the languages are switched off (LANGUAGES_LIVE) there are no such files: Android goes by the phone's language and does
 * not know our switch, so a German phone would show German call buttons in an English app.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, rmdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { LANGUAGES, SOURCE_LANGUAGE } from '../../src/i18n/languages.ts'
import { readTranslations, translationOf } from './catalogs.ts'

const SWITCH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/i18n/language-store.ts')
export const RES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../android/app/android/app/src/main/res')
/** Names and addresses, the same in every language. */
export const NOT_TRANSLATED = ['app_name', 'title_activity_main', 'package_name', 'custom_url_scheme', 'call_brand']

const fromXml = (s) => s.replace(/%1\$s/g, '{name}').replace(/\\(['"@?\\])/g, '$1').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
const toXml = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\\/g, '\\\\').replace(/(['"])/g, '\\$1').replace(/^([@?])/, '\\$1').replace(/%/g, '%%').replace(/\{name\}/g, '%1$s')

/** The English, by name: `{ accept: 'Accept', missed_from: 'Missed call from {name}' }`. */
export const readStrings = (xml) => Object.fromEntries([...xml.matchAll(/<string name="(\w+)">([^<]*)<\/string>/g)].map(([, name, text]) => [name, fromXml(text)]))
export const english = () => Object.fromEntries(Object.entries(readStrings(readFileSync(path.join(RES, 'values/strings.xml'), 'utf8'))).filter(([name]) => !NOT_TRANSLATED.includes(name)))

/** One language's file, or null when none of the words has a translation. A word without one is left out: Android then shows the English. */
export function stringsFile(tag, words, translations) {
  const lines = []
  for (const [name, text] of Object.entries(words)) {
    const translation = translationOf(translations, text)
    if (!translation) continue
    const holes = (s) => (s.match(/\{[^}]*\}?/g) ?? []).join()
    if (holes(translation) !== holes(text)) throw new Error(`${tag}: ${name} has other placeholders than the English: ${translation}`)
    // A text without a placeholder is not a format: Android shows its percent sign as written.
    const xml = toXml(translation)
    lines.push(`    <string name="${name}">${text.includes('{name}') ? xml : xml.replace(/%%/g, '%')}</string>`)
  }
  if (!lines.length) return null
  return `<?xml version='1.0' encoding='utf-8'?>\n<!-- Made by \`npm run i18n:android\` from src/locales. Do not edit. -->\n<resources>\n${lines.join('\n')}\n</resources>\n`
}

/** Every file there should be: `{ 'values-ru': '<xml>' }`. */
export function androidFiles(read, words = english()) {
  const files = {}
  for (const { tag, androidFolder } of LANGUAGES) {
    if (tag === SOURCE_LANGUAGE) continue
    const xml = stringsFile(tag, words, read(tag))
    if (xml) files[androidFolder] = xml
  }
  return files
}

// Real paths: through a symlink the two differ, and the command would do nothing and exit 0.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const live = /^export const LANGUAGES_LIVE = (true|false);$/m.exec(readFileSync(SWITCH, 'utf8'))?.[1]
  if (!live) throw new Error('LANGUAGES_LIVE not found in src/i18n/language-store.ts')
  const files = live === 'true' ? androidFiles(readTranslations) : {}
  const file = (folder) => path.join(RES, folder, 'strings.xml')
  const there = readdirSync(RES).filter((d) => d.startsWith('values-') && existsSync(file(d)) && readFileSync(file(d), 'utf8').includes('npm run i18n:android'))
  const stale = there.filter((d) => !files[d])
  const wrong = Object.entries(files).filter(([d, xml]) => !existsSync(file(d)) || readFileSync(file(d), 'utf8') !== xml)
  if (process.argv.includes('--check')) {
    if (stale.length || wrong.length) {
      console.error(`The Android app's words are not those of the catalogs (${[...stale, ...wrong.map(([d]) => d)].join(', ')}). Run: npm run i18n:android`)
      process.exit(1)
    }
  } else {
    for (const d of stale) { rmSync(file(d)); if (!readdirSync(path.join(RES, d)).length) rmdirSync(path.join(RES, d)) }
    for (const [d, xml] of wrong) { mkdirSync(path.join(RES, d), { recursive: true }); writeFileSync(file(d), xml) }
    console.log(live === 'true' ? `Android: ${Object.keys(files).length} languages` : 'Android: English only, the languages are switched off')
  }
}
