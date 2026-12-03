/**
 * P1765: build step that writes a filled copy of each public page to dist/filled/<name>.html.
 *
 * It runs last, after the service worker's file list is written (so no filled file can be in it),
 * in a second, server-side Vite build of scripts/prerender/entry.tsx. Any page that cannot be
 * rendered fails the build and names the page. /cm is the one soft case: when the calendar cannot
 * be read, /cm keeps the plain index.html and the build goes on.
 *
 * Lives in scripts/, not src/: nothing here may reach the app bundle or its build fingerprint.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, type Plugin, type ResolvedConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { sanitizeBodyHtml, visibleText } from './fill';
import { FILLED_DIR, FILLED_PAGE_PATHS, filledName } from './pages';
import { cmFile, fillFixedPage, type Entry, type PrerenderOptions } from './steps';

export { cmFile, fillCm, fillFixedPage } from './steps';
export type { Entry, PrerenderOptions, Rendered } from './steps';

async function compileEntry(config: ResolvedConfig, outDir: string): Promise<Entry> {
  await build({
    configFile: false,
    root: config.root,
    mode: config.mode,
    logLevel: 'warn',
    publicDir: false,
    plugins: [react()],
    resolve: { alias: config.resolve.alias, dedupe: config.resolve.dedupe },
    ssr: { noExternal: true },
    build: {
      ssr: path.resolve(config.root, 'scripts/prerender/entry.tsx'),
      outDir,
      emptyOutDir: true,
      minify: false,
      sourcemap: false,
      copyPublicDir: false,
      rollupOptions: { output: { format: 'esm', entryFileNames: 'entry.mjs', inlineDynamicImports: true } },
    },
  });
  return (await import(pathToFileURL(path.join(outDir, 'entry.mjs')).href)) as Entry;
}

function assertServiceWorkerClean(outDir: string): void {
  const sw = path.join(outDir, 'sw.js');
  if (!existsSync(sw)) throw new Error('[prerender] sw.js is not written yet; this step must run after the PWA plugin');
  if (readFileSync(sw, 'utf8').includes(`${FILLED_DIR}/`)) throw new Error('[prerender] a filled file is in the service worker file list');
}

export function prerenderPlugin(options: PrerenderOptions = {}): Plugin {
  let config: ResolvedConfig;
  return {
    name: 'p1765-prerender',
    apply: 'build',
    enforce: 'post',
    configResolved(c) {
      config = c;
    },
    closeBundle: {
      order: 'post',
      sequential: true,
      async handler() {
        if (process.env.VITEST || config.build.ssr) return;
        const started = Date.now();
        const outDir = path.resolve(config.root, config.build.outDir);
        const plainFile = path.join(outDir, 'index.html');
        assertServiceWorkerClean(outDir);
        const plain = readFileSync(plainFile, 'utf8');
        const tmp = mkdtempSync(path.join(tmpdir(), 'p1765-ssr-'));
        try {
          const entry = await compileEntry(config, tmp);
          const missing = FILLED_PAGE_PATHS.filter((p) => !entry.RENDERABLE_PATHS.includes(p));
          if (missing.length) throw new Error(`[prerender] no component registered for ${missing.join(', ')}`);
          mkdirSync(path.join(outDir, FILLED_DIR), { recursive: true });
          const sizes: string[] = [];
          for (const p of FILLED_PAGE_PATHS.filter((x) => x !== '/cm')) {
            const name = filledName(p);
            const { html, rendered } = await fillFixedPage(entry, plain, p);
            writeFileSync(path.join(outDir, FILLED_DIR, `${name}.html`), html);
            sizes.push(`${name} ${Buffer.byteLength(html)}B/${visibleText(sanitizeBodyHtml(rendered)).length}ch`);
          }
          // Plain bytes when the calendar failed: the /cm rewrite then never 404s.
          const cm = await cmFile(entry, plain, options);
          writeFileSync(path.join(outDir, FILLED_DIR, 'cm.html'), cm.bytes);
          sizes.push(`cm ${Buffer.byteLength(cm.bytes)}B${cm.filled ? '' : ' (plain)'}`);
          assertServiceWorkerClean(outDir);
          console.log(`[prerender] filled in ${((Date.now() - started) / 1000).toFixed(1)}s: ${sizes.join(', ')}`);
        } finally {
          rmSync(tmp, { recursive: true, force: true });
        }
      },
    },
  };
}
