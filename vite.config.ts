// P1672: first import, so this worktree's TEST lane (if it holds one) is in process.env before anything reads it.
import './scripts/lib/test-lane-apply.mjs'
import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import { sentryVitePlugin } from '@sentry/vite-plugin'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'path'
import { fileURLToPath } from 'url'
import { createReadStream, existsSync, statSync } from 'node:fs'
import { runtimeCaching, createShellPrecache } from './src/pwa/workbox-config'
import { appBuildFingerprintPlugin } from './src/pwa/app-build-fingerprint'
import { worktreeSlot, portForSlot } from './scripts/lib/worktree-port.mjs'
import { refuseHostedTestRun } from './scripts/lib/hosted-test-guard.mjs'
import { sizeTestWorkers, configShouldSize, dropInvalidMaxWorkersEnv } from './scripts/lib/test-worker-share.mjs'
import { UNIT_TEST_ENV } from './src/tests/unit-test-env'
import { testFunctionsCheckPlugin } from './src/dev/test-functions-plugin'
import { prerenderPlugin } from './scripts/prerender/plugin'
import { i18nLoaderPlugin, i18nPlugin } from './scripts/i18n/vite-plugin'
import { entrySizeBudgetPlugin } from './src/pwa/entry-size-budget'
import { sentryPluginOptions, sentryReleaseMetaPlugin } from './src/pwa/sentry-release'
import { libraryChunkFor, libraryChunksGuardPlugin } from './src/pwa/library-chunks'

// P1666: a unit run sees the same VITE_* values on a laptop as in CI, which has no env file and
// no exports. envDir:false (below) keeps env files out; this drops VITE_* values exported in the
// shell, which Vite would otherwise pass straight into import.meta.env. A test that needs one stubs it.
if (process.env.VITEST) {
  const dropped = Object.keys(process.env).filter((k) => k.startsWith('VITE_') && !(k in UNIT_TEST_ENV))
  for (const k of dropped) Reflect.deleteProperty(process.env, k)
  if (dropped.length) console.warn(`[P1666] unit run ignores shell-exported ${dropped.join(', ')}`)
}

// P1676: a flagless unit run sizes its workers to the machine (other runs already going), instead of
// vitest's cores-1. Only under vitest, never on CI, never when the caller chose a count (--maxWorkers
// or VITEST_MAX_WORKERS: vitest gives both precedence over config), never inside a worker process.
// Computed once per process: vitest may load this file more than once. Any failure yields 1 worker,
// never "unset" (vitest reads a falsy maxWorkers as unset and uses cores - 1).
function unitTestMaxWorkers(): { maxWorkers?: number } {
  // An invalid VITEST_MAX_WORKERS would beat the share (vitest applies it after config, as unset);
  // removed locally only, never on CI or in a worker. Unit-tested in p1676 tests.
  dropInvalidMaxWorkersEnv(process.env)
  if (!configShouldSize(process.env, process.argv)) return {} // guards unit-tested in p1676 tests
  const g = globalThis as { __p1676Workers?: number }
  if (g.__p1676Workers === undefined) {
    try {
      g.__p1676Workers = sizeTestWorkers()
    } catch (err) {
      console.warn(`[P1676] worker sizing failed, using 1: ${String(err)}`)
      g.__p1676Workers = 1
    }
  }
  return { maxWorkers: g.__p1676Workers }
}

// ES Module equivalent of __dirname
const __dirname = path.dirname(fileURLToPath(import.meta.url))

// Auto-detect worktree slot and port from cwd.
// P1480: both come from scripts/lib/worktree-port.mjs, the one definition shared with
// playwright.config.ts, e2e/save-auth.ts and scripts/check-worktree-env.sh.
// Returns slot name (e.g. "w1", "w2", "legacy3", a named worktree) or null for main repo
function getWorktreeSlot(): string | null {
  return worktreeSlot(process.cwd())
}

// Main repo: 5001; worktrees w1..w49 get one port per slot in hundreds (w1 is 5100, w10 is 6050,
// w20 is 7050, since a browser-refused or macOS-reserved port shifts by 50); named worktrees
// 5811-5889. The rule lives only in scripts/lib/worktree-port.mjs (P1480, P1705).
function getPort(): number {
  return portForSlot(getWorktreeSlot())
}

// Isolate Vite dep cache per worktree to prevent concurrent corruption
function getCacheDir(): string {
  const slot = getWorktreeSlot()
  // P1607: the load driver runs several dev servers from one checkout; each needs its own dep cache.
  const lt = /^[1-9]$/.test(process.env.E2E_LOADTEST ?? '') ? `-lt${process.env.E2E_LOADTEST}` : ''
  return (slot ? `node_modules/.vite-${slot}` : 'node_modules/.vite') + lt
}

// P1369: records the shell's JS chunks at bundle time for the service worker's precache.
const shellPrecache = createShellPrecache()

// P1870 B1: the Sentry release goes into index.html, not into every JS file (src/pwa/sentry-release.ts).
const sentry = sentryPluginOptions(process.env, __dirname)

// https://vite.dev/config/
export default defineConfig({
  cacheDir: getCacheDir(),
  // P1666: a unit run loads no env file, since CI has none. A developer's .env.local once made a
  // test pass locally and fail in CI for two days. Unit tests take their VITE_* values from
  // test.env below; the dev server and build keep the default (the integration lane has its own config).
  ...(process.env.VITEST ? { envDir: false as const } : {}),
  // Pre-bundle all heavy deps so Vite never re-optimizes mid-session (prevents 504 "Outdated Optimize Dep")
  optimizeDeps: {
    // Crawl lazy-loaded entry points so their deps are discovered before any request arrives.
    // Without this, dynamic imports only discovered at runtime trigger re-optimization mid-session.
    entries: [
      'src/App.tsx',
      'src/app/pages/clarity-live-page.tsx',
    ],
    include: [
      'react',
      'react-dom',
      'react-dom/client',
      'react-router-dom',
      '@supabase/supabase-js',
      '@sentry/react',
      'marked',
      'lucide-react',
      '@radix-ui/react-dialog',
      '@radix-ui/react-dropdown-menu',
      '@radix-ui/react-accordion',
      '@radix-ui/react-tooltip',
      '@radix-ui/react-scroll-area',
      '@radix-ui/react-slider',
      '@radix-ui/react-checkbox',
      '@radix-ui/react-label',
      '@radix-ui/react-slot',
      'class-variance-authority',
      'clsx',
      'react-helmet-async',
      'canvas-confetti',
      'qrcode.react',
      'html-to-image',
      'sonner',
      'tailwind-merge',
      'vaul',
      'katex',
    ],
    holdUntilCrawlEnd: true, // Wait for full crawl — prevents 504 if a dep is missing from include list
  },
  server: {
    port: getPort(),
    strictPort: true, // Fail if port is already in use
    host: true, // Bind to 0.0.0.0 so 127.0.0.1 and local network IP also work
    // This enables two-party /verify: localhost:5001 (creator) and 127.0.0.1:5001 (listener)
    // have separate localStorage → can hold two different Supabase auth sessions simultaneously
  },
  build: {
    sourcemap: 'hidden', // Required for Sentry source maps
    chunkSizeWarningLimit: 1400, // heic2any is ~1353kB, lazy-loaded so no perf impact
    // P1870 B2: libraries every opening needs keep their own file names when only our code changes.
    rollupOptions: { output: { manualChunks: libraryChunkFor } },
  },
  plugins: [
    // P1606: a dev server aimed at hosted TEST is refused while self-hosted is active. Dev server
    // only: build, preview and vitest are untouched.
    {
      name: 'p1606-hosted-test-guard',
      configResolved(config) {
        const isPreview = (config as { isPreview?: boolean }).isPreview || process.argv[2] === 'preview'
        if (config.command !== 'serve' || isPreview) return
        refuseHostedTestRun({ url: config.env.VITE_SUPABASE_URL, surface: 'dev-server' })
      },
    },
    // P1705: dev server only. Runs the TEST functions check at start and every 30 minutes, in the
    // background, and pushes the result to the page. Skips itself under Vitest, Playwright and the load driver.
    testFunctionsCheckPlugin({ repoDir: __dirname }),
    // P1685: media not yet uploaded to the public bucket sits in a gitignored folder OUTSIDE public/, so a build never
    // packages it. The dev server alone serves it at /local-media/* (with Range, so a video can seek).
    {
      name: 'p1685-local-media',
      apply: 'serve',
      configureServer(server) {
        const root = path.resolve(__dirname, '.local-media')
        server.middlewares.use('/local-media', (req, res, next) => {
          let rel: string
          try {
            rel = decodeURIComponent((req.url ?? '').split('?')[0] ?? '')
          } catch {
            return next() // malformed %-escape
          }
          const file = path.resolve(root, `.${rel}`)
          if (!file.startsWith(root + path.sep) || !existsSync(file) || !statSync(file).isFile()) return next()
          const size = statSync(file).size
          const type = file.endsWith('.mp4') ? 'video/mp4' : file.endsWith('.jpg') ? 'image/jpeg' : 'application/octet-stream'
          res.setHeader('Content-Type', type)
          res.setHeader('Accept-Ranges', 'bytes')
          const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '')
          let span: { start: number; end: number } | undefined
          if (range && (range[1] || range[2])) {
            if (!range[1]) {
              // bytes=-N is the last N bytes
              span = { start: Math.max(0, size - Number(range[2])), end: size - 1 }
            } else {
              span = { start: Number(range[1]), end: range[2] ? Math.min(Number(range[2]), size - 1) : size - 1 }
            }
            if (span.start >= size || span.start > span.end) {
              res.statusCode = 416
              res.setHeader('Content-Range', `bytes */${size}`)
              res.end()
              return
            }
          }
          if (span) {
            res.statusCode = 206
            res.setHeader('Content-Range', `bytes ${span.start}-${span.end}/${size}`)
            res.setHeader('Content-Length', span.end - span.start + 1)
          } else {
            res.setHeader('Content-Length', size)
          }
          const stream = createReadStream(file, span)
          stream.on('error', () => { if (!res.headersSent) res.statusCode = 500; res.end() })
          stream.pipe(res)
        })
      },
    },
    // P1416: <meta name="app-build"> — a fingerprint of the app's own inputs, so the update prompt
    // ignores deploys that change nothing users run (docs, skills, tests). Build only.
    appBuildFingerprintPlugin(__dirname),
    // Dev-only: serve any static deck under public/<name>/ at its clean URL
    // (e.g. /presi, /presi2, future /presiN), matching the Vercel /<name> →
    // /<name>/ redirect + static-file serving. Without this, Vite hands /<name>/
    // to the SPA router, which 404s. Triggers ONLY when public/<name>/index.html
    // actually exists, so real SPA routes (/manifesto, /blog, …) are untouched.
    // No effect on the production build.
    {
      name: 'serve-static-decks',
      configureServer(server) {
        const publicDir = path.resolve(__dirname, 'public')
        server.middlewares.use((req, res, next) => {
          const [pathname, query] = (req.url || '').split('?')
          // single path segment of [a-z0-9-], optional trailing slash
          const m = /^\/([a-z0-9][a-z0-9-]*)\/?$/.exec(pathname || '')
          if (m && existsSync(path.join(publicDir, m[1], 'index.html'))) {
            const name = m[1]
            // bare /<name> → /<name>/ so the deck's RELATIVE asset paths
            // (gsap.min.js, fonts/) resolve to /<name>/* and not the site root.
            if (pathname === `/${name}`) {
              res.statusCode = 302
              res.setHeader('Location', `/${name}/` + (query ? `?${query}` : ''))
              res.end()
              return
            }
            req.url = `/${name}/index.html` + (query ? `?${query}` : '')
          }
          next()
        })
      },
    },
    // Fail build early if required env vars are missing (catches Vercel misconfig)
    {
      name: 'env-validate',
      enforce: 'pre',
      configResolved(config) {
        if (config.command !== 'build' || process.env.VITEST) return
        const required = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY']
        const missing = required.filter(k => !config.env[k])
        if (missing.length) {
          throw new Error(`Missing required env vars: ${missing.join(', ')}. Check .env.local (local) or Vercel env vars (deploy).`)
        }
      },
    },
    i18nPlugin(), // P1945: translation macros and catalogs; before react(), which would compile the JSX away
    i18nLoaderPlugin(),
    react(),
    shellPrecache.plugin,
    // Sentry plugin uploads source maps during build. Only runs when SENTRY_AUTH_TOKEN is available (production
    // builds), or with SENTRY_INJECT_ONLY=1, which injects as production does and uploads nothing (P1870).
    sentryVitePlugin(sentry.options),
    // P1870 B1: <meta name="sentry-release">, read by Sentry.init in src/main.tsx.
    sentryReleaseMetaPlugin(sentry.release),
    // PWA configuration
    VitePWA({
      injectRegister: 'script-defer', // P553: defer SW registration to avoid blocking first paint
      registerType: 'autoUpdate',
      manifest: {
        name: 'ClarityPledge',
        short_name: 'Clarity',
        description: 'Verify shared understanding before you agree or disagree on high-stakes matters.',
        // P1587: the id pins the installed app's identity to what it was when start_url was '/', so existing installs
        // keep working; the launch parameter lets the service worker open the installed version at once
        // (src/pwa/workbox-config.ts, invariant 2b). Must match INSTALLED_LAUNCH_PARAM there.
        id: '/',
        start_url: '/?pwa=1',
        scope: '/',
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#ffffff',
        theme_color: '#2563eb',
        icons: [
          {
            src: '/icons/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icons/icon-maskable-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'maskable',
          },
          {
            src: '/icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
        categories: ['productivity', 'business'],
        // P1738 Solution 11: names the store app, so Chrome can report it installed (getInstalledRelatedApps) for
        // the "open the app" banner. prefer_related_applications stays unset: the web install is offered as before (D12).
        related_applications: [{ platform: 'play', id: process.env.VITE_STORE_APP_PACKAGE || 'com.claritypledge.app' }],
        lang: 'en',
      },
      workbox: {
        skipWaiting: true,
        clientsClaim: true,
        // P1369: the precache is the offline app shell — index.html (revisioned) plus exactly the
        // JS the shell statically imports (filtered by shellPrecache.manifestTransform; lazy route
        // chunks are cached as they are used), with CSS/SVG/fonts as before. One service-worker
        // version = one build's shell and chunks, installed atomically, so offline the shell never
        // points at chunks that aren't there. P838 still holds: navigations are NetworkOnly online
        // (see src/pwa/workbox-config.ts), so a deploy lands on the next online load; the precached
        // shell answers only when the network fails. A failed install (e.g. a 503 during Vercel CDN
        // propagation) leaves the previous worker and its own consistent shell in place.
        globPatterns: ['**/*.{css,svg,woff,woff2}', 'index.html', 'assets/**/*.js'],
        // Workbox silently skips files over 2 MiB; the shell's entry chunk passed that (2.1 MB) and failed the build.
        maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
        manifestTransforms: [shellPrecache.manifestTransform],
        // P838 with index.html precached: Workbox's precache route is registered FIRST and, by
        // default, maps a navigation to "/" onto the precached index.html — cache-first, so the
        // home page would keep serving the previous build after a deploy. null turns that
        // mapping off; the navigation rule decides (network, precached shell only offline).
        directoryIndex: null,
        // P864: no NavigationRoute. The offline fallback is the navigation rule's
        // precacheFallback to 'index.html' — a precached URL — in src/pwa/workbox-config.ts.
        // (vite-plugin-pwa's default navigateFallback would serve the precached shell for EVERY
        // navigation, online too, which would revert P838.)
        navigateFallback: null,
        // Runtime caching rules — and the rule that none of them may touch Supabase — live in
        // src/pwa/workbox-config.ts, where src/tests/p1369-sw-config.test.ts checks them.
        runtimeCaching,
        // P1711 D21: a click on an incoming-call notification focuses an open tab of the site, or opens the chat.
        // P1812: browser push (messages, rings, endings) and the clicks on them.
        importScripts: ['/call-notify-sw.js', '/push-sw.js'],
      },
      devOptions: {
        enabled: false, // Don't run SW in dev
      },
    }),
    // P1587: the build fails when the code every opening downloads passes its size limit.
    entrySizeBudgetPlugin(),
    // P1870 B2: a library chunk that must stay lazy (Sentry's replay) never becomes part of the opening.
    libraryChunksGuardPlugin(),
    // P1765: last, so the service worker's file list exists first. Writes dist/filled/<page>.html.
    prerenderPlugin(),
  ],
  resolve: {
    // Prevent duplicate React instances when worktree node_modules/ exists
    dedupe: ['react', 'react-dom', 'react-router-dom'],
    alias: {
      '@': path.resolve(__dirname, './src'),
      '@components': path.resolve(__dirname, './src/components'),
      'pages': path.resolve(__dirname, './src/pages'),
      '@lib': path.resolve(__dirname, './src/lib'),
      '(components)': path.resolve(__dirname, './src/(components)'),
    }
  },
  test: {
    globals: true,
    environment: 'jsdom',
    pool: 'forks', // Prevents vi.mock() state leaking between test files
    ...unitTestMaxWorkers(), // P1676
    // P1570: under the full suite (650+ files in parallel forks) a cold first render can pass vitest's
    // 5000ms default while the same test passes alone; 15s absorbs harness load, a real hang still fails.
    testTimeout: 15000,
    setupFiles: './src/tests/setup.tsx',
    // P1710: keep the real console in workers. Vitest's intercepting console sends each log to the main
    // process over RPC; a log fired while a worker closes failed whole full-suite runs with every test passing.
    disableConsoleIntercept: true,
    env: { ...UNIT_TEST_ENV }, // P1666: the only VITE_* values a unit run sees
    exclude: [
      '**/node_modules/**',
      '**/dist/**',
      '**/cypress/**',
      '**/.{idea,git,cache,output,temp}/**',
      '**/{karma,rollup,webpack,vite,vitest,jest,ava,babel,nyc,cypress,tsup,build,eslint,prettier}.config.*',
      '**/e2e/**',
      // Live TEST-project lane — real credentials + network. Run it with
      // `npm run test:integration` (src/tests/integration/vitest.config.ts). The default
      // run is offline by design: CI has no Supabase credentials.
      '**/src/tests/integration/**',
      '**/.claude/**',
      '**/.local/**',
      '**/.private/**', // gitignored scratch (benchmarks, held-out Playwright specs) — never unit tests
      '**/tools/**', // Exclude tools (kanban has its own test suite)
      '**/supabase/functions/**', // Deno modules — not compatible with vitest/Node
    ],
  },
})
