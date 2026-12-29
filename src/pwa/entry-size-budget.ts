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
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Plugin } from 'vite';

export const ENTRY_GZIP_TARGET_BYTES = 450 * 1024;
export const ENTRY_GZIP_LIMIT_BYTES = 480 * 1024;
/**
 * P1975: when this variable holds a path, the build writes its measurement there as JSON. The commit check sets it to a
 * path only that check knows, so it reads its own build and no one else's. Unset (every production and preview build):
 * nothing is written.
 */
export const ENTRY_SIZE_REPORT_ENV = 'ENTRY_SIZE_REPORT_PATH';

export interface EntrySizeResult {
  ok: boolean;
  total: number;
  limit: number;
  files: { file: string; gzip: number }[];
  message: string;
}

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
): EntrySizeResult {
  const files = entryClosureSizes(bundle).sort((a, b) => b.gzip - a.gzip);
  const total = files.reduce((sum, f) => sum + f.gzip, 0);
  const kb = (n: number) => `${(n / 1024).toFixed(1)} KB`;
  const list = files.map((f) => `  ${kb(f.gzip)}  ${f.file}`).join('\n');
  const message =
    total > limit
      ? `P1587 entry size budget: the code every opening downloads is ${kb(total)} compressed, over the ${kb(limit)} limit ` +
        `(target ${kb(ENTRY_GZIP_TARGET_BYTES)}).\nMove code that is not needed to open the app out of it ` +
        `(a lazy import), or raise the limit in src/pwa/entry-size-budget.ts with a founder decision.\n${list}`
      : `P1587 entry size budget: ${kb(total)} compressed (limit ${kb(limit)}).`;
  return { ok: total <= limit, total, limit, files, message };
}

/**
 * Removes whatever is at the asker's path. Called when this build records no size, so an older result left there
 * is not read as this build's. Never throws. Returns false when something is still there afterwards (a read-only
 * folder, say): the caller then says so, because a reader cannot tell an older result from this build's.
 */
export function clearEntrySizeReport(path: string): boolean {
  try {
    rmSync(path, { force: true });
  } catch {
    /* a folder, or not ours to remove */
  }
  return !existsSync(path);
}

/** Writes the measurement where the asker named. Never throws: a report that cannot be written must not fail a build. */
export function writeEntrySizeReport(path: string, result: EntrySizeResult): boolean {
  try {
    const report = { total: result.total, limit: result.limit, target: ENTRY_GZIP_TARGET_BYTES, files: result.files };
    writeFileSync(path, `${JSON.stringify(report, null, 2)}\n`);
    return true;
  } catch {
    return false;
  }
}

/** `limit` is a parameter for tests only; the build passes none and gets the founder's number. */
export function entrySizeBudgetPlugin(limit = ENTRY_GZIP_LIMIT_BYTES): Plugin {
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
      const notOnDisk = new Set<string>();
      for (const [name, out] of Object.entries(bundle)) {
        if (out.type !== 'chunk') continue;
        let code = out.code;
        try {
          code = readFileSync(join(dir, out.fileName), 'utf8');
        } catch {
          /* not on disk: measure the in-memory code */
          notOnDisk.add(out.fileName);
        }
        files[name] = { type: 'chunk', fileName: out.fileName, isEntry: out.isEntry, imports: out.imports, code };
      }
      const result = checkEntrySize(files, limit);
      // P1975: recorded straight after measuring and before the verdict. When nothing is recorded, an older result
      // at the path is removed, so a report that exists after a build is that build's own.
      // A total that includes in-memory code is not what a phone downloads (measured 18 KB short, see above), so it
      // is never recorded as the build's size: the reader then says the size was not recorded. Only the measured
      // files count: a file outside the opening that is gone does not change the total.
      const reportPath = process.env[ENTRY_SIZE_REPORT_ENV];
      const measuredFromMemory = result.files.filter((f) => notOnDisk.has(f.file)).length;
      const leftover = (path: string) =>
        clearEntrySizeReport(path) ? '' : ` What is at ${path} could not be removed and is NOT from this build.`;
      if (reportPath && measuredFromMemory > 0) {
        const note = leftover(reportPath);
        this.warn(`P1975: ${measuredFromMemory} measured file(s) were not on disk, so the entry size is not recorded.${note}`);
      } else if (reportPath && !writeEntrySizeReport(reportPath, result)) {
        const note = leftover(reportPath);
        this.warn(`P1975: could not write the entry size report to ${reportPath}; the build goes on.${note}`);
      }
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
