/**
 * P1910: the app (Java) and the page (TypeScript) meet only through names. A rename on one side would leave both green and
 * the window simply never opening, so each name is read from both real files here.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(resolve(process.cwd(), p), 'utf8');
const JAVA = 'android/app/android/app/src/main/java/com/claritypledge/app';
const plugin = read(`${JAVA}/StoreShellPlugin.java`);
const page = read('src/lib/store-app-call-view.ts');
const manifest = read('android/app/android/app/src/main/AndroidManifest.xml');

describe('the names the app and the page share', () => {
  it.each(['setCallFloat', 'setStatusBar'])('the page asks %s, and the app has it as a request', (name) => {
    expect(page).toContain(`shell()?.${name}?.(`);
    expect(plugin).toMatch(new RegExp(`@PluginMethod\\s+public void ${name}\\(PluginCall call\\) \\{\\s+whenTrusted\\(call,`));
  });

  it.each(['callFloating', 'callBack'])('the app tells %s, and the page listens for it', (name) => {
    expect(plugin).toContain(`notifyListeners("${name}"`);
    expect(page).toContain(`listen('${name}'`);
  });

  it.each(['on', 'wide'])('setCallFloat reads "%s" as the page writes it', (key) => {
    expect(plugin).toContain(`call.getBoolean("${key}", false)`);
    expect(read('src/lib/store-app-calls.ts')).toMatch(new RegExp(`setCallFloat\\?: \\(o: \\{[^}]*\\b${key}: boolean`));
  });

  it('setStatusBar reads "hidden" as the page writes it', () => {
    expect(plugin).toContain('call.getBoolean("hidden", false)');
    expect(read('src/lib/store-app-calls.ts')).toMatch(/setStatusBar\?: \(o: \{[^}]*\bhidden: boolean/);
  });

  it('the main screen may be made small, and is not started anew when it is', () => {
    const main = manifest.slice(manifest.indexOf('android:name=".MainActivity"') - 400, manifest.indexOf('<intent-filter>'));
    expect(main).toContain('android:supportsPictureInPicture="true"');
    for (const change of ['screenSize', 'smallestScreenSize', 'screenLayout', 'orientation']) expect(main).toContain(change);
  });
});
