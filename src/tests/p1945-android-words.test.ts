/** P1945 A10: the Android app's own words: the resources, the catalogs and the Java that reads them agree. */
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { generateMessageId } from '@lingui/message-utils/generateMessageId';
import { describe, expect, it, vi } from 'vitest';
import { ANDROID_MESSAGES } from '@/i18n/android-messages';
import { LANGUAGES } from '@/i18n/languages';
import { tellAppLanguage } from '@/lib/store-app-calls';
// @ts-expect-error plain .mjs without types
import { androidFiles, english, readStrings } from '../../scripts/i18n/android-strings.mjs';

const APP = 'android/app/android/app';
const JAVA = `${APP}/src/main/java/com/claritypledge/app`;
const java = (name: string) => readFileSync(`${JAVA}/${name}`, 'utf8');

describe('P1945 the words of the Android app', () => {
  it('the messages for translators are the English the app shows', () => {
    expect(Object.fromEntries(Object.entries(ANDROID_MESSAGES).map(([k, m]) => [k, m.message]))).toEqual(english());
  });

  it('every word is read in the language of the page, none past it', () => {
    const files = readdirSync(JAVA).filter((f) => f !== 'Words.java');
    const past = files.filter((f) => /getString\(\s*(R\.string|\w+ \? R\.string|[\w.]+ \? R\.string|label)|setText\(R\.string|getText\(R\./.test(java(f)));
    expect(past).toEqual([]);
    expect(files.filter((f) => java(f).includes('Words.of(')).length).toBeGreaterThanOrEqual(8);
    // The words of the Retry screen stand in its layout; each is written again before it is shown.
    const layout = readFileSync(`${APP}/src/main/res/layout/unreachable.xml`, 'utf8');
    for (const [, name] of layout.matchAll(/@string\/(\w+)/g)) expect(java('MainActivity.java')).toContain(`Words.of(this, R.string.${name})`);
  });

  it('a caller without a name is "Someone" in the language of the phone, wherever the name is shown', () => {
    expect(java('Words.java')).toMatch(/String caller\(Context c, String name\) \{\s*return name == null \|\| name\.trim\(\)\.isEmpty\(\) \? of\(c, R\.string\.someone\)/);
    for (const f of readdirSync(JAVA).filter((n) => n !== 'Words.java')) {
      expect(java(f), f).not.toContain('"Someone"');
      const shown = [...java(f).matchAll(/.*\b(?:r|ring)\.caller\b.*/g)].map(([line]) => line);
      expect(shown.filter((line) => !line.includes('Words.caller(')), f).toEqual([]);
    }
  });

  it('a text without a place for a value is not read as a format: a percent sign in it would stop the app', () => {
    expect(java('Words.java')).toMatch(/values\.length == 0 \? \w+\.getString\(id\) : \w+\.getString\(id, values\)/);
  });

  it('the store build carries every language, not only those of the phone', () => {
    expect(readFileSync(`${APP}/build.gradle`, 'utf8')).toMatch(/bundle \{\s*language \{\s*enableSplit = false/);
  });

  it("takes every language of the app: the same pattern as the Java's", () => {
    const pattern = /TAG = Pattern\.compile\("([^"]+)"\)/.exec(java('Words.java'))?.[1] ?? 'none';
    for (const { tag } of LANGUAGES) expect(tag).toMatch(new RegExp(`^(?:${pattern})$`));
  });

  it('has the files the switch asks for: none while the languages are off (else: npm run i18n:android)', () => {
    expect(spawnSync('node', ['scripts/i18n/android-strings.mjs', '--check'], { encoding: 'utf8' })).toMatchObject({ status: 0, stderr: '' });
  });

  it('writes a language as Android reads it, and leaves out what has no translation', () => {
    const read = (tag: string) => (tag === 'fr' ? {
      [generateMessageId('Accept')]: "D'accord & oui",
      [generateMessageId('Missed call from {name}')]: '100% raté : {name}',
      [generateMessageId('Decline')]: '',
    } : {});
    const files = androidFiles(read);
    expect(Object.keys(files)).toEqual(['values-fr']);
    expect(files['values-fr']).toContain(`<string name="accept">D\\'accord &amp; oui</string>`);
    expect(files['values-fr']).toContain('<string name="missed_from">100%% raté : %1$s</string>');
    expect(files['values-fr']).not.toContain('decline');
    expect(readStrings(files['values-fr']).accept).toBe("D'accord & oui");
    expect(() => androidFiles(() => ({ [generateMessageId('Missed call from {name}')]: 'Appel raté' }))).toThrow('placeholders');
  });

  it('the page tells the app its language, and an older app without the call is left alone', async () => {
    const setLanguage = vi.fn(async () => undefined);
    const w = window as unknown as { Capacitor?: unknown };
    w.Capacitor = { isNativePlatform: () => true, Plugins: { StoreShell: { setLanguage } } };
    await tellAppLanguage('ru');
    expect(setLanguage).toHaveBeenCalledWith({ tag: 'ru' });
    expect(java('StoreShellPlugin.java')).toMatch(/public void setLanguage\(PluginCall call\)[\s\S]{0,120}call\.getString\("tag"\)/);
    w.Capacitor = { isNativePlatform: () => true, Plugins: { StoreShell: {} } };
    await expect(tellAppLanguage('ru')).resolves.toBeUndefined();
    delete w.Capacitor;
    sessionStorage.clear();
  });
});
