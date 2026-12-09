/**
 * P1764: every production route is marked public / private / unchanged, and vercel.json's
 * X-Robots-Tag sources are exactly what the private addresses generate.
 *
 * Routes are derived from source at run time. A route file this test does not know, a route
 * missing from the table, and a table entry with no route all fail it.
 *
 * Vercel compiles a header `source` with path-to-regexp v6, strict and case-sensitive. Both
 * installed v6 builds are used here: `path-to-regexp` (6.1.0, what @vercel/node pins) and
 * `path-to-regexp-updated` (6.3.0, the same package under an alias). A source must behave the
 * same under both.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, it, expect } from 'vitest';
import { pathToRegexp as compileOld } from 'path-to-regexp';
import { pathToRegexp as compileNew } from 'path-to-regexp-updated';

import {
  ROUTE_VISIBILITY,
  PRIVATE_AND_BELOW,
  PRIVATE_EXACT,
  PRIVATE_EVENT_CHILDREN,
  expectedHeaderSources,
  privateExactPatterns,
} from '../../scripts/lib/search-visibility';
import { LANDING_REDIRECTS } from '@/app/routes/landing-redirects';
import { USE_CASE_LANDINGS } from '@/app/routes/use-case-landings';

const ROOT = process.cwd();

// Files that register <Route>s, and the path they are mounted under ('' = the app root).
const ROUTE_FILES: Record<string, string> = {
  'src/App.tsx': '',
  'src/app/routes/account-routes.tsx': '',
  'src/app/routes/code-routes.tsx': '',
  'src/app/routes/sign-in-routes.tsx': '',
  'src/app/routes/template-routes.tsx': '',
  'src/app/prototypes/events/event-routes.tsx': '',
  'src/app/prototypes/events/index.tsx': '/events',
  'src/app/tree/tree-routes.tsx': '',
};

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name)) out.push(full);
  }
  return out;
}

const isTestFile = (rel: string) => /(^|\/)tests\/|\.test\.(ts|tsx)$/.test(rel);
const ROUTE_TAG = /<Route(\s|$)/g;
const LITERAL_ROUTE = /<Route\s+path=(?:"([^"]+)"|'([^']+)')/g;
const DYNAMIC_ROUTE = /<Route\s+key=\{(path|from)\}\s+path=\{\1\}/g;

function read(rel: string): string {
  return readFileSync(path.join(ROOT, rel), 'utf8');
}

/** Files under src that register routes, found by scanning rather than listing. */
function filesWithRoutes(): string[] {
  return walk(path.join(ROOT, 'src'))
    .map((full) => path.relative(ROOT, full))
    .filter((rel) => !isTestFile(rel))
    .filter((rel) => /<Route(\s|$)/.test(read(rel)));
}

const isDevOnly = (p: string) => p === '/tree' || p.startsWith('/tree/');

/** pattern -> where it was derived from */
function derivedRoutes(): Map<string, Set<string>> {
  const found = new Map<string, Set<string>>();
  const add = (pattern: string, origin: string) => {
    if (isDevOnly(pattern)) return;
    if (!found.has(pattern)) found.set(pattern, new Set());
    found.get(pattern)!.add(origin);
  };
  for (const [file, mount] of Object.entries(ROUTE_FILES)) {
    const text = read(file);
    for (const m of text.matchAll(LITERAL_ROUTE)) {
      const raw = m[1] ?? m[2];
      const full = mount === '' ? raw : raw === '/' ? mount : `${mount}/${raw}`;
      add(full, file);
    }
  }
  for (const { path: p } of USE_CASE_LANDINGS) add(p, 'use-case-landings');
  for (const [from] of LANDING_REDIRECTS) add(from, 'landing-redirects');
  return found;
}

/** A concrete address a pattern can match. */
function instance(pattern: string): string {
  if (pattern === '*') return '/x';
  return pattern.replace(/\/\*$/, '/x').replace(/:[A-Za-z]+/g, 'x');
}

const HEADER_KEY = 'X-Robots-Tag';
const NOINDEX = 'noindex, nofollow';

type VercelConfig = {
  redirects: { source: string; has?: unknown[] }[];
  headers: { source: string; headers: { key: string; value: string }[] }[];
};
const vercel = JSON.parse(read('vercel.json')) as VercelConfig;
const robotsSources = vercel.headers
  .filter((h) => h.headers.some((x) => x.key === HEADER_KEY))
  .map((h) => h.source);
// The two entries that predate this release stay as they were.
const EXISTING_NOINDEX = ['/hospitals', '/change-managers'];

const COMPILERS = [
  ['path-to-regexp 6.1.0', compileOld],
  ['path-to-regexp-updated 6.3.0', compileNew],
] as const;

const matchers = (compile: (s: string, k: unknown[], o: object) => RegExp) =>
  robotsSources.map((s) => compile(s, [], { strict: true, sensitive: true }));
const isCovered = (rx: RegExp[], p: string) => rx.some((r) => r.test(p));

describe('P1764 route table is complete and current', () => {
  const derived = derivedRoutes();

  it('derives routes from every source path, with a known member for each', () => {
    const origins = (p: string) => [...(derived.get(p) ?? [])];
    expect(origins('/pricing')).toContain('src/App.tsx');
    expect(origins('/org/*')).toContain('src/App.tsx'); // legacy redirect function
    expect(origins('/chats/*')).toContain('src/App.tsx'); // the chat list's own wildcard
    expect(origins('/hospitals')).toContain('use-case-landings');
    expect(origins('/program')).toContain('landing-redirects');
    expect(origins('/connect/:token')).toContain('src/app/routes/code-routes.tsx');
    expect(origins('/game')).toContain('src/app/routes/template-routes.tsx');
    expect(origins('/events/:slug/arriving')).toContain('src/app/prototypes/events/event-routes.tsx');
    expect(origins('/events/list')).toContain('src/app/prototypes/events/index.tsx'); // nested under /events
    expect(origins('/events')).toContain('src/app/prototypes/events/index.tsx');
    expect(origins('/meeting-types')).toContain('src/app/tree/tree-routes.tsx');
  });

  it('knows every file that registers routes (a new route file must be added here)', () => {
    expect(filesWithRoutes().sort()).toEqual(Object.keys(ROUTE_FILES).sort());
  });

  it('has no <Route> it cannot read (every one has a literal path or a known table loop)', () => {
    for (const file of Object.keys(ROUTE_FILES)) {
      const text = read(file);
      const all = [...text.matchAll(ROUTE_TAG)].length;
      const literal = [...text.matchAll(LITERAL_ROUTE)].length;
      const dynamic = [...text.matchAll(DYNAMIC_ROUTE)].length;
      expect({ file, unread: all - literal - dynamic }).toEqual({ file, unread: 0 });
    }
    // The two table loops are the ones read through their data: USE_CASE_LANDINGS and LANDING_REDIRECTS.
    expect([...read('src/App.tsx').matchAll(DYNAMIC_ROUTE)].length).toBe(2);
  });

  it('marks every route: no unmarked route, no stale entry', () => {
    const unmarked = [...derived.keys()].filter((p) => !(p in ROUTE_VISIBILITY)).sort();
    const stale = Object.keys(ROUTE_VISIBILITY).filter((p) => !derived.has(p)).sort();
    expect({ unmarked, stale }).toEqual({ unmarked: [], stale: [] });
  });

  it('leaves the dev-only /tree routes out because production never registers them', () => {
    const app = read('src/App.tsx');
    const line = app.split('\n').find((l) => /(?<![A-Za-z])treeRoutes\(LazyRoute\)/.test(l)) ?? '';
    expect(line).toContain('import.meta.env.DEV && treeRoutes(LazyRoute)');
    expect(Object.keys(ROUTE_VISIBILITY).filter(isDevOnly)).toEqual([]);
  });

  it('marks as private exactly the routes the private addresses cover', () => {
    const covered = (p: string) => {
      const inst = instance(p);
      const below = PRIVATE_AND_BELOW.some((n) => inst === `/${n}` || inst.startsWith(`/${n}/`));
      const exact = privateExactPatterns().some((e) => {
        const rx = new RegExp(`^${e.replace(/:[A-Za-z]+/g, '[^/]+')}/?$`);
        return rx.test(inst);
      });
      return below || exact;
    };
    const wrong = Object.entries(ROUTE_VISIBILITY)
      .filter(([p, v]) => (v === 'private') !== covered(p))
      .map(([p, v]) => `${p} marked ${v}`);
    expect(wrong).toEqual([]);
  });
});

describe('P1764 vercel.json X-Robots-Tag headers', () => {
  it('carry noindex, nofollow and nothing else on every robots entry', () => {
    for (const h of vercel.headers.filter((x) => x.headers.some((y) => y.key === HEADER_KEY))) {
      expect(h.headers).toEqual([{ key: HEADER_KEY, value: NOINDEX }]);
    }
  });

  it('are exactly the generated sources plus the two earlier entries', () => {
    expect([...robotsSources].sort()).toEqual([...expectedHeaderSources(), ...EXISTING_NOINDEX].sort());
    expect(new Set(robotsSources).size).toBe(robotsSources.length);
  });
});

describe.each(COMPILERS)('P1764 header sources compiled with %s (strict, case-sensitive)', (_name, compile) => {
  const rx = matchers(compile as never);
  const sitemapPaths = [...read('public/sitemap.xml').matchAll(/<loc>https:\/\/claritypledge\.com(\/[^<]*)<\/loc>/g)].map((m) => m[1]);

  const variants = (p: string) => [p, `${p}/`, p.toUpperCase(), p.replace(/[a-z]/g, (c, i) => (i % 2 ? c.toUpperCase() : c))];

  it.each(PRIVATE_AND_BELOW.map((n) => [n]))('"%s and below" covers it, its trailing slash, children and capitals only', (name) => {
    for (const v of variants(`/${name}`)) expect(isCovered(rx, v), v).toBe(true);
    expect(isCovered(rx, `/${name}/child`)).toBe(true);
    expect(isCovered(rx, `/${name.toUpperCase()}/Child/deeper`)).toBe(true);
    expect(isCovered(rx, `/${name}x`)).toBe(false);
    expect(isCovered(rx, `/${name}-too`)).toBe(false);
  });

  it.each([...PRIVATE_EXACT, ...PRIVATE_EVENT_CHILDREN.map((c) => `/events/:slug/${c}`)].map((p) => [p]))(
    'exact shape %s covers itself, a trailing slash and capitals, not its parent or children',
    (pattern) => {
      const inst = instance(pattern).replace(/\bx\b/g, 'abc');
      expect(isCovered(rx, inst), inst).toBe(true);
      expect(isCovered(rx, `${inst}/`), `${inst}/`).toBe(true);
      expect(isCovered(rx, inst.toUpperCase()), inst.toUpperCase()).toBe(true);
      expect(isCovered(rx, `${inst}/more`), `${inst}/more`).toBe(false);
      // A pattern that ends in a parameter has no "neighbour" by suffix: `abcx` is just another value.
      if (!pattern.split('/').at(-1)!.startsWith(':')) expect(isCovered(rx, `${inst}x`), `${inst}x`).toBe(false);
      expect(isCovered(rx, inst.slice(0, inst.lastIndexOf('/'))), 'parent').toBe(false);
    },
  );

  it('does not hide the public neighbours', () => {
    const neighbours = [
      '/meet', '/ready', '/prepare', '/live', '/demo', '/letterx', '/chatsx', '/me-too', '/events/list', '/events/abc',
      '/events/newx', '/groups/x', '/p/x', '/p/x/badge', '/p/x/pledge', '/sign-pledge', '/documents', '/docsx', '/createx',
      '/', '/feed', '/events', '/live/abc/extra',
    ];
    for (const p of neighbours) expect(isCovered(rx, p), p).toBe(false);
  });

  it('does not hide any sitemap page', () => {
    expect(sitemapPaths.length).toBeGreaterThan(0);
    for (const p of sitemapPaths) expect(isCovered(rx, p), p).toBe(false);
  });

  it('hides every private route and no public or unchanged one (but the two earlier noindex entries)', () => {
    const wrong = Object.entries(ROUTE_VISIBILITY)
      .filter(([p]) => !EXISTING_NOINDEX.includes(p))
      .filter(([p, v]) => isCovered(rx, instance(p).replace(/\bx\b/g, 'abc')) !== (v === 'private'))
      .map(([p, v]) => `${p} marked ${v}`);
    expect(wrong).toEqual([]);
  });

  it('sends no redirect from /pricing, /program or /offers', () => {
    // A redirect with a `has` condition (the www host one keeps the path and only changes the host) never sends a path elsewhere.
    const unconditional = vercel.redirects.filter((r) => !('has' in r));
    const redirects = unconditional.map((r) => (compile as (s: string, k: unknown[], o: object) => RegExp)(r.source, [], { strict: true, sensitive: true }));
    for (const p of ['/pricing', '/program', '/offers', '/pricing/']) {
      expect(redirects.some((r) => r.test(p)), p).toBe(false);
    }
    expect(vercel.redirects.map((r) => r.source)).not.toContain('/pricing');
  });
});
