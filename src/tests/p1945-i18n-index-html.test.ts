// @vitest-environment jsdom
/** P1945 A4: the script in index.html picks the same language as the app and puts the loading screen in it. */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LANGUAGES } from '@/i18n/languages';
import { LANGUAGES_LIVE, LANGUAGE_KEY, PREVIEW_KEY, effectiveLanguage } from '@/i18n/language-store';

const html = readFileSync('index.html', 'utf8');
const block = /<!-- P1945-BEGIN[\s\S]*?<script>([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
const fill = /<script>\s*\/\/ P1945: the loading screen([\s\S]*?)<\/script>/.exec(html)?.[0].replace(/<\/?script>/g, '') ?? '';
const words = Object.fromEntries(LANGUAGES.map((l) => [l.tag, l.tag === 'en' ? [] : [`load ${l.tag}`, `slow ${l.tag}`, `again ${l.tag}`, `title ${l.tag}`]]));
const script = block.replace(/\/\*LANGUAGE_WORDS\*\/.*?\/\*END\*\//, JSON.stringify(words));

const speaks = (...languages: string[]) => vi.spyOn(window.navigator, 'languages', 'get').mockReturnValue(languages);
const run = (code: string) => { (0, eval)(code); };

beforeEach(() => {
  localStorage.clear();
  document.documentElement.lang = 'en';
  delete (window as { __loaderWords?: unknown }).__loaderWords;
  document.body.innerHTML = /<div id="app-shell-loader"[\s\S]*?<\/button>\s*<\/div>\s*<\/div>/.exec(html)?.[0] ?? '';
});
afterEach(() => vi.restoreAllMocks());

describe('index.html', () => {
  it('has both scripts and the place the build fills, and agrees with the app on whether languages are live', () => {
    expect(block).toContain('LANGUAGE_WORDS');
    expect(fill).toContain('app-shell-loader');
    expect(/var LANGUAGES_LIVE = (true|false);/.exec(block)?.[1]).toBe(String(LANGUAGES_LIVE));
    expect(block).toContain(`'${PREVIEW_KEY}'`);
    expect(block).toContain(`'${LANGUAGE_KEY}'`);
  });

  it('while languages are not live nothing changes, whatever the browser speaks', () => {
    if (LANGUAGES_LIVE) return;
    speaks('de-DE');
    run(script); run(fill);
    expect(document.documentElement.lang).toBe('en');
    expect(document.getElementById('app-shell-loader')?.getAttribute('aria-label')).toBe('Loading');
  });

  it.each([
    [['de-AT', 'en']], [['in-ID']], [['tl']], [['zh-TW', 'en']], [['pt-PT']], [['pt-BR']], [['ar', 'fr-CA']], [['ar']], [['en-GB', 'de']], [[]], [['zh-Hans']], [['TH']],
  ])('a browser that speaks %j gets the language the app picks', (languages) => {
    localStorage.setItem(PREVIEW_KEY, '1');
    speaks(...languages);
    run(script);
    expect(document.documentElement.lang).toBe(effectiveLanguage().tag);
  });

  it('the language chosen on the device wins, and the loading screen says its words in it', () => {
    localStorage.setItem(PREVIEW_KEY, '1');
    localStorage.setItem(LANGUAGE_KEY, JSON.stringify({ tag: 'th', chosen: true }));
    speaks('de');
    run(script); run(fill);
    expect(document.documentElement.lang).toBe('th');
    expect(document.getElementById('app-shell-loader')?.getAttribute('aria-label')).toBe('load th');
    expect(document.querySelector('#app-shell-slow p')?.textContent).toBe('slow th');
    expect(document.querySelector('#app-shell-slow button')?.textContent).toBe('again th');
    expect(document.title).toBe('title th');
    // A page the build filled has its own title already.
    document.head.insertAdjacentHTML('beforeend', '<title data-filled="true">One page</title>');
    document.title = 'One page';
    run(fill);
    expect(document.title).toBe('One page');
    document.querySelector('title[data-filled]')?.remove();
  });

  it('a kept language nobody chose, or one we do not have, does not stick', () => {
    localStorage.setItem(PREVIEW_KEY, '1');
    speaks('uk');
    for (const kept of [{ tag: 'th', chosen: false }, { tag: 'xx', chosen: true }, { tag: 'constructor', chosen: true }]) {
      localStorage.setItem(LANGUAGE_KEY, JSON.stringify(kept));
      run(script);
      expect(document.documentElement.lang).toBe('uk');
    }
  });
});
