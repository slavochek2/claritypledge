/**
 * P1870 B: a deploy stops renaming files that did not change.
 *   B1 the Sentry release goes into index.html, never into a JS file; inject-only builds never hold a credential;
 *   B2 libraries every opening needs get their own chunks, and the lazy parts of Sentry stay out of the opening.
 * File-name stability itself is measured on real builds (recorded in the spec); these pin the pieces.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  assertInjectOnlyHasNoToken,
  resolveSentryRelease,
  SENTRY_RELEASE_META_NAME as BUILD_META_NAME,
  sentryPluginOptions,
  sentryReleaseMetaPlugin,
} from '@/pwa/sentry-release';
import { readSentryRelease, SENTRY_RELEASE_META_NAME as APP_META_NAME } from '@/lib/sentry-release';
import { lazyChunksInOpening, libraryChunkFor, missingLibraryChunks } from '@/pwa/library-chunks';

const emptyDir = () => mkdtempSync(join(tmpdir(), 'p1870-'));

describe('B1: the release is named in index.html', () => {
  it('the build writes the tag the app reads', () => {
    expect(BUILD_META_NAME).toBe(APP_META_NAME);
    const plugin = sentryReleaseMetaPlugin('abc123');
    const tags = (plugin.transformIndexHtml as () => unknown)();
    expect(tags).toEqual([{ tag: 'meta', attrs: { name: APP_META_NAME, content: 'abc123' }, injectTo: 'head' }]);
    const doc = document.implementation.createHTMLDocument('x');
    doc.head.innerHTML = `<meta name="${APP_META_NAME}" content="abc123">`;
    expect(readSentryRelease(doc)).toBe('abc123');
  });

  it('no release: no tag, and the app reads none', () => {
    expect((sentryReleaseMetaPlugin(undefined).transformIndexHtml as () => unknown)()).toEqual([]);
    expect(readSentryRelease(document.implementation.createHTMLDocument('x'))).toBeUndefined();
  });

  it('keeps the release names Sentry already has: SENTRY_RELEASE, then the commit Vercel built, then git when the plugin runs', () => {
    const git = () => 'git-head';
    expect(resolveSentryRelease({ SENTRY_RELEASE: 'x', VERCEL_GIT_COMMIT_SHA: 'v' }, true, git)).toBe('x');
    expect(resolveSentryRelease({ VERCEL_GIT_COMMIT_SHA: 'v' }, true, git)).toBe('v');
    expect(resolveSentryRelease({}, true, git)).toBe('git-head');
    expect(resolveSentryRelease({}, false, git)).toBeUndefined();
  });

  it('production: the plugin runs with the token and injects no release into the JS files', () => {
    const dir = emptyDir();
    const { release, options } = sentryPluginOptions({ SENTRY_AUTH_TOKEN: 't', VERCEL_GIT_COMMIT_SHA: 'sha1' }, dir);
    expect(release).toBe('sha1');
    expect(options).toMatchObject({ authToken: 't', disable: false, release: { name: 'sha1', inject: false } });
    expect(options.release).not.toHaveProperty('create');
    rmSync(dir, { recursive: true });
  });

  it('local without a token: the plugin is off', () => {
    const dir = emptyDir();
    expect(sentryPluginOptions({}, dir).options.disable).toBe(true);
    rmSync(dir, { recursive: true });
  });

  it('inject-only: injects, creates and uploads nothing, sends no telemetry', () => {
    const dir = emptyDir();
    const { options } = sentryPluginOptions({ SENTRY_INJECT_ONLY: '1', SENTRY_RELEASE: 'r' }, dir);
    expect(options).toMatchObject({
      authToken: undefined,
      disable: false,
      telemetry: false,
      release: { name: 'r', inject: false, create: false, finalize: false },
    });
    rmSync(dir, { recursive: true });
  });

  it('P1917: a Vercel preview injects what production injects, so both measure the same opening; one with a token uploads as before', () => {
    const dir = emptyDir();
    expect(sentryPluginOptions({ VERCEL_ENV: 'preview', VERCEL_GIT_COMMIT_SHA: 's' }, dir).options)
      .toMatchObject({ authToken: undefined, disable: false, telemetry: false, release: { create: false, finalize: false } });
    expect(sentryPluginOptions({ VERCEL_ENV: 'preview', SENTRY_AUTH_TOKEN: 't' }, dir).options).toMatchObject({ authToken: 't', disable: false });
    // Production that lost its token stays off rather than quietly injecting without an upload.
    expect(sentryPluginOptions({ VERCEL_ENV: 'production' }, dir).options.disable).toBe(true);
    rmSync(dir, { recursive: true });
  });

  it('inject-only refuses a token in the environment or in .env.sentry-build-plugin', () => {
    const dir = emptyDir();
    expect(() => sentryPluginOptions({ SENTRY_INJECT_ONLY: '1', SENTRY_AUTH_TOKEN: 'real' }, dir)).toThrow(/SENTRY_AUTH_TOKEN/);
    writeFileSync(join(dir, '.env.sentry-build-plugin'), 'SENTRY_AUTH_TOKEN=x\n');
    expect(() => assertInjectOnlyHasNoToken({}, dir)).toThrow(/\.env\.sentry-build-plugin/);
    rmSync(dir, { recursive: true });
  });
});

describe('B2: library chunks', () => {
  const nm = '/repo/node_modules/';
  it.each([
    [`${nm}react/index.js?commonjs-module`, 'lib-react'],
    [`${nm}react-dom/cjs/react-dom-client.production.js`, 'lib-react'],
    [`${nm}scheduler/index.js`, 'lib-react'],
    [`${nm}react-router/dist/production/index.mjs`, 'lib-react'],
    [`${nm}react-router-dom/dist/index.mjs`, 'lib-react'],
    [`${nm}@supabase/auth-js/dist/module/index.js`, 'lib-supabase'],
    [`${nm}@sentry/react/build/esm/index.js`, 'lib-sentry'],
    [`${nm}@sentry/core/build/esm/currentScopes.js`, 'lib-sentry'],
    [`${nm}@sentry/replay/build/npm/esm/index.js`, 'lib-sentry-lazy'],
    [`${nm}@sentry/replay-canvas/build/npm/esm/index.js`, 'lib-sentry-lazy'],
    [`${nm}@sentry/feedback/build/npm/esm/index.js`, 'lib-sentry-lazy'],
    [`${nm}@sentry-internal/replay/build/npm/esm/index.js`, 'lib-sentry-lazy'],
    [`${nm}@sentry/core/build/esm/utils/debounce.js`, 'lib-sentry-lazy'],
    [`${nm}@sentry/core/build/esm/utils/isSentryRequestUrl.js`, 'lib-sentry-lazy'],
    [`${nm}lucide-react/dist/esm/icons/bell.js`, undefined],
    [`${nm}@radix-ui/react-dialog/dist/index.mjs`, undefined],
    [`${nm}react-remove-scroll/dist/es2015/index.js`, undefined],
    ['/repo/src/main.tsx', undefined],
    ['/repo/src/lib/react-helpers.ts', undefined],
    ['\0vite/preload-helper.js', undefined],
  ])('%s -> %s', (id, chunk) => {
    expect(libraryChunkFor(id)).toBe(chunk);
  });

  it('a nested copy of a package is grouped by the innermost node_modules', () => {
    expect(libraryChunkFor(`${nm}some-lib/node_modules/react/index.js`)).toBe('lib-react');
    expect(libraryChunkFor(`${nm}@supabase/x/node_modules/tslib/tslib.es6.mjs`)).toBeUndefined();
  });

  it('a resolver query or Windows separators do not change the match', () => {
    expect(libraryChunkFor(`${nm}@sentry/core/build/esm/utils/debounce.js?v=abc123`)).toBe('lib-sentry-lazy');
    expect(libraryChunkFor(`${nm}react/index.js?commonjs-module`)).toBe('lib-react');
    expect(libraryChunkFor('C:\\repo\\node_modules\\@supabase\\supabase-js\\dist\\index.mjs')).toBe('lib-supabase');
  });

  it('reports an eager library chunk the opening does not import', () => {
    const chunk = (fileName: string, name: string, imports: string[], isEntry = false) => ({ type: 'chunk' as const, fileName, name, imports, isEntry });
    const bundle = {
      'index.js': chunk('index.js', 'index', ['lib-react.js', 'lib-supabase.js', 'lib-sentry.js'], true),
      'lib-react.js': chunk('lib-react.js', 'lib-react', []),
      'lib-supabase.js': chunk('lib-supabase.js', 'lib-supabase', []),
      'lib-sentry.js': chunk('lib-sentry.js', 'lib-sentry', []),
    };
    expect(missingLibraryChunks(bundle)).toEqual([]);
    bundle['index.js'].imports = ['lib-react.js', 'lib-sentry.js'];
    expect(missingLibraryChunks(bundle)).toEqual(['lib-supabase']);
  });

  it('finds a lazy chunk the opening imports, and passes when it stays lazy', () => {
    const chunk = (fileName: string, name: string, imports: string[], isEntry = false) => ({ type: 'chunk' as const, fileName, name, imports, isEntry });
    const bundle = {
      'index.js': chunk('index.js', 'index', ['lib-sentry.js'], true),
      'lib-sentry.js': chunk('lib-sentry.js', 'lib-sentry', []),
      'lib-sentry-lazy.js': chunk('lib-sentry-lazy.js', 'lib-sentry-lazy', ['lib-sentry.js']),
      'replay.js': chunk('replay.js', 'sentry-replay-lazy', ['lib-sentry-lazy.js']),
    };
    expect(lazyChunksInOpening(bundle)).toEqual([]);
    bundle['lib-sentry.js'].imports = ['lib-sentry-lazy.js'];
    expect(lazyChunksInOpening(bundle)).toEqual(['lib-sentry-lazy.js']);
  });
});
