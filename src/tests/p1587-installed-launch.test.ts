/**
 * P1587 — the installed app opens the version it already has (src/pwa/workbox-config.ts, invariant 2b), while links
 * and browser tabs keep getting the newest build (P838). And the build's size limit on the code every opening
 * downloads (src/pwa/entry-size-budget.ts).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runtimeCaching, INSTALLED_LAUNCH_PARAM as SW_PARAM, type RuntimeCachingRule } from '@/pwa/workbox-config';
import { INSTALLED_LAUNCH_PARAM, withoutInstalledLaunchParam } from '@/lib/installed-launch';
import { checkEntrySize, ENTRY_GZIP_LIMIT_BYTES, ENTRY_GZIP_TARGET_BYTES } from '@/pwa/entry-size-budget';

const APP_ORIGIN = 'https://claritypledge.com';

function matches(rule: RuntimeCachingRule, url: string, mode: RequestMode): boolean {
  const u = new URL(url);
  const pattern = rule.urlPattern as (o: { url: URL; request: Request; sameOrigin: boolean }) => unknown;
  if (typeof pattern !== 'function') return pattern instanceof RegExp ? pattern.test(u.href) : false;
  return Boolean(pattern({ url: u, request: { mode, url: u.href } as unknown as Request, sameOrigin: u.origin === APP_ORIGIN }));
}
/** Workbox uses the FIRST matching rule. */
const firstRule = (url: string, mode: RequestMode = 'navigate') => runtimeCaching.find((r) => matches(r, url, mode));

type WillFetch = (o: { request: Request }) => Promise<Request>;
const willFetch = (rule: RuntimeCachingRule) =>
  (rule.options?.plugins?.[0] as { requestWillFetch: WillFetch }).requestWillFetch;

describe('P1587: the installed app opens its own version at once', () => {
  afterEach(() => vi.unstubAllGlobals());

  const launch = firstRule(`${APP_ORIGIN}/?pwa=1`)!;
  const link = firstRule(`${APP_ORIGIN}/`)!;

  it('the launch address and a plain link are answered by different rules', () => {
    expect(launch).toBeDefined();
    expect(link).toBeDefined();
    expect(launch).not.toBe(link);
    // a deep link, a link with other parameters, and a wrong value all stay on the network rule (P838)
    // a deep link that somehow carries the parameter also stays on the network: the launch is only ever '/'
    for (const url of [`${APP_ORIGIN}/events/x`, `${APP_ORIGIN}/events/x?pwa=1`, `${APP_ORIGIN}/?utm_source=pwa`, `${APP_ORIGIN}/?pwa=0`]) {
      expect(firstRule(url)).toBe(link);
    }
    // not a navigation: never the launch rule
    expect(firstRule(`${APP_ORIGIN}/?pwa=1`, 'cors')).not.toBe(launch);
  });

  it('both fall back to the precached shell of this build, and neither stores pages per URL', () => {
    expect(launch.handler).toBe('NetworkOnly');
    expect(launch.options?.precacheFallback).toEqual({ fallbackURL: 'index.html' });
    expect(launch.options?.cacheName).toBeUndefined();
  });

  /** Cache Storage with the given caches, each holding the given URLs (matched ignoring the query). */
  const fakeCaches = (contents: Record<string, string[]>) => ({
    keys: vi.fn().mockResolvedValue(Object.keys(contents)),
    open: vi.fn(async (name: string) => ({
      match: async (url: string) => (contents[name].some((u) => u.split('?')[0] === url) ? new Response('<html>') : undefined),
    })),
  });

  it('with a precached shell, the launch never goes to the network (it is answered by the fallback)', async () => {
    vi.stubGlobal('caches', fakeCaches({ 'workbox-precache-v2-https://claritypledge.com/': ['/index.html?__WB_REVISION__=a'] }));
    const request = new Request(`${APP_ORIGIN}/?pwa=1`);
    await expect(willFetch(launch)({ request })).rejects.toThrow(/precached shell/);
  });

  it('an index.html in another cache does not count: only the precache answers the fallback', async () => {
    vi.stubGlobal('caches', fakeCaches({ 'static-decks': ['/index.html'], 'workbox-precache-v2-x': [] }));
    const request = new Request(`${APP_ORIGIN}/?pwa=1`);
    const sent = await willFetch(launch)({ request });
    expect(sent.url).toBe(request.url);
  });

  it('with no precached shell, or a failing cache lookup, the launch goes to the network (never a failed open)', async () => {
    vi.stubGlobal('caches', fakeCaches({}));
    const request = new Request(`${APP_ORIGIN}/?pwa=1`);
    expect((await willFetch(launch)({ request })).url).toBe(request.url);
    vi.stubGlobal('caches', { keys: vi.fn().mockRejectedValue(new Error('blocked')) });
    expect((await willFetch(launch)({ request })).url).toBe(request.url);
  });

  it('a cache lookup that never answers sends the launch to the network within a bound (no wait without a limit)', async () => {
    vi.stubGlobal('caches', { keys: () => new Promise(() => {}) });
    const request = new Request(`${APP_ORIGIN}/?pwa=1`);
    const started = Date.now();
    expect((await willFetch(launch)({ request })).url).toBe(request.url);
    expect(Date.now() - started).toBeLessThan(3000);
  });

  it('if the precached shell still does not answer, the network does (the plugin after the fallback)', async () => {
    const plugin = launch.options?.plugins?.[0] as { handlerDidError: (o: { request: Request }) => Promise<Response | undefined> };
    const fetchMock = vi.fn().mockResolvedValue(new Response('<html>B'));
    vi.stubGlobal('fetch', fetchMock);
    const res = await plugin.handlerDidError({ request: new Request(`${APP_ORIGIN}/?pwa=1`) });
    expect(await res?.text()).toBe('<html>B');
    // precacheFallback is declared before plugins, so workbox-build puts it first and it is tried first
    expect(Object.keys(launch.options!).indexOf('precacheFallback')).toBeLessThan(Object.keys(launch.options!).indexOf('plugins'));
  });

  it('a plain link still goes to the network first (P838 for links and tabs)', async () => {
    const store = fakeCaches({ 'workbox-precache-v2-x': ['/index.html'] });
    vi.stubGlobal('caches', store);
    const request = new Request(`${APP_ORIGIN}/`);
    const sent = await willFetch(link)({ request });
    expect(sent.url).toBe(request.url);
    expect(store.keys).not.toHaveBeenCalled();
  });

  it('the manifest, the worker and the app name the same parameter, and the app identity is pinned', () => {
    expect(SW_PARAM).toBe(INSTALLED_LAUNCH_PARAM);
    const cfg = readFileSync(resolve(process.cwd(), 'vite.config.ts'), 'utf-8');
    expect(cfg).toContain(`start_url: '/?${INSTALLED_LAUNCH_PARAM}=1'`);
    // without an explicit id, changing start_url would change existing installs' identity
    expect(cfg).toMatch(/\bid: '\/',/);
    const sw = readFileSync(resolve(process.cwd(), 'src/pwa/workbox-config.ts'), 'utf-8');
    expect(sw).toContain(`url.searchParams.get('${INSTALLED_LAUNCH_PARAM}') === '1'`);
    // index.html removes it before any app script reads the address
    const html = readFileSync(resolve(process.cwd(), 'index.html'), 'utf-8');
    expect(html).toContain(`u.searchParams.get('${INSTALLED_LAUNCH_PARAM}') !== '1'`);
    expect(html.indexOf('__installedLaunch')).toBeLessThan(html.indexOf('src="/src/main.tsx"'));
  });

  it('the app takes the parameter out of the address and keeps the rest', () => {
    expect(withoutInstalledLaunchParam(`${APP_ORIGIN}/?pwa=1`)).toBe('/');
    expect(withoutInstalledLaunchParam(`${APP_ORIGIN}/chats?pwa=1&x=2#h`)).toBe('/chats?x=2#h');
    expect(withoutInstalledLaunchParam(`${APP_ORIGIN}/?x=2`)).toBeNull();
    expect(withoutInstalledLaunchParam(`${APP_ORIGIN}/?pwa=0`)).toBeNull();
  });
});

describe('P1587: the build fails when the code every opening downloads passes its limit', () => {
  // Incompressible content of a given gzipped size: random base64 compresses to ~75%, so build to size.
  const blob = (bytes: number) => {
    let s = '';
    let x = 12345;
    while (s.length < bytes * 1.4) {
      x = (x * 1103515245 + 12345) % 2147483648;
      s += x.toString(36);
    }
    return s;
  };
  const chunk = (fileName: string, code: string, isEntry: boolean, imports: string[] = []) =>
    ({ type: 'chunk' as const, fileName, code, isEntry, imports });

  it('target 450 KB, limit 480 KB', () => {
    expect(ENTRY_GZIP_TARGET_BYTES).toBe(450 * 1024);
    expect(ENTRY_GZIP_LIMIT_BYTES).toBe(480 * 1024);
  });

  // A plain `import.meta.env.VITE_SENTRY_DSN` constant lets the bundler drop the error-reporting code from every build
  // without a DSN, so previews weigh about 48 KB less than production and the limit first fails there.
  it('error reporting stays in every build, and starts only with a DSN', () => {
    const main = readFileSync(resolve(process.cwd(), 'src/main.tsx'), 'utf8');
    expect(main).toContain('const sentryDsn = [import.meta.env.VITE_SENTRY_DSN].find(Boolean);');
    expect(main).toMatch(/if \(sentryDsn && import\.meta\.env\.PROD\) \{\s*Sentry\.init\(/);
    expect(main.match(/Sentry\.init\(/g)).toHaveLength(1);
  });

  it('counts the entry and its static imports, not lazy chunks', () => {
    const bundle = {
      'a.js': chunk('a.js', blob(1000), true, ['b.js']),
      'b.js': chunk('b.js', blob(1000), false),
      'lazy.js': chunk('lazy.js', blob(50_000), false),
    };
    const small = checkEntrySize(bundle, 1500);
    const withB = checkEntrySize({ ...bundle, 'a.js': chunk('a.js', blob(1000), true) }, 1500);
    expect(small.ok).toBe(false); // a + b are over 1500 together
    expect(withB.ok).toBe(true); // a alone is under; the lazy chunk never counts
  });

  it('over the limit: fails with the sizes and what to do', () => {
    const r = checkEntrySize({ 'a.js': chunk('a.js', blob(5000), true) }, 1000);
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/over the 1\.0 KB limit/);
    expect(r.message).toMatch(/a\.js/);
    expect(r.message).toMatch(/founder decision/);
  });
});

describe('P1587: an installed launch checks for a newer build at once', () => {
  afterEach(() => vi.useRealTimers());

  it('checkAtStart runs one check at start; without it, none', async () => {
    const { startAppUpdateWatcher } = await import('@/lib/app-update-check');
    const check = vi.fn().mockResolvedValue(true);
    const offer = vi.fn();
    const stop = startAppUpdateWatcher({ onUpdateAvailable: offer, checkForNewerBuild: check, checkAtStart: true });
    await vi.waitFor(() => expect(offer).toHaveBeenCalledTimes(1));
    stop();
    const check2 = vi.fn().mockResolvedValue(true);
    const stop2 = startAppUpdateWatcher({ onUpdateAvailable: vi.fn(), checkForNewerBuild: check2 });
    await new Promise((r) => setTimeout(r, 20));
    expect(check2).not.toHaveBeenCalled();
    stop2();
  });

  it('a takeover that arrives while a check is out is checked after it, not dropped', async () => {
    const { startAppUpdateWatcher } = await import('@/lib/app-update-check');
    let resolveFirst: (v: boolean) => void = () => {};
    const check = vi
      .fn()
      .mockImplementationOnce(() => new Promise<boolean>((r) => { resolveFirst = r; }))
      .mockResolvedValue(true);
    const offer = vi.fn();
    const stop = startAppUpdateWatcher({ onUpdateAvailable: offer, checkForNewerBuild: check, checkAtStart: true });
    window.dispatchEvent(new Event('online')); // arrives while the start check is out
    resolveFirst(false);
    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(2));
    await vi.waitFor(() => expect(offer).toHaveBeenCalledTimes(1));
    stop();
  });

  it('a file of this version gone from the server: checked at once, and offered when a newer build exists', async () => {
    const { startAppUpdateWatcher, APP_STALE_FILE_EVENT } = await import('@/lib/app-update-check');
    const check = vi.fn().mockResolvedValue(true);
    const offer = vi.fn();
    const stop = startAppUpdateWatcher({ onUpdateAvailable: offer, checkForNewerBuild: check });
    window.dispatchEvent(new Event(APP_STALE_FILE_EVENT));
    await vi.waitFor(() => expect(offer).toHaveBeenCalledTimes(1));
    expect(check).toHaveBeenCalledTimes(1);
    stop();
  });

  it('a brief download failure on the current build offers nothing (a refresh would bring the same version)', async () => {
    const { startAppUpdateWatcher, APP_STALE_FILE_EVENT } = await import('@/lib/app-update-check');
    const check = vi.fn().mockResolvedValue(false);
    const offer = vi.fn();
    const stop = startAppUpdateWatcher({ onUpdateAvailable: offer, checkForNewerBuild: check });
    window.dispatchEvent(new Event(APP_STALE_FILE_EVENT));
    await vi.waitFor(() => expect(check).toHaveBeenCalledTimes(1));
    await new Promise((r) => setTimeout(r, 10));
    expect(offer).not.toHaveBeenCalled();
    stop();
  });

  it("any failed import() (Vite's preload error, e.g. a service loaded at first use) is the same signal", async () => {
    const { startAppUpdateWatcher, VITE_PRELOAD_ERROR } = await import('@/lib/app-update-check');
    const check = vi.fn().mockResolvedValue(true);
    const offer = vi.fn();
    const stop = startAppUpdateWatcher({ onUpdateAvailable: offer, checkForNewerBuild: check });
    window.dispatchEvent(new Event(VITE_PRELOAD_ERROR));
    await vi.waitFor(() => expect(offer).toHaveBeenCalledTimes(1));
    stop();
    window.dispatchEvent(new Event(VITE_PRELOAD_ERROR));
    await new Promise((r) => setTimeout(r, 10));
    expect(check).toHaveBeenCalledTimes(1);
  });
});

describe('P1587: the launch parameter leaves the address on boot', () => {
  afterEach(() => {
    window.history.replaceState(null, '', '/');
    delete (window as { __installedLaunch?: boolean }).__installedLaunch;
  });

  it('removeInstalledLaunchParam strips pwa=1, keeps the rest, and marks the launch', async () => {
    const { removeInstalledLaunchParam, openedByInstalledLaunch } = await import('@/lib/installed-launch');
    window.history.replaceState(null, '', '/?pwa=1&x=2#h');
    expect(openedByInstalledLaunch()).toBe(false);
    removeInstalledLaunchParam();
    expect(window.location.pathname + window.location.search + window.location.hash).toBe('/?x=2#h');
    expect(openedByInstalledLaunch()).toBe(true);
  });

  it('a link without the parameter is left alone and is not a launch', async () => {
    const { removeInstalledLaunchParam, openedByInstalledLaunch } = await import('@/lib/installed-launch');
    window.history.replaceState(null, '', '/events/x?pwa=0');
    removeInstalledLaunchParam();
    expect(window.location.search).toBe('?pwa=0');
    expect(openedByInstalledLaunch()).toBe(false);
  });
});

