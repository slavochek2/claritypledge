/**
 * P1990: adds the two files Cloudflare reads to a finished build: `_headers` (the vercel.json headers, for the folders
 * that skip the Worker) and `.assetsignore` (source maps stay off the site). Run by scripts/cloudflare/build.sh, after vite build.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DIRECT_FOLDERS } from './worker/direct-paths';
import { createHostRules, type HostConfig } from './worker/host-rules';

const MAX_LINE = 2000; // Cloudflare's limit for one line of _headers

export function buildHeadersFile(config: HostConfig): string {
  const rules = createHostRules(config);
  return DIRECT_FOLDERS.map((folder) => {
    const found = rules.headers({ host: 'claritypledge.com', path: `/${folder}/file`, search: new URLSearchParams(), header: () => null });
    const lines = [...found].map(([name, value]) => `  ${name}: ${value}`);
    const long = lines.find((l) => l.length > MAX_LINE);
    if (long) throw new Error(`_headers: a line for /${folder}/* is ${long.length} characters, over Cloudflare's ${MAX_LINE}`);
    return [`/${folder}/*`, ...lines].join('\n');
  }).join('\n\n') + '\n';
}

export const ASSETS_IGNORE = ['*.map', '_headers', '.assetsignore', ''].join('\n');

if (process.argv[1]?.endsWith('prepare-assets.ts')) {
  const dist = join(process.cwd(), 'dist');
  if (!existsSync(join(dist, 'index.html'))) throw new Error('prepare-assets: dist/index.html is missing, run vite build first');
  writeFileSync(join(dist, '_headers'), buildHeadersFile(JSON.parse(readFileSync('vercel.json', 'utf8')) as HostConfig));
  writeFileSync(join(dist, '.assetsignore'), ASSETS_IGNORE);
  console.log('prepare-assets: wrote dist/_headers and dist/.assetsignore');
}
