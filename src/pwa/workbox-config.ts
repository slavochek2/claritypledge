/**
 * @file workbox-config.ts
 * @description P1369: the service worker's caching rules. BUILD-TIME ONLY — imported by
 * vite.config.ts, never by the app. Kept here (not inline in vite.config.ts) so a unit test can
 * evaluate every rule against real request shapes (src/tests/p1369-sw-config.test.ts).
 *
 * The invariants this file carries, and why:
 *
 * 1. THE APP BOOTS OFFLINE, FROM ONE BUILD. The precache holds `index.html` (with a revision) and
 *    exactly the JS the shell statically needs — the entry chunk and its static imports, computed
 *    from the bundle by `createShellPrecache`. A service worker version therefore always has a
 *    shell and that shell's own chunks, from the same build, installed atomically. P1587 adds the
 *    frame parts that load just after opening (FRAME_PART_MODULES: call controls, Tools sheet,
 *    install steps, terms prompt and its two screens), since they are part of every page, not of one route. Lazy route
 *    chunks are NOT precached (nothing is pre-downloaded); they are cached as they are used.
 *    A route whose chunk was never fetched shows "needs a connection" offline (App.tsx
 *    ChunkErrorFallback), never the "Refresh" chunk error, which would loop.
 *
 * 2. P838 HOLDS FOR LINKS AND TABS — a deploy lands on the next online load. Navigations are
 *    NetworkOnly: online, the shell always comes from the network, so it names the newest build's
 *    chunks. Only when the network fails (or hangs past the timeout) does the precached shell
 *    answer. Navigations are never runtime-cached per URL: a URL cached under an older build would
 *    point at chunks the newer worker already deleted — the blank-page failure, offline.
 *
 * 2b. P1587 CHANGES P838 FOR THE INSTALLED APP'S LAUNCH. The home-screen icon opens the manifest's
 *    start_url, which carries INSTALLED_LAUNCH_PARAM. That one navigation is answered from this
 *    worker's precached shell at once, without waiting for the network, so an opening after a
 *    deploy no longer downloads the new main file first. The new build arrives the usual way: the
 *    browser checks sw.js on the navigation, the new worker installs and takes over, and the P1416
 *    check shows "New version available". Links and browser tabs never carry the parameter, so a
 *    link to a page added in the latest deploy still gets the build that knows it.
 *
 * 3. P864 HOLDS — no navigation fallback to a non-precached URL. The fallback is `index.html`,
 *    which IS precached (precacheFallback resolves it through the precache, never a runtime cache).
 *
 * 4. JS chunks are content-hashed and immutable, so they are CacheFirst, with a cap sized for
 *    more than one whole build (a build has ~185 JS files) — the old 30-entry cap evicted the
 *    chunks an offline boot needed.
 *
 * 5. THE SERVICE WORKER NEVER CACHES SUPABASE. Every REST call carries a user's JWT (and maybe a
 *    guest room code); Cache Storage keys by URL and would serve one person's rows to another.
 *    No rule here may match the Supabase host at all — requests no rule matches go straight to
 *    the network. Offline reading of data lives in the app (src/lib/offline-read-cache.ts),
 *    partitioned by auth context.
 */
import type { Plugin } from 'vite';
import type { VitePWAOptions } from 'vite-plugin-pwa';

type WorkboxOptions = NonNullable<VitePWAOptions['workbox']>;
export type RuntimeCachingRule = NonNullable<WorkboxOptions['runtimeCaching']>[number];
type ManifestTransform = NonNullable<WorkboxOptions['manifestTransforms']>[number];

/** More than one whole build (~185 JS files), so an offline boot never finds its chunks evicted. */
export const JS_CACHE_MAX_ENTRIES = 400;

/** The query parameter the installed app's start_url carries (vite.config.ts manifest), and the app removes from
 *  the address bar on boot (src/lib/installed-launch.ts). Written as a literal inside the rule below too (serialized
 *  functions); src/tests/p1587-installed-launch.test.ts keeps the three in step. */
export const INSTALLED_LAUNCH_PARAM = 'pwa';

/** How long a navigation waits for the network before the precached shell answers. Written as a
 *  literal inside the plugin below (serialized functions cannot reference outer constants). */
export const NAVIGATION_NETWORK_TIMEOUT_MS = 4000;

/** The parts of Cache Storage the launch rule uses (the build's types have no DOM library). */
interface CacheStorageLike {
  keys(): Promise<string[]>;
  open(name: string): Promise<{ match(url: string, options: { ignoreSearch: boolean }): Promise<unknown> }>;
}

/**
 * NOTE: urlPattern functions are serialized into sw.js with `toString()` — they must be
 * self-contained (no references to anything outside their own body).
 */
export const runtimeCaching: RuntimeCachingRule[] = [
  // Slides (P1369 Scope v2): the static decks under public/presiN/ (vercel.json redirects /presiN
  // to /presiN/). They are not part of the build — no hashed chunks, no app shell — so caching
  // them per URL cannot bring back a stale shell (P838), and keeping them OUT of the precache
  // keeps a large deck from blocking a new worker's install. NetworkFirst: online always
  // fresh; offline the copy from the last fetch (a visit, or the offline pack's prefetch).
  // Images in a deck go through the images rule; its fonts are in the precache already.
  {
    urlPattern: ({ url, sameOrigin }: { url: URL; sameOrigin: boolean }) =>
      sameOrigin && /^\/presi\d*\/(?:index\.html|[^/]+\.js)?$/.test(url.pathname),
    handler: 'NetworkFirst',
    options: {
      cacheName: 'static-decks',
      networkTimeoutSeconds: 4,
      cacheableResponse: { statuses: [200] },
      expiration: { maxEntries: 20, maxAgeSeconds: 30 * 24 * 60 * 60 },
    },
  },
  // The bare /presiN link (the links menu's "Slides"): online the network answers with Vercel's
  // redirect; offline the redirect is recreated here so the deck's relative paths still resolve.
  {
    urlPattern: ({ url, sameOrigin, request }: { url: URL; sameOrigin: boolean; request: Request }) =>
      sameOrigin && request.mode === 'navigate' && /^\/presi\d*$/.test(url.pathname),
    handler: 'NetworkOnly',
    options: {
      plugins: [
        {
          handlerDidError: async ({ request }: { request: Request }) =>
            Response.redirect(new URL(`${new URL(request.url).pathname}/`, request.url).href, 302),
        },
      ],
    },
  },
  // The installed app's launch (invariant 2b): the precached shell of THIS worker's build at once. Done as
  // NetworkOnly whose request is refused before it is sent, so the same precacheFallback as the rule below answers
  // with this build's index.html. If this worker has no shell precached (it never does after a completed install,
  // but a missing entry must never mean a failed open), the request goes to the network like any navigation.
  {
    urlPattern: ({ url, sameOrigin, request }: { url: URL; sameOrigin: boolean; request: Request }) =>
      sameOrigin && request.mode === 'navigate' && url.pathname === '/' && url.searchParams.get('pwa') === '1',
    handler: 'NetworkOnly',
    options: {
      // Order matters: workbox-build adds plugins in this object's key order, and handlerDidError stops at the first
      // plugin that returns a response. So the precached shell is tried first, then the network.
      precacheFallback: { fallbackURL: 'index.html' },
      plugins: [
        {
          requestWillFetch: async ({ request }: { request: Request }) => {
            let hasShell = false;
            try {
              // Only the precache (workbox-precache-v2-<scope>), never another cache: the fallback reads the precache.
              const store = (globalThis as { caches?: CacheStorageLike }).caches;
              const lookUp = async () => {
                if (!store) return false;
                for (const name of await store.keys()) {
                  if (!name.startsWith('workbox-precache')) continue;
                  const cache = await store.open(name);
                  if (await cache.match('/index.html', { ignoreSearch: true })) return true;
                }
                return false;
              };
              // Bounded (P1848, no wait without a limit): a lookup that does not answer sends the open to the network.
              hasShell = await Promise.race([lookUp(), new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 1500))]);
            } catch {
              hasShell = false;
            }
            if (hasShell) throw new Error('installed launch: answered from the precached shell');
            try {
              if (typeof AbortSignal === 'undefined' || typeof AbortSignal.timeout !== 'function') return request;
              return new Request(request, { signal: AbortSignal.timeout(4000) });
            } catch {
              return request;
            }
          },
          // Reached only when the precached shell did not answer after all: the open goes to the network, never to
          // the browser's own error page while online (P1848).
          handlerDidError: async ({ request }: { request: Request }) => {
            try {
              // Bounded like every wait at opening (P1848): a hung network ends in the browser's error page, not forever.
              return await fetch(request.url, { credentials: 'same-origin', signal: AbortSignal.timeout(10000) });
            } catch {
              return undefined;
            }
          },
        },
      ],
    },
  },
  // Navigations: network, else the precached shell of THIS worker's build (invariants 1–3).
  // workbox-build allows networkTimeoutSeconds only on NetworkFirst, and NetworkFirst would store
  // shells per URL — so the timeout is a plugin that gives the network request an abort signal.
  // If a browser refuses to rebuild a navigation Request, the original is sent without one.
  {
    urlPattern: ({ request }: { request: Request }) => request.mode === 'navigate',
    handler: 'NetworkOnly',
    options: {
      precacheFallback: { fallbackURL: 'index.html' },
      plugins: [
        {
          requestWillFetch: async ({ request }: { request: Request }) => {
            try {
              if (typeof AbortSignal === 'undefined' || typeof AbortSignal.timeout !== 'function') return request;
              return new Request(request, { signal: AbortSignal.timeout(4000) });
            } catch {
              return request;
            }
          },
        },
      ],
    },
  },
  // JS chunks: hashed and immutable → CacheFirst (invariant 4). Same-origin /assets only.
  {
    urlPattern: ({ url, sameOrigin }: { url: URL; sameOrigin: boolean }) =>
      sameOrigin && /^\/assets\/.+\.js$/.test(url.pathname),
    handler: 'CacheFirst',
    options: {
      cacheName: 'js-assets',
      cacheableResponse: { statuses: [200] },
      expiration: {
        maxEntries: JS_CACHE_MAX_ENTRIES,
        maxAgeSeconds: 30 * 24 * 60 * 60,
      },
    },
  },
  // Images — cache first, SAME-ORIGIN ONLY. Never Supabase Storage (invariant 5).
  // A fetch made by the service worker is governed by sw.js's CSP `connect-src`, not the page's
  // `img-src`: intercepting a YouTube thumbnail (i.ytimg.com, img-src only) made every one of
  // them fail to load once the worker was installed — the black video posters of 2026-10-01.
  // Nothing is lost by not intercepting: a cross-origin <img> is a no-cors request, its opaque
  // response is never cacheable here anyway.
  {
    urlPattern: ({ url, sameOrigin }: { url: URL; sameOrigin: boolean }) =>
      sameOrigin && /\.(?:png|jpg|jpeg|webp|gif)$/i.test(url.pathname),
    handler: 'CacheFirst',
    options: {
      cacheName: 'images',
      expiration: {
        maxEntries: 50,
        maxAgeSeconds: 30 * 24 * 60 * 60, // 30 days
      },
    },
  },
  // P1945: the letters of other scripts (src/fonts-languages.css), kept from their first use. Inter and Playfair Display are precached.
  {
    urlPattern: ({ url, sameOrigin }: { url: URL; sameOrigin: boolean }) =>
      sameOrigin && /^\/fonts\/.+\.woff2$/.test(url.pathname),
    handler: 'CacheFirst',
    options: {
      cacheName: 'language-fonts',
      cacheableResponse: { statuses: [200] },
      expiration: { maxEntries: 30, maxAgeSeconds: 365 * 24 * 60 * 60 },
    },
  },
  // Google Fonts stylesheets
  {
    urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/,
    handler: 'CacheFirst',
    options: {
      cacheName: 'google-fonts-stylesheets',
      expiration: {
        maxAgeSeconds: 60 * 60 * 24 * 365, // 1 year
      },
    },
  },
  // Google Fonts webfonts
  {
    urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/,
    handler: 'CacheFirst',
    options: {
      cacheName: 'google-fonts-webfonts',
      expiration: {
        maxEntries: 20,
        maxAgeSeconds: 60 * 60 * 24 * 365, // 1 year
      },
    },
  },
  // Third-party scripts (Sentry, Mixpanel) - Network only
  {
    urlPattern: /^https:\/\/(cdn\.mxpnl\.com|api-eu\.mixpanel\.com|.*\.sentry\.io)\/.*/,
    handler: 'NetworkOnly',
  },
  // Supabase: deliberately NO rule (invariant 5). Unmatched requests are not intercepted.
];

/** P1945: the font files only some languages need: never in the first download, kept by the rule above once used. */
export const isLanguageFont = (url: string): boolean =>
  /^fonts\/noto-.+\.woff2$/.test(url);

/**
 * Invariant 1: precache exactly the shell's own JS. A Vite plugin records the entry chunk and its
 * static-import closure from the final bundle; the manifest transform then drops every other JS
 * file from the precache manifest (CSS, fonts, SVG and index.html pass through untouched).
 */
/**
 * P1587: parts of the frame around every page that load just after the app opens instead of with it. They join the
 * shell precache (downloaded by the worker in the background, never on the opening's path) so an installed app that
 * opened its own version after a deploy, or a phone that went offline early, still has its call controls, its Tools
 * sheet, its install steps and its terms prompt. Matched against the module that starts each chunk. Not every lazy
 * import: route pages stay out on purpose (invariant 1).
 */
export const FRAME_PART_MODULES = [
  'src/app/contexts/call-layer-overlays.tsx',
  'src/app/components/layout/event-links-sheet.tsx',
  'src/app/components/pwa/ios-install-drawer.tsx',
  'src/app/content/terms-prompt.ts',
  'src/app/components/live-meeting/terms-update-dialog.tsx',
  'src/app/components/legal/terms-notice-banner.tsx',
  'src/app/components/session/room-capture-bar.tsx',
  'src/app/components/session/capture-notices.tsx',
] as const;

export function createShellPrecache(): { plugin: Plugin; manifestTransform: ManifestTransform } {
  const shell = new Set<string>();
  /** The module that starts each shell chunk, so a failure names code, not a hash. */
  const startsWith = new Map<string, string>();

  const plugin: Plugin = {
    name: 'p1369-shell-precache',
    apply: 'build',
    generateBundle(_options, bundle) {
      shell.clear();
      const visit = (fileName: string) => {
        if (shell.has(fileName)) return;
        const out = bundle[fileName];
        if (!out || out.type !== 'chunk') return;
        shell.add(fileName);
        if (out.facadeModuleId) startsWith.set(fileName, out.facadeModuleId);
        for (const dep of out.imports) visit(dep);
      };
      for (const out of Object.values(bundle)) {
        if (out.type === 'chunk' && out.isEntry) visit(out.fileName);
      }
      // The modules a chunk holds; its starting module is not always set (a chunk loaded only by import() can lack it).
      const holds = (out: (typeof bundle)[string], m: string) =>
        out.type === 'chunk' && [out.facadeModuleId ?? '', ...(out.moduleIds ?? [])].some((id) => id.endsWith(m));
      const parts = Object.values(bundle).filter((out) => FRAME_PART_MODULES.some((m) => holds(out, m)));
      // A part missing from the build (renamed or moved) must fail here, not be silently absent offline.
      const found = FRAME_PART_MODULES.filter((m) => parts.some((out) => holds(out, m)));
      const lost = FRAME_PART_MODULES.filter((m) => !found.includes(m));
      if (lost.length) {
        const message = `p1369-shell-precache: frame parts with no chunk of their own: ${lost.join(', ')}`;
        // Printed as well as thrown: the service-worker plugin's closing step still runs and its error would hide this one.
        console.error(`\n${message}\n`);
        this.error(message);
      }
      for (const out of parts) visit(out.fileName);
    },
  };

  const manifestTransform: ManifestTransform = async (entries) => {
    if (shell.size === 0) {
      // Without the shell's chunks precached, an offline boot of this build would be a blank page.
      throw new Error('p1369-shell-precache: the shell chunk set was never computed');
    }
    const manifest = entries.filter((e) => (!e.url.endsWith('.js') || shell.has(e.url)) && !isLanguageFont(e.url));
    const missing = [...shell].filter((f) => !manifest.some((e) => e.url === f));
    if (missing.length) {
      throw new Error(`p1369-shell-precache: shell chunks absent from the precache glob: ${missing.map((f) => `${f} (${startsWith.get(f) ?? 'shared chunk'})`).join(', ')}`);
    }
    return { manifest, warnings: [] };
  };

  return { plugin, manifestTransform };
}
