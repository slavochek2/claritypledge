/**
 * P1945: the translation macros exist only until a build compiles them. Files of the app are also loaded without its build:
 * by the site's own server (api/), by edge functions, by scripts and by the browser tests. Each must still run.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const walk = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  if (e.name === 'node_modules' || e.name.startsWith('.')) return [];
  const at = path.join(dir, e.name);
  return e.isDirectory() ? walk(at) : /\.(ts|tsx|mjs|js)$/.test(e.name) && !/\.test\./.test(e.name) ? [at] : [];
});
const isFile = (f: string) => existsSync(f) && statSync(f).isFile();

function target(from: string, spec: string): string | null {
  const base = spec.startsWith('@/') ? `src/${spec.slice(2)}` : spec.startsWith('.') ? path.join(path.dirname(from), spec) : null;
  if (base === null) return null;
  return ['', '.ts', '.tsx', '/index.ts', '/index.tsx'].map((e) => base + e).concat(base.replace(/\.js$/, '.ts')).find(isFile) ?? null;
}
/** The way from a file to the first one that uses a macro, or null. */
function wayToMacro(file: string): string[] | null {
  const seen = new Set([file]);
  const queue = [[file]];
  for (let way = queue.shift(); way; way = queue.shift()) {
    const at = way[way.length - 1] ?? file;
    const code = readFileSync(at, 'utf8');
    if (/from ['"]@lingui\/(core|react)\/macro['"]/.test(code)) return way;
    for (const [, a, b = ''] of code.matchAll(/^\s*(?:import|export)(?!\s+type\b)[^;'"]*?(?:from\s*)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]/gm)) {
      const to = target(at, a ?? b);
      if (to && !seen.has(to)) { seen.add(to); queue.push([...way, to]); }
    }
  }
  return null;
}

describe('P1945 the app’s files outside its build', () => {
  it('nothing on a server reaches a macro: there it only throws', () => {
    const files = [...walk('api'), ...walk('supabase/functions')];
    expect(files).toContain('api/og.ts');
    expect(files.flatMap((f) => { const way = wayToMacro(f); return way ? [way.join(' > ')] : []; })).toEqual([]);
    // The walk does find one where it is, across files.
    expect(wayToMacro('src/app/pages/chat/call/call-room-copy.ts')).not.toBeNull();
    expect(wayToMacro('scripts/create-event.ts')?.length).toBeGreaterThan(1);
  });

  it('a script run with tsx reads the English', () => {
    const code = `import { plural, t, msg, selectOrdinal, select } from '@lingui/core/macro';
      import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
      const n = 1, m = 1234, who = 'Ana';
      console.log(JSON.stringify([CALL_SCREEN_COPY.on, t\`Hi \${who}\`, t({ message: 'x' }), msg\`Bye\`.message, plural(n, { one: '# day', other: '# days' }),
        t\`\${plural(m, { one: '# day', other: '# days' })} left\`, plural(0, { '=0': 'none', other: '#' }), selectOrdinal(3, { few: '#rd', other: '#th' }), select('a', { a: 'A', other: 'B' })]));`;
    const r = spawnSync('npx', ['tsx', '--input-type=module', '-e', code], { encoding: 'utf8' });
    expect(r.status, r.stderr).toBe(0);
    expect(JSON.parse(r.stdout)).toEqual(['On', 'Hi Ana', 'x', 'Bye', '1 day', '1,234 days left', 'none', '3rd', 'A']);
  }, 60_000);

  it('every other build that draws the app’s components compiles the macros', () => {
    const builds = [...walk('tools'), ...walk('scripts')].filter((f) => /from ['"]vite['"]|vitest\/config/.test(readFileSync(f, 'utf8')) && /alias/.test(readFileSync(f, 'utf8')));
    expect(builds).toEqual(expect.arrayContaining(['tools/kanban/vite.config.ts', 'scripts/face-avatar-site/build.mjs']));
    expect(builds.filter((f) => !/plugins: \[i18nPlugin\(\)/.test(readFileSync(f, 'utf8')))).toEqual([]);
  });
});
