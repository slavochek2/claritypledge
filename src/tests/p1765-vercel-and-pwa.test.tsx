/**
 * P1765: vercel.json sends each filled address to its file, after the bot rewrites and before the
 * catch-all; the same list drives the build; the service worker and the update check keep using
 * the plain index.html; the /cm list shows hostile titles as text.
 */
import { readFileSync } from 'node:fs';
import { pathToRegexp } from 'path-to-regexp';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import { FILLED_PAGE_PATHS, filledFile } from '../../scripts/prerender/pages';
import { CmFilledBody } from '../../scripts/prerender/cm-list';
import { parseCmEvents } from '../../scripts/prerender/cm-events';

interface Rewrite { source: string; destination: string; has?: unknown[] }
const vercel = JSON.parse(readFileSync('vercel.json', 'utf8')) as { rewrites: Rewrite[] };
const rewrites = vercel.rewrites;
const CATCH_ALL = rewrites.findIndex((r) => r.destination === '/index.html');
const filledRewrites = rewrites.filter((r) => r.destination.startsWith('/filled/'));

describe('vercel.json filled rewrites', () => {
  it('has exactly one exact-address rewrite per filled page, in the build list', () => {
    expect(filledRewrites.map((r) => [r.source, r.destination])).toEqual(FILLED_PAGE_PATHS.map((p) => [p, filledFile(p)]));
    for (const r of filledRewrites) {
      expect(r.has, r.source).toBeUndefined();
      expect(r.source).toMatch(/^\/[a-z]+$/);
    }
  });

  it('sits after the bot rewrites and before the catch-all', () => {
    const botRewrites = rewrites.filter((r) => r.destination.startsWith('/api/og'));
    expect(botRewrites.length).toBeGreaterThan(0);
    const first = rewrites.indexOf(filledRewrites[0]);
    const last = rewrites.indexOf(filledRewrites[filledRewrites.length - 1]);
    expect(first).toBeGreaterThan(Math.max(...botRewrites.map((r) => rewrites.indexOf(r))));
    expect(last).toBeLessThan(CATCH_ALL);
    expect(CATCH_ALL).toBe(rewrites.length - 1);
  });

  it('adds no redirect and no header rule for a filled address', () => {
    const raw = JSON.parse(readFileSync('vercel.json', 'utf8')) as { redirects: { source: string }[]; headers: { source: string }[] };
    for (const p of FILLED_PAGE_PATHS) expect(raw.redirects.map((r) => r.source)).not.toContain(p);
    expect(raw.headers.map((h) => h.source).filter((s) => s.includes('filled'))).toEqual([]);
  });
});

describe('a filled file typed directly goes to its page', () => {
  // Named pages only: an open name would let a backslash send the visitor to another site.
  const NAMED = `/filled/:name(${FILLED_PAGE_PATHS.map((p) => p.slice(1)).join('|')}).html`;
  const redirects = (JSON.parse(readFileSync('vercel.json', 'utf8')) as { redirects: { source: string; destination: string; permanent?: boolean }[] }).redirects;
  const rule = redirects.find((r) => r.source === NAMED);

  it('has one permanent redirect from /filled/:name.html to /:name', () => {
    expect(rule).toEqual({ source: NAMED, destination: '/:name', permanent: true });
    expect(redirects.filter((r) => r.source.startsWith('/filled'))).toHaveLength(1);
  });

  it('compiles under path-to-regexp and matches a filled file and nothing else', () => {
    const re = pathToRegexp(rule!.source, [], { strict: true, sensitive: true });
    const keys: { name: string }[] = [];
    const named = pathToRegexp(rule!.source, keys, { strict: true, sensitive: true });
    expect(keys.map((k) => k.name)).toEqual(['name']);
    expect(named.exec('/filled/about.html')?.[1]).toBe('about');
    for (const p of FILLED_PAGE_PATHS) {
      expect(re.test(`/filled/${p.slice(1)}.html`), p).toBe(true);
      expect(re.test(p), `${p} itself is not redirected`).toBe(false);
    }
    for (const other of ['/filled/about', '/filled/', '/filled/a/b.html', '/about.html', '/filled/about.html/x', '/filled/\\evil.com.html', '/filled/%5cevil.com.html', '/filled/@evil.com.html', '/filled/login.html']) {
      expect(re.test(other), other).toBe(false);
    }
  });

  it('no other redirect catches one of the nine addresses', () => {
    for (const r of redirects.filter((x) => !('has' in x))) {
      const re = pathToRegexp(r.source, [], { strict: true, sensitive: true });
      for (const p of FILLED_PAGE_PATHS) expect(re.test(p), `${r.source} vs ${p}`).toBe(false);
    }
  });
});

describe('the offline app and the update check stay on the plain index.html', () => {
  it('the service worker file list names index.html and no filled file', () => {
    const cfg = readFileSync('vite.config.ts', 'utf8');
    expect(cfg).toContain("globPatterns: ['**/*.{css,svg,woff,woff2}', 'index.html', 'assets/**/*.js']");
    expect(cfg).not.toMatch(/globPatterns[^\n]*filled/);
    expect(cfg.indexOf('prerenderPlugin()')).toBeGreaterThan(cfg.indexOf('VitePWA({'));
  });

  it('the build step reads sw.js and fails if a filled file is listed', () => {
    const plugin = readFileSync('scripts/prerender/plugin.ts', 'utf8');
    expect(plugin).toContain("readFileSync(sw, 'utf8').includes(`${FILLED_DIR}/`)");
    expect(plugin).toContain("order: 'post'");
  });

  it('the update check fetches the homepage address, which is never filled', () => {
    expect(readFileSync('src/lib/app-update-check.ts', 'utf8')).toContain('fetch(`/?__app_update=');
    expect(FILLED_PAGE_PATHS as readonly string[]).not.toContain('/');
  });

  it('the app shell mounts the filled-head cleanup, and main.tsx drops the filled mark on first commit', () => {
    expect(readFileSync('src/app/components/layout/app-route-effects.tsx', 'utf8')).toContain('<FilledHeadCleanup />');
    expect(readFileSync('src/App.tsx', 'utf8')).toContain('<AppRouteEffects />');
    const main = readFileSync('src/main.tsx', 'utf8');
    expect(main).toMatch(/useLayoutEffect\(\(\) => \{\s*document\.getElementById\("root"\)\?\.removeAttribute\("data-filled"\)/);
  });

  it('the loader hides only when #root is non-empty and no longer marked filled', () => {
    expect(readFileSync('index.html', 'utf8')).toContain('#root:not(:empty):not([data-filled]) ~ #app-shell-loader');
  });
});

describe('the /cm list shows text, never markup', () => {
  it('renders hostile titles and places as escaped text', () => {
    const titles = ['<script>alert(1)</script>', 'a "quote" & </li></ul>', 'งานเลี้ยง', 'price $& $1'];
    const ics = [
      'BEGIN:VCALENDAR',
      ...titles.flatMap((t, i) => [
        'BEGIN:VEVENT', `UID:${i}`, `DTSTART:2026120${i + 4}T110000Z`, `SUMMARY:${t}`, `LOCATION:${t}`,
        `DESCRIPTION:Source: Todo.Today\\nhttps://todo.today/chiang-mai/2026/12/0${i + 4}/e-${i}`, 'END:VEVENT',
      ]),
      'END:VCALENDAR',
    ].join('\r\n');
    const events = parseCmEvents(ics, Date.UTC(2026, 11, 3, 5));
    expect(events).toHaveLength(4);
    const html = renderToStaticMarkup(<CmFilledBody events={events} />);
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).toContain('a &quot;quote&quot; &amp; &lt;/li&gt;&lt;/ul&gt;');
    expect(html).toContain('งานเลี้ยง');
    expect(html).toContain('price $&amp; $1');
    expect(html.match(/<li>/g)).toHaveLength(4);
    expect(html).toContain('<h1>Chiang Mai Events</h1>');
  });
});
