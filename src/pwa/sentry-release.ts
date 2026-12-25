/**
 * @file sentry-release.ts
 * @description P1870 B1: the Sentry release lives in index.html, never in a JS file. BUILD-TIME ONLY: imported by
 * vite.config.ts, never by the app (the app reads the tag with src/lib/sentry-release.ts).
 *
 * Why: the Sentry build plugin used to prepend `SENTRY_RELEASE={id:"<commit>"}` to every JS file. A file's name is a
 * hash of its content, so every deploy renamed every file, and every returning visitor downloaded the whole app
 * again, even after a deploy that changed only docs. index.html has no hashed name and every navigation fetches it
 * anyway, so the release written there costs nothing. The plugin still adds a debug id to each file, but that id is
 * derived from the file's own content, so it changes only when the file does.
 *
 * Inject-only mode (`SENTRY_INJECT_ONLY=1`): a local build runs the plugin's per-file injection exactly as production
 * does, and never talks to Sentry. Used to check that file names stay the same across releases (P1870 Done-When).
 * A Vercel preview without a token builds this way too (P1917): the injection adds about 0.7 KB to the opening, so a preview
 * without it passed the size limit for a commit whose production build then failed.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

/** Must equal SENTRY_RELEASE_META_NAME in src/lib/sentry-release.ts (asserted by test). */
export const SENTRY_RELEASE_META_NAME = 'sentry-release';

type Env = Record<string, string | undefined>;

/**
 * The release name: an explicit SENTRY_RELEASE, else the commit Vercel built (what the plugin chose by itself before
 * P1870, so release names in Sentry do not change), else, when the plugin runs, the checked-out commit.
 */
export function resolveSentryRelease(env: Env, pluginActive: boolean, gitHead: () => string | undefined = readGitHead): string | undefined {
  return env.SENTRY_RELEASE || env.VERCEL_GIT_COMMIT_SHA || (pluginActive ? gitHead() : undefined) || undefined;
}

function readGitHead(): string | undefined {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * Inject-only mode must never hold a credential: the plugin falls back to SENTRY_AUTH_TOKEN, and reads
 * `.env.sentry-build-plugin` into the environment itself. Throws when either could reach it.
 */
export function assertInjectOnlyHasNoToken(env: Env, cwd: string): void {
  if (env.SENTRY_AUTH_TOKEN) {
    throw new Error('SENTRY_INJECT_ONLY=1 refuses to build with SENTRY_AUTH_TOKEN set: unset it. A test build never uploads to Sentry.');
  }
  if (existsSync(join(cwd, '.env.sentry-build-plugin'))) {
    throw new Error('SENTRY_INJECT_ONLY=1 refuses to build while .env.sentry-build-plugin exists: the Sentry plugin would read a token from it.');
  }
}

/** Options for sentryVitePlugin: production uploads as before; inject-only injects and sends nothing. */
export function sentryPluginOptions(env: Env, cwd: string) {
  const injectOnly = env.SENTRY_INJECT_ONLY === '1' || (env.VERCEL_ENV === 'preview' && !env.SENTRY_AUTH_TOKEN);
  if (injectOnly) assertInjectOnlyHasNoToken(env, cwd);
  const active = injectOnly || Boolean(env.SENTRY_AUTH_TOKEN);
  const release = resolveSentryRelease(env, active);
  return {
    release,
    options: {
      org: env.SENTRY_ORG,
      project: env.SENTRY_PROJECT,
      authToken: injectOnly ? undefined : env.SENTRY_AUTH_TOKEN,
      // Off without a token (local dev), unless inject-only asks for the injection.
      disable: !active,
      // inject: false keeps the release out of every JS file (see the file header).
      release: injectOnly ? { name: release, inject: false, create: false, finalize: false } : { name: release, inject: false },
      ...(injectOnly ? { telemetry: false } : {}),
    },
  };
}

/** Writes `<meta name="sentry-release">` into index.html when there is a release to name. */
export function sentryReleaseMetaPlugin(release: string | undefined): Plugin {
  return {
    name: 'p1870-sentry-release-meta',
    apply: 'build',
    transformIndexHtml() {
      if (!release) return [];
      return [{ tag: 'meta', attrs: { name: SENTRY_RELEASE_META_NAME, content: release }, injectTo: 'head' }];
    },
  };
}
