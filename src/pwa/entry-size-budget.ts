/**
 * @file entry-size-budget.ts
 * @description P1587: the build fails when the main file (the entry chunk and every chunk it statically imports,
 * which every opening of the app downloads before anything shows) grows past the budget, compressed.
 * BUILD-TIME ONLY — imported by vite.config.ts.
 *
 * Why the whole closure and not one file: moving code into another eagerly loaded chunk saves nothing, so the
 * budget counts everything fetched before the first route's own code (P1587 B3).
 *
 * Why gzip: it is what a phone downloads (Vercel serves gzip or brotli; brotli is within a few percent).
 * The target is 450 KB, set by the founder from the 2026-12 measurement (the file was 666 KB, 431 KB in
 * October). The limit is 480 KB, raised from 460 by the founder: 460 was set from builds without the error reporting
 * that only production switches on (about 48 KB), and production measured 466 KB. Every build now includes that code
 * (src/main.tsx, `sentryDsn`), so previews and local builds measure what production ships. Going past the limit means
 * moving code out of the opening, or a founder decision to raise the number here.
 */
import { gzipSync } from 'node:zlib';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

export const ENTRY_GZIP_TARGET_BYTES = 450 * 1024;
export const ENTRY_GZIP_LIMIT_BYTES = 480 * 1024;

interface ChunkLike {
  type: 'chunk' | 'asset';
  fileName: string;
  isEntry?: boolean;
  imports?: string[];
  code?: string;
}

/** The entry chunk(s) and every chunk they reach through static imports: the files every opening loads. */
export function entryClosureFiles(bundle: Record<string, Omit<ChunkLike, 'code'>>): Set<string> {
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

/** The entry chunk(s) and their static-import closure, with each file's gzipped size. */
export function entryClosureSizes(bundle: Record<string, ChunkLike>): { file: string; gzip: number }[] {
  return [...entryClosureFiles(bundle)].map((file) => ({ file, gzip: gzipSync(bundle[file].code ?? '').length }));
}

export function checkEntrySize(
  bundle: Record<string, ChunkLike>,
  limit = ENTRY_GZIP_LIMIT_BYTES,
): { ok: boolean; total: number; message: string } {
  const files = entryClosureSizes(bundle);
  const total = files.reduce((sum, f) => sum + f.gzip, 0);
  const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
  const list = files.sort((a, b) => b.gzip - a.gzip).map((f) => `  ${kb(f.gzip)}  ${f.file}`).join('\n');
  const message =
    total > limit
      ? `P1587 entry size budget: the code every opening downloads is ${kb(total)} compressed, over the ${kb(limit)} limit ` +
        `(target ${kb(ENTRY_GZIP_TARGET_BYTES)}).\nMove code that is not needed to open the app out of it ` +
        `(a lazy import), or raise the limit in src/pwa/entry-size-budget.ts with a founder decision.\n${list}`
      : `P1587 entry size budget: ${kb(total)} compressed (limit ${kb(limit)}).`;
  return { ok: total <= limit, total, message };
}

export function entrySizeBudgetPlugin(): Plugin {
  return {
    name: 'p1587-entry-size-budget',
    apply: 'build',
    // writeBundle, reading the files as written: at generateBundle the entry is still missing what later steps add
    // (the preload map, Sentry's debug ids), measured 18 KB compressed short of the file a phone downloads.
    // Last and alone (`order: 'post'`, `sequential`): Rollup runs this hook in parallel across plugins, and a plugin that
    // rewrites chunk files here must have finished before they are measured.
    writeBundle: {
      order: 'post',
      sequential: true,
      handler(options, bundle) {
      const dir = options.dir ?? 'dist';
      const files: Record<string, ChunkLike> = {};
      for (const [name, out] of Object.entries(bundle)) {
        if (out.type !== 'chunk') continue;
        let code = out.code;
        try {
          code = readFileSync(join(dir, out.fileName), 'utf8');
        } catch {
          /* not on disk: measure the in-memory code */
        }
        files[name] = { type: 'chunk', fileName: out.fileName, isEntry: out.isEntry, imports: out.imports, code };
      }
      const result = checkEntrySize(files);
      if (!result.ok) {
        // Printed as well as thrown: a failed build still runs the service-worker plugin's closing step, whose own
        // error can be what the build then reports, hiding this one.
        console.error(`\n${result.message}\n`);
        this.error(result.message);
      }
      this.info(result.message);
      },
    },
  };
}
