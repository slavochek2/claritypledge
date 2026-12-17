/**
 * @file library-chunks.ts
 * @description P1870 B2: the libraries every opening needs get files of their own, so a deploy that changes only our
 * code leaves them cached. BUILD-TIME ONLY: imported by vite.config.ts (`build.rollupOptions.output.manualChunks`).
 *
 * Every library here is already in the opening's closure (the entry and its static imports), and its chunk is still
 * statically imported by the entry, so the P1587 budget counts it and the P1369 shell precache picks it up.
 *
 * Rules for adding a library, each learned by measurement:
 *   - A manual chunk takes EVERY module whose id matches, and everything those modules import that no other manual
 *     chunk claims. A library with parts only lazy routes use would make those parts eager. That is why icon sets
 *     (lucide-react: one module per icon) and the per-widget UI kits are not here.
 *   - Sentry's session replay is lazy (P1587, src/lib/sentry-replay-lazy.ts). @sentry/browser re-exports it, so naming
 *     Sentry without giving replay its own chunk pulls replay into the opening (measured: 510.5 KiB, over the budget).
 *   - Our own code (src/) never goes into a library chunk: the entry stays where it is (P1257, P1587).
 * After any change here, compare the opening's module list before and after (P1870 Done-When).
 */
import type { Plugin } from 'vite';

/**
 * Parts of Sentry the opening never runs. @sentry/browser imports them all, so unclaimed they would join lib-sentry
 * and load with every opening. Their own chunk is imported only by the lazy replay file. Both spellings: Sentry 10
 * publishes them as @sentry/*, earlier versions as @sentry-internal/*.
 */
const SENTRY_LAZY_PACKAGES = new Set([
  '@sentry/replay',
  '@sentry/replay-canvas',
  '@sentry/feedback',
  '@sentry-internal/replay',
  '@sentry-internal/replay-canvas',
  '@sentry-internal/feedback',
]);

/**
 * @sentry/core files only replay uses. Rollup gives a manual chunk every static dependency of its modules, and
 * @sentry/browser reaches all of @sentry/core through its re-export index, so no import-graph rule can tell these
 * apart from the core the opening runs: they are named. Measured against the unsplit build (P1870): these two were
 * the only modules the split added to the opening. Naming one the opening does use makes lib-sentry import
 * lib-sentry-lazy, and libraryChunksGuardPlugin below fails the build; a new replay-only file after a Sentry
 * upgrade lands in the opening silently (small), and the module-list comparison shows it.
 */
const SENTRY_CORE_LAZY_FILES = ['/build/esm/utils/debounce.js', '/build/esm/utils/isSentryRequestUrl.js'];

/** Chunks that must never be part of the opening (checked by libraryChunksGuardPlugin). */
export const LIBRARY_LAZY_CHUNKS = ['lib-sentry-lazy'];

/**
 * Chunks the opening must import (checked by libraryChunksGuardPlugin). If an id stops matching (a renamed package, a
 * new id shape), the library falls back into the entry and its name changes on every deploy: the build fails instead.
 */
export const LIBRARY_EAGER_CHUNKS = ['lib-react', 'lib-supabase', 'lib-sentry'];

/** Library chunk name for a module id, or undefined to leave the module where Rollup puts it. */
export function libraryChunkFor(rawId: string): string | undefined {
  // Compared as a path: a resolver query (`?commonjs-module`, `?v=`) and Windows separators are not part of it.
  const id = rawId.replace(/\\/g, '/').split('?')[0] ?? '';
  const at = id.lastIndexOf('/node_modules/');
  if (at === -1) return undefined;
  const rest = id.slice(at + '/node_modules/'.length);
  const parts = rest.split('/');
  const pkg = parts[0]?.startsWith('@') ? `${parts[0]}/${parts[1] ?? ''}` : parts[0] ?? '';
  const inPackage = rest.slice(pkg.length);

  if (SENTRY_LAZY_PACKAGES.has(pkg)) return 'lib-sentry-lazy';
  if (pkg === '@sentry/core' && SENTRY_CORE_LAZY_FILES.includes(inPackage)) return 'lib-sentry-lazy';
  if (pkg.startsWith('@sentry/') || pkg.startsWith('@sentry-internal/')) return 'lib-sentry';
  if (pkg.startsWith('@supabase/')) return 'lib-supabase';
  if (['react', 'react-dom', 'scheduler', 'react-router', 'react-router-dom'].includes(pkg)) return 'lib-react';
  return undefined;
}

interface ChunkLike {
  type: 'chunk' | 'asset';
  name?: string;
  fileName: string;
  isEntry?: boolean;
  imports?: string[];
}

/** Files of the opening: the entry and every chunk it reaches through static imports. */
function openingFiles(bundle: Record<string, ChunkLike>): Set<string> {
  const seen = new Set<string>();
  const visit = (fileName: string) => {
    const out = bundle[fileName];
    if (seen.has(fileName) || !out || out.type !== 'chunk') return;
    seen.add(fileName);
    for (const dep of out.imports ?? []) visit(dep);
  };
  for (const out of Object.values(bundle)) if (out.type === 'chunk' && out.isEntry) visit(out.fileName);
  return seen;
}

/** Names of the lazy library chunks the entry reaches through static imports (empty when the split is right). */
export function lazyChunksInOpening(bundle: Record<string, ChunkLike>, lazy: string[] = LIBRARY_LAZY_CHUNKS): string[] {
  return [...openingFiles(bundle)].filter((f) => lazy.includes(bundle[f]?.name ?? ''));
}

/** Eager library chunks the opening does not import (empty when the split is right). */
export function missingLibraryChunks(bundle: Record<string, ChunkLike>, eager: string[] = LIBRARY_EAGER_CHUNKS): string[] {
  const names = new Set([...openingFiles(bundle)].map((f) => bundle[f]?.name));
  return eager.filter((n) => !names.has(n));
}

/** Fails the build when a chunk that must stay lazy became part of the opening. */
export function libraryChunksGuardPlugin(): Plugin {
  return {
    name: 'p1870-library-chunks-guard',
    apply: 'build',
    generateBundle(_options, bundle) {
      const chunks = bundle as unknown as Record<string, ChunkLike>;
      const eager = lazyChunksInOpening(chunks);
      const missing = missingLibraryChunks(chunks);
      const problems = [
        ...(eager.length
          ? [`${eager.join(', ')} must stay lazy but the opening now imports it. A module named in ` +
            'src/pwa/library-chunks.ts (SENTRY_CORE_LAZY_FILES) is used by the opening: remove it from the list.']
          : []),
        ...(missing.length
          ? [`${missing.join(', ')} missing from the opening: libraryChunkFor no longer matches those libraries, so ` +
            'they fell back into the entry and would be downloaded again on every deploy.']
          : []),
      ];
      if (problems.length) {
        const message = `P1870: ${problems.join(' ')}`;
        // Printed as well as thrown: a failed build still runs the service-worker plugin's closing step, whose own
        // error can be what the build reports, hiding this one (same as src/pwa/entry-size-budget.ts).
        console.error(`\n${message}\n`);
        this.error(message);
      }
    },
  };
}
