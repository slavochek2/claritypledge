/**
 * P1765: the build step's page decisions, run without Vite: a page that cannot be drawn or is too thin
 * fails the build and names itself.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildSeoHead } from '@/app/components/seo-values';
import { fillFixedPage, type Entry } from '../../scripts/prerender/steps';

const PLAIN = readFileSync('index.html', 'utf8');
const LONG = `<h1>Heading</h1><p>${'Plain readable words. '.repeat(30)}</p>`;
const seoFor = (path: string) => buildSeoHead({ title: 'Page', description: 'A description', url: path });

function entry(over: Partial<Entry> = {}): Entry {
  return {
    renderPage: async (path) => ({ html: LONG, seo: seoFor(path) }),
    RENDERABLE_PATHS: [],
    ...over,
  };
}

describe('a fixed page', () => {
  it('is filled when it renders and has enough text', async () => {
    const page = await fillFixedPage(entry(), PLAIN, '/about');
    expect(page.html).toContain('<div id="root" data-filled>');
    expect(page.html).toContain('<link rel="canonical" href="https://claritypledge.com/about" data-filled />');
  });

  it('fails the build, naming the page, when rendering throws', async () => {
    const boom = entry({ renderPage: async () => { throw new Error('boom'); } });
    await expect(fillFixedPage(boom, PLAIN, '/about')).rejects.toThrow('[prerender] about: boom');
  });

  it('fails the build, naming the page, under 300 characters of visible text', async () => {
    const thin = entry({ renderPage: async (path) => ({ html: '<p>short</p>', seo: seoFor(path) }) });
    await expect(fillFixedPage(thin, PLAIN, '/about')).rejects.toThrow(/\[prerender\] about: only 5 characters/);
  });

  it('fails the build when the page hands over no SEO values', async () => {
    const none = entry({ renderPage: async () => ({ html: LONG, seo: null }) });
    await expect(fillFixedPage(none, PLAIN, '/about')).rejects.toThrow(/about.*no SEO/);
  });
});

describe('/cm', () => {
  const intro = (html: string) => entry({ renderPage: async () => ({ html, seo: seoFor('/cm') }) });
  it('is filled with its short text', async () => {
    const page = await fillFixedPage(intro('<main><h1>Chiang Mai Events</h1><p>Events in Chiang Mai, collected from 75 sources in one calendar.</p></main>'), PLAIN, '/cm');
    expect(page.html).toContain('<link rel="canonical" href="https://claritypledge.com/cm" data-filled />');
  });

  it('fails the build when its text is missing', async () => {
    await expect(fillFixedPage(intro('<main><h1>Chiang Mai Events</h1></main>'), PLAIN, '/cm')).rejects.toThrow(/\[prerender\] cm: only 17 characters/);
  });
});

describe('the plugin runs these steps and no copy of them', () => {
  // plugin.ts imports Vite, which cannot load in this test environment; read what it calls instead.
  const plugin = readFileSync('scripts/prerender/plugin.ts', 'utf8');
  it('imports the page step from steps.ts and re-exports it', () => {
    expect(plugin).toContain("import { fillFixedPage, type Entry } from './steps';");
    expect(plugin).toContain("export { fillFixedPage } from './steps';");
    expect(plugin).toContain('for (const p of FILLED_PAGE_PATHS) {');
    expect(plugin).toContain('await fillFixedPage(entry, plain, p)');
    expect(plugin).not.toContain('fillIndexHtml');
  });
});
