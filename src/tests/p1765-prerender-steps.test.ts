/**
 * P1765: the build step's page and /cm decisions, run without Vite: a page that cannot be drawn or
 * is too thin fails the build and names itself; /cm becomes the plain index.html, byte for byte, when
 * the calendar hangs, errors, is broken, has no usable event, or the page cannot be rendered.
 */
import { readFileSync } from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildSeoHead } from '@/app/components/seo-values';
import { fetchCalendar, readSampleCalendar, SAMPLE_NOW_MS } from '../../scripts/prerender/cm-fetch';
import { cmFile, fillFixedPage, type Entry } from '../../scripts/prerender/steps';

const PLAIN = readFileSync('index.html', 'utf8');
const LONG = `<h1>Heading</h1><p>${'Plain readable words. '.repeat(30)}</p>`;
const seoFor = (path: string) => buildSeoHead({ title: 'Page', description: 'A description', url: path });

function entry(over: Partial<Entry> = {}): Entry {
  return {
    renderPage: async (path) => ({ html: LONG, seo: seoFor(path) }),
    renderCmPage: async () => ({ html: '<main><h1>Chiang Mai Events</h1><ul><li>One</li></ul></main>', seo: seoFor('/cm') }),
    RENDERABLE_PATHS: [],
    ...over,
  };
}

let server: http.Server;
let base: string;
const open: http.ServerResponse[] = [];
const EMPTY_CAL = 'BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR\r\n';

beforeAll(async () => {
  server = http.createServer((req, res) => {
    open.push(res);
    if (req.url === '/hang') return; // never answers
    if (req.url === '/500') { res.writeHead(500); res.end('x'); return; }
    if (req.url === '/broken') { res.writeHead(200); res.end('<html>nope</html>'); return; }
    if (req.url === '/zero') { res.writeHead(200); res.end(EMPTY_CAL); return; }
    res.writeHead(200);
    res.end(readSampleCalendar());
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  open.forEach((r) => r.destroy());
  await new Promise<void>((r) => server.close(() => r()));
});
afterEach(() => vi.restoreAllMocks());

const fromRoute = (route: string) => ({
  calendar: async () => ({ ics: await fetchCalendar(`${base}${route}`, { timeoutMs: 200 }), nowMs: SAMPLE_NOW_MS }),
});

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
  it('is filled with the calendar list when the calendar is good', async () => {
    const out = await cmFile(entry(), PLAIN, fromRoute('/ok'));
    expect(out.filled).toBe(true);
    expect(out.bytes).toContain('<div id="root" data-filled>');
    expect(out.bytes).not.toBe(PLAIN);
  });

  const failures: Array<[string, () => ReturnType<typeof fromRoute> | { calendar: () => Promise<never> }]> = [
    ['hangs', () => fromRoute('/hang')],
    ['answers 500', () => fromRoute('/500')],
    ['is not a calendar', () => fromRoute('/broken')],
    ['has no event that passes the rules', () => fromRoute('/zero')],
    ['cannot be reached', () => ({ calendar: async () => ({ ics: await fetchCalendar('http://127.0.0.1:1/x', { timeoutMs: 300 }), nowMs: SAMPLE_NOW_MS }) })],
    ['is a calendar whose structure is wrong', () => ({ calendar: async () => ({ ics: `x\r\n${EMPTY_CAL}`, nowMs: SAMPLE_NOW_MS }) })],
  ];
  for (const [what, options] of failures) {
    it(`is the plain index.html, byte for byte, with one warning, when the calendar ${what}`, async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      const out = await cmFile(entry(), PLAIN, options());
      expect(out.filled).toBe(false);
      expect(out.bytes).toBe(PLAIN);
      expect(warn).toHaveBeenCalledTimes(1);
      expect(String(warn.mock.calls[0][0])).toContain('/cm left plain');
    });
  }

  it('is the plain index.html when the /cm page cannot be rendered', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const broken = entry({ renderCmPage: async () => { throw new Error('render failed'); } });
    const out = await cmFile(broken, PLAIN, fromRoute('/ok'));
    expect(out).toEqual({ bytes: PLAIN, filled: false });
    expect(String(warn.mock.calls[0][0])).toContain('render failed');
  });

  it('is the plain index.html when the /cm page hands over no SEO values', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const none = entry({ renderCmPage: async () => ({ html: '<main><h1>x</h1></main>', seo: null }) });
    expect((await cmFile(none, PLAIN, fromRoute('/ok'))).bytes).toBe(PLAIN);
  });
});

describe('the plugin runs these steps and no copy of them', () => {
  // plugin.ts imports Vite, which cannot load in this test environment; read what it calls instead.
  const plugin = readFileSync('scripts/prerender/plugin.ts', 'utf8');
  it('imports the page step and the /cm step from steps.ts and re-exports them', () => {
    expect(plugin).toContain("import { cmFile, fillFixedPage, type Entry, type PrerenderOptions } from './steps';");
    expect(plugin).toContain("export { cmFile, fillCm, fillFixedPage } from './steps';");
    expect(plugin).toContain('await fillFixedPage(entry, plain, p)');
    expect(plugin).toContain('await cmFile(entry, plain, options)');
    expect(plugin).not.toContain('fillIndexHtml');
  });
});
