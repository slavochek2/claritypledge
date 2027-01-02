/**
 * P1990: vercel.json applied on Cloudflare. Expected answers are written by hand, not computed from the rules, because a
 * test that derives its answers from the same matcher would repeat the matcher's mistakes. The coverage guard then
 * makes sure no rule in the file is left without an example that reaches it.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import { ASSETS_IGNORE, buildHeadersFile } from '../../scripts/cloudflare/prepare-assets';
import worker from '../../scripts/cloudflare/worker/index';
import { DIRECT_FOLDERS } from '../../scripts/cloudflare/worker/direct-paths';
import { createHostRules, type HostConfig, type RequestFacts } from '../../scripts/cloudflare/worker/host-rules';
import { runVercelHandler, type VercelHandler } from '../../scripts/cloudflare/worker/vercel-adapter';

const config = JSON.parse(readFileSync('vercel.json', 'utf8')) as HostConfig;
const rules = createHostRules(config);

const ask = (address: string, ua = 'Mozilla/5.0', host = 'claritypledge.com'): RequestFacts => {
  const url = new URL(address, `https://${host}`);
  return { host, path: url.pathname, search: url.searchParams, header: (n) => (n.toLowerCase() === 'user-agent' ? ua : null) };
};
const BOT = 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)';

describe('redirects', () => {
  it.each([
    ['/hospital', 307, '/hospitals'],
    ['/change-leads', 307, '/change-managers'],
    ['/filled/about.html', 308, '/about'],
    ['/filled/about.html?utm_source=x', 308, '/about?utm_source=x'],
    ['/presi', 307, '/presi/'],
    // P1669: the visitor's utm_* must reach the short-link handler, next to the rule's own value.
    ['/night?utm_source=x&utm_medium=y', 307, '/api/series-redirect?series=night&utm_source=x&utm_medium=y'],
    // The rule's own value wins over one typed by the visitor.
    ['/night?series=other', 307, '/api/series-redirect?series=night'],
  ])('%s → %i %s', (from, status, location) => {
    expect(rules.redirect(ask(from))).toEqual({ status, location });
  });

  it('sends www to the bare domain, keeping the path and the query, and only for www', () => {
    expect(rules.redirect(ask('/', undefined, 'www.claritypledge.com'))).toEqual({ status: 308, location: 'https://claritypledge.com/' });
    expect(rules.redirect(ask('/letter/abc?x=1', undefined, 'www.claritypledge.com'))).toEqual({ status: 308, location: 'https://claritypledge.com/letter/abc?x=1' });
    expect(rules.redirect(ask('/letter/abc'))).toBeNull();
    expect(rules.redirect(ask('/', undefined, 'www.claritypledge.com.evil.com'))).toBeNull();
  });

  it('is case-sensitive and strict about the trailing slash', () => {
    expect(rules.redirect(ask('/Hospital'))).toBeNull();
    expect(rules.redirect(ask('/hospital/'))).toBeNull();
  });

  it('never sends a visitor to another site through a captured name', () => {
    for (const p of ['/filled/%5cevil.com.html', '/filled/@evil.com.html', '/filled//evil.com.html']) expect(rules.redirect(ask(p)), p).toBeNull();
  });
});

describe('rewrites', () => {
  const to = (address: string, ua?: string) => {
    const r = rules.rewrite(ask(address, ua));
    return r && `${r.path}?${decodeURIComponent(r.search.toString())}`;
  };
  it('gives a crawler the preview and a person the app', () => {
    expect(to('/events/my-night', BOT)).toBe('/api/og?path=/events/my-night');
    expect(to('/events/my-night')).toBe('/index.html?');
    expect(to('/story/abc', 'WhatsApp/2.23')).toBe('/api/og?path=/story/abc');
    expect(to('/hospitals', 'Twitterbot/1.0')).toBe('/api/og?path=/hospitals');
  });
  it('sends each filled page to its file and every other address to the app', () => {
    expect(to('/about')).toBe('/filled/about.html?');
    expect(to('/letter/abc/reply')).toBe('/index.html?');
    expect(to('/auth/callback?code=x')).toBe('/index.html?code=x');
  });
  it('leaves a missing file or an unknown api address without an answer, so it stays a 404', () => {
    // An HTML page answered for a missing script would be kept by the app's file cache for 30 days.
    for (const p of ['/assets/gone.js', '/nope.png', '/api/nope']) expect(rules.rewrite(ask(p)), p).toBeNull();
  });
});

describe('headers', () => {
  const at = (address: string) => rules.headers(ask(address));
  it('puts the security set on every page', () => {
    for (const p of ['/', '/letter/abc', '/api/og']) {
      expect(at(p).get('x-content-type-options'), p).toBe('nosniff');
      expect(at(p).get('content-security-policy'), p).toContain("default-src 'self'");
    }
  });
  it('lets other sites embed a story or a point: the later policy replaces the first one', () => {
    for (const p of ['/story/abc', '/point/abc']) expect(at(p).get('content-security-policy'), p).toBe('frame-ancestors *');
  });
  it('keeps private addresses out of search, whatever the letter case', () => {
    for (const p of ['/letter/abc', '/LETTER/abc']) expect(at(p).get('x-robots-tag'), p).toBe('noindex, nofollow');
    for (const p of ['/', '/about']) expect(at(p).get('x-robots-tag'), p).toBeUndefined();
  });
  it('caches built files for a year and names the Android link file as JSON', () => {
    expect(at('/assets/x-abc.js').get('cache-control')).toBe('public, max-age=31536000, immutable');
    expect(at('/.well-known/assetlinks.json').get('content-type')).toMatch(/^application\/json/);
  });
});

describe('every rule in vercel.json is understood', () => {
  it('compiles the whole file, and refuses what it would otherwise ignore', () => {
    expect(config.redirects?.length).toBeGreaterThan(30);
    expect(config.rewrites?.length).toBeGreaterThan(10);
    expect(config.headers?.length).toBeGreaterThan(40);
    expect(() => createHostRules({ redirects: [{ source: '/a', destination: '/b', has: [{ type: 'cookie', key: 'x' }] }] })).toThrow(/not supported/);
    expect(() => createHostRules({ rewrites: [{ source: '/a', destination: '/b', missing: [] } as never] })).toThrow(/not supported/);
  });
  it('uses no top-level setting the Worker does not know', () => {
    const known = ['$schema', 'installCommand', 'redirects', 'rewrites', 'headers'];
    expect(Object.keys(config).filter((k) => !known.includes(k))).toEqual([]);
  });
  it('reaches every redirect that has a plain address, with the destination the file gives', () => {
    const plain = (config.redirects ?? []).filter((r) => !r.has && /^[\w/.-]+$/.test(r.source));
    expect(plain.length).toBeGreaterThan(25);
    for (const r of plain) expect(rules.redirect(ask(r.source))?.location.split('?')[0], r.source).toBe(r.destination.split('?')[0]);
  });
});

describe('folders served without the Worker', () => {
  const parsed = ts.parseConfigFileTextToJson('wrangler.jsonc', readFileSync('scripts/cloudflare/wrangler.jsonc', 'utf8'));
  const wrangler = parsed.config as { keep_vars: boolean; assets: { run_worker_first: string[]; html_handling: string; not_found_handling: string } };

  it('are the same in wrangler.jsonc and in the code that writes their headers', () => {
    expect(parsed.error).toBeUndefined();
    expect([...wrangler.assets.run_worker_first].sort()).toEqual(['/*', ...DIRECT_FOLDERS.map((f) => `!/${f}/*`)].sort());
  });
  it('hold no page, and no rule but headers applies to them', () => {
    for (const f of DIRECT_FOLDERS) {
      if (existsSync(`public/${f}`)) expect(readdirSync(`public/${f}`, { recursive: true }).filter((n) => String(n).endsWith('.html')), f).toEqual([]);
      expect(rules.redirect(ask(`/${f}/file.js`)), f).toBeNull();
      expect(rules.rewrite(ask(`/${f}/file.js`)), f).toBeNull();
      expect(rules.headers(ask(`/${f}/file.js`)).get('x-robots-tag'), f).toBeUndefined();
    }
  });
  it('get their headers from vercel.json', () => {
    const blocks = buildHeadersFile(config).trim().split('\n\n');
    expect(blocks.map((b) => b.split('\n')[0])).toEqual(DIRECT_FOLDERS.map((f) => `/${f}/*`));
    for (const b of blocks) expect(b).toMatch(/\n {2}content-security-policy: default-src 'self'/);
    expect(blocks[0]).toContain('cache-control: public, max-age=31536000, immutable');
  });
  it('never publish source maps, never turn a page into a redirect, and keep values set in the dashboard', () => {
    expect(ASSETS_IGNORE.split('\n')).toContain('*.map');
    expect(wrangler.assets.html_handling).toBe('none');
    expect(wrangler.assets.not_found_handling).toBe('none');
    expect(wrangler.keep_vars).toBe(true);
  });
});

describe('the api handlers run on Cloudflare', () => {
  const run = (handler: VercelHandler, address: string, init?: RequestInit) => {
    const request = new Request(new URL(address, 'https://claritypledge.com'), init);
    return runVercelHandler(handler, request, new URL(request.url).searchParams);
  };
  it('gives query values the shape Vercel gives: one string, or a list when repeated', async () => {
    const r = await run((req, res) => res.status(200).send(JSON.stringify(req.query)), '/api/x?a=1&b=2&b=3');
    expect(await r.json()).toEqual({ a: '1', b: ['2', '3'] });
  });
  it('keeps headers set before a redirect', async () => {
    const r = await run((_req, res) => { res.setHeader('Cache-Control', 'no-store'); return res.redirect(307, '/events'); }, '/api/x');
    expect([r.status, r.headers.get('location'), r.headers.get('cache-control')]).toEqual([307, '/events', 'no-store']);
  });
  it('forwards a redacted security report, and refuses an oversized one before any handler runs', async () => {
    vi.stubEnv('SENTRY_CSP_REPORT_URL', 'https://sink.example/');
    vi.resetModules();
    const sink = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null));
    const { default: report } = await import('../../api/csp-report');
    const headers = { 'content-type': 'application/csp-report' };
    const r = await run(report, '/api/csp-report', { method: 'POST', headers, body: '{"csp-report":{"document-uri":"https://claritypledge.com/canvas#k=SECRETTOKEN123456"}}' });
    expect(r.status).toBe(204);
    const sent = String(sink.mock.calls[0]?.[1]?.body);
    expect(sent).toContain('document-uri');
    expect(sent).not.toContain('SECRETTOKEN123456');
    const handler = vi.fn();
    expect((await run(handler, '/api/x', { method: 'POST', body: 'x'.repeat(70_000) })).status).toBe(413);
    expect(handler).not.toHaveBeenCalled();
    sink.mockRestore();
    vi.unstubAllEnvs();
  });
});

describe('the Worker itself', () => {
  const files: Record<string, string> = { '/index.html': 'app', '/presi/index.html': 'slides', '/robots.txt': 'robots' };
  const visit = (path: string, { host = 'claritypledge.com', method = 'GET', assets }: { host?: string; method?: string; assets?: () => Promise<Response> } = {}) => {
    const ASSETS = { fetch: assets ?? (async (r: Request) => { const body = files[new URL(r.url).pathname]; return new Response(body ?? null, { status: body ? 200 : 404 }); }) };
    return worker.fetch(new Request(`https://${host}${path}`, { method }), { ASSETS });
  };

  it('serves a file before the app, a folder index, and the app for any page address', async () => {
    for (const [path, body] of [['/robots.txt', 'robots'], ['/presi/', 'slides'], ['/letter/abc', 'app']] as const) {
      const r = await visit(path);
      expect([r.status, await r.text()], path).toEqual([200, body]);
      expect(r.headers.get('strict-transport-security'), path).toContain('max-age');
    }
    expect((await visit('/missing.png')).status).toBe(404);
    expect((await visit('/letter/abc', { method: 'POST' })).status).toBe(405);
  });
  it('keeps every answer of the test address out of search, redirects included, and leaves the real one alone', async () => {
    const test = 'claritypledge.claritypledge.workers.dev';
    for (const path of ['/', '/hospital', '/missing.png']) expect((await visit(path, { host: test })).headers.get('x-robots-tag'), path).toBe('noindex, nofollow');
    for (const path of ['/', '/hospital']) expect((await visit(path)).headers.get('x-robots-tag'), path).toBeNull();
  });
  it('answers a crash with a 500 that keeps the security headers and does not log the private part of the address', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const r = await visit('/letter/SECRETTOKEN', { assets: async () => { throw new Error('boom'); } });
    expect([r.status, r.headers.get('x-content-type-options'), r.headers.get('cache-control')]).toEqual([500, 'nosniff', 'no-store']);
    expect(log.mock.calls.flat().join(' ')).toContain('boom');
    expect(log.mock.calls.flat().join(' ')).not.toContain('SECRETTOKEN');
    log.mockRestore();
  });
});
