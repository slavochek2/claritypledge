/**
 * P1975: the commit check shows how much room the opening download has left.
 *
 * Two halves, each tested where it lives:
 *  - the build's budget plugin records its measurement only when asked, at the path the asker names
 *    (src/pwa/entry-size-budget.ts), and its verdict is unchanged;
 *  - the commit check's step (scripts/lib/opening-size-report.mjs) prints a size only for a build that
 *    this check made and that passed, and never fails.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import {
  ENTRY_GZIP_LIMIT_BYTES,
  ENTRY_GZIP_TARGET_BYTES,
  ENTRY_SIZE_REPORT_ENV,
  entrySizeBudgetPlugin,
} from '@/pwa/entry-size-budget';
import { LOW_ROOM_BYTES, openingSizeReport } from '../../scripts/lib/opening-size-report.mjs';

const STEP = resolve(process.cwd(), 'scripts/lib/opening-size-report.mjs');
/** The shell the commit check names in its own first line; every shell test here runs in it. */
const HOOK_SHELL = '/bin/bash';

/** Text that barely compresses, the same on every run, so sizes are exact and stable. */
function blob(bytes: number, seed: string): string {
  let out = '';
  for (let i = 0; out.length < bytes; i++) out += createHash('sha256').update(`${seed}:${i}`).digest('hex');
  return out.slice(0, bytes);
}
const chunk = (fileName: string, code: string, isEntry: boolean, imports: string[] = []) =>
  ({ type: 'chunk' as const, fileName, code, isEntry, imports });

/**
 * Runs the plugin's own writeBundle handler, the way Rollup does, with the context calls recorded. The built files
 * are on disk in a real folder, as in a real build; `disk` may then change that folder before the handler reads it.
 */
function runHandler(bundle: Record<string, ReturnType<typeof chunk>>, limit?: number, disk?: (buildDir: string) => void) {
  const ctx = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn((message: string) => {
      throw new Error(message);
    }),
  };
  const hook = entrySizeBudgetPlugin(limit).writeBundle as unknown as {
    handler: (this: typeof ctx, options: { dir: string }, bundle: unknown) => void;
  };
  const silenced = vi.spyOn(console, 'error').mockImplementation(() => {});
  const buildDir = mkdtempSync(join(tmpdir(), 'p1975-build-'));
  try {
    for (const out of Object.values(bundle)) writeFileSync(join(buildDir, out.fileName), out.code);
    disk?.(buildDir);
    hook.handler.call(ctx, { dir: buildDir }, bundle);
  } finally {
    silenced.mockRestore();
    rmSync(buildDir, { recursive: true, force: true });
  }
  return ctx;
}

describe('P1975: the build records its opening size only when asked', () => {
  let dir: string;
  const a = blob(4000, 'a');
  const b = blob(3000, 'b');
  const bundle = {
    'a.js': chunk('a.js', a, true, ['b.js']),
    'b.js': chunk('b.js', b, false),
    'lazy.js': chunk('lazy.js', blob(50_000, 'lazy'), false),
  };
  const expectedTotal = gzipSync(a).length + gzipSync(b).length;

  beforeEach(() => {
    // Cleared first as well: a value exported by whoever runs the tests must not reach the plugin.
    Reflect.deleteProperty(process.env, ENTRY_SIZE_REPORT_ENV);
    dir = mkdtempSync(join(tmpdir(), 'p1975-'));
  });
  afterEach(() => {
    Reflect.deleteProperty(process.env, ENTRY_SIZE_REPORT_ENV);
    rmSync(dir, { recursive: true, force: true });
  });

  it('asked: writes the exact total, the limit, the target and the measured files, not the lazy one', () => {
    const path = join(dir, 'result.json');
    process.env[ENTRY_SIZE_REPORT_ENV] = path;
    const ctx = runHandler(bundle);

    const report = JSON.parse(readFileSync(path, 'utf8'));
    expect(report.total).toBe(expectedTotal);
    expect(report.limit).toBe(ENTRY_GZIP_LIMIT_BYTES);
    expect(report.target).toBe(ENTRY_GZIP_TARGET_BYTES);
    expect(report.files).toEqual([
      { file: 'a.js', gzip: gzipSync(a).length },
      { file: 'b.js', gzip: gzipSync(b).length },
    ]);
    // The numbers are the ones the build prints.
    const printed = `P1587 entry size budget: ${(expectedTotal / 1024).toFixed(1)} KB compressed (limit 480.0 KB).`;
    expect(ctx.info).toHaveBeenCalledWith(printed);
    expect(ctx.error).not.toHaveBeenCalled();
  });

  it('measures the files as written, not the code it was handed', () => {
    // A later build step rewrites the entry on disk (the preload map, Sentry's ids): the file is what a phone gets.
    const written = blob(9000, 'a-as-written');
    const path = join(dir, 'result.json');
    process.env[ENTRY_SIZE_REPORT_ENV] = path;
    const ctx = runHandler(bundle, undefined, (buildDir) => writeFileSync(join(buildDir, 'a.js'), written));
    const total = gzipSync(written).length + gzipSync(b).length;
    expect(total).not.toBe(expectedTotal);
    expect(JSON.parse(readFileSync(path, 'utf8')).total).toBe(total);
    expect(ctx.info).toHaveBeenCalledWith(`P1587 entry size budget: ${(total / 1024).toFixed(1)} KB compressed (limit 480.0 KB).`);
    expect(ctx.warn).not.toHaveBeenCalled();
  });

  it('a built file is gone from the folder when measured: no size is recorded, one warning, the verdict as before', () => {
    // Another build emptied the folder in between. The total then holds in-memory code, which is not the real size.
    const path = join(dir, 'result.json');
    process.env[ENTRY_SIZE_REPORT_ENV] = path;
    const ctx = runHandler(bundle, undefined, (buildDir) => rmSync(join(buildDir, 'b.js')));
    expect(existsSync(path)).toBe(false);
    expect(ctx.warn).toHaveBeenCalledTimes(1);
    expect(ctx.warn).toHaveBeenCalledWith(expect.stringMatching(/1 measured file\(s\) were not on disk/));
    expect(ctx.info).toHaveBeenCalledTimes(1);
    expect(ctx.error).not.toHaveBeenCalled();
  });

  it('an older result already at the path does not survive a build that records nothing', () => {
    const path = join(dir, 'result.json');
    process.env[ENTRY_SIZE_REPORT_ENV] = path;
    const older = JSON.stringify({ total: 1, limit: ENTRY_GZIP_LIMIT_BYTES });
    // A measured file was not on disk.
    writeFileSync(path, older);
    runHandler(bundle, undefined, (buildDir) => rmSync(join(buildDir, 'b.js')));
    expect(existsSync(path)).toBe(false);
    // The result could not be written (the older file is read-only).
    writeFileSync(path, older);
    chmodSync(path, 0o444);
    const ctx = runHandler(bundle);
    expect(ctx.warn).toHaveBeenCalledTimes(1);
    expect(existsSync(path)).toBe(false);
    expect(openingSizeReport('passed', path).lines[0]).toMatch(/recorded no size/);
  });

  it('an older result that can be neither replaced nor removed: the warning says it is not this build\'s', () => {
    const locked = join(dir, 'locked');
    mkdirSync(locked);
    const path = join(locked, 'result.json');
    const older = JSON.stringify({ total: 1, limit: ENTRY_GZIP_LIMIT_BYTES });
    writeFileSync(path, older);
    chmodSync(path, 0o444);
    chmodSync(locked, 0o555);
    process.env[ENTRY_SIZE_REPORT_ENV] = path;
    try {
      // The write fails.
      const ctx = runHandler(bundle);
      expect(readFileSync(path, 'utf8')).toBe(older);
      expect(ctx.warn).toHaveBeenCalledTimes(1);
      expect(ctx.warn).toHaveBeenCalledWith(expect.stringContaining(`could not write the entry size report to ${path}`));
      expect(ctx.warn).toHaveBeenCalledWith(expect.stringContaining('could not be removed and is NOT from this build'));
      // A measured file was not on disk.
      const ctx2 = runHandler(bundle, undefined, (buildDir) => rmSync(join(buildDir, 'b.js')));
      expect(ctx2.warn).toHaveBeenCalledTimes(1);
      expect(ctx2.warn).toHaveBeenCalledWith(expect.stringContaining('could not be removed and is NOT from this build'));
    } finally {
      chmodSync(locked, 0o755);
    }
  });

  it('a removable older result: the warning does not mention a leftover', () => {
    const path = join(dir, 'result.json');
    process.env[ENTRY_SIZE_REPORT_ENV] = path;
    writeFileSync(path, '{}');
    const ctx = runHandler(bundle, undefined, (buildDir) => rmSync(join(buildDir, 'b.js')));
    expect(ctx.warn).toHaveBeenCalledTimes(1);
    expect(ctx.warn).not.toHaveBeenCalledWith(expect.stringContaining('NOT from this build'));
  });

  it('a file outside the opening is gone: the size is still recorded, with no warning', () => {
    const path = join(dir, 'result.json');
    process.env[ENTRY_SIZE_REPORT_ENV] = path;
    const ctx = runHandler(bundle, undefined, (buildDir) => rmSync(join(buildDir, 'lazy.js')));
    expect(JSON.parse(readFileSync(path, 'utf8')).total).toBe(expectedTotal);
    expect(ctx.warn).not.toHaveBeenCalled();
  });

  it('what the build writes is what the step reads: the same total, on the line the commit check prints', () => {
    const path = join(dir, 'result.json');
    process.env[ENTRY_SIZE_REPORT_ENV] = path;
    runHandler(bundle);
    const room = ENTRY_GZIP_LIMIT_BYTES - expectedTotal;
    expect(openingSizeReport('passed', path)).toEqual({
      lines: [
        `Opening download (this branch's build): ${(expectedTotal / 1024).toFixed(1)} KB of 480.0 KB, ${(Math.floor((room * 10) / 1024) / 10).toFixed(1)} KB of room.`,
      ],
      warn: false,
    });
  });

  it('a built file is gone and nobody asked for the size: no warning, the verdict as before', () => {
    const ctx = runHandler(bundle, undefined, (buildDir) => rmSync(join(buildDir, 'b.js')));
    expect(ctx.warn).not.toHaveBeenCalled();
    expect(ctx.info).toHaveBeenCalledTimes(1);
  });

  it('not asked: writes nothing and prints the same line', () => {
    const path = join(dir, 'result.json');
    const ctx = runHandler(bundle);
    expect(existsSync(path)).toBe(false);
    expect(ctx.info).toHaveBeenCalledWith(expect.stringMatching(/^P1587 entry size budget: .* compressed \(limit 480\.0 KB\)\.$/));
    expect(ctx.warn).not.toHaveBeenCalled();
  });

  it('asked with an empty value: treated as not asked', () => {
    process.env[ENTRY_SIZE_REPORT_ENV] = '';
    const ctx = runHandler(bundle);
    expect(ctx.warn).not.toHaveBeenCalled();
    expect(ctx.error).not.toHaveBeenCalled();
  });

  it('a path that cannot be written: the build still passes, with a warning', () => {
    process.env[ENTRY_SIZE_REPORT_ENV] = join(dir, 'no-such-folder', 'result.json');
    const ctx = runHandler(bundle);
    expect(ctx.error).not.toHaveBeenCalled();
    expect(ctx.warn).toHaveBeenCalledTimes(1);
    expect(ctx.info).toHaveBeenCalledTimes(1);
  });

  it('over the limit: still fails with the same message, and the result says so', () => {
    const path = join(dir, 'result.json');
    process.env[ENTRY_SIZE_REPORT_ENV] = path;
    expect(() => runHandler(bundle, 1024)).toThrow(/over the 1\.0 KB limit[\s\S]*founder decision/);
    const report = JSON.parse(readFileSync(path, 'utf8'));
    expect(report.total).toBe(expectedTotal);
    expect(report.limit).toBe(1024);
  });

  it('over the limit and not asked: fails exactly as before', () => {
    expect(() => runHandler(bundle, 1024)).toThrow(/over the 1\.0 KB limit/);
  });
});

describe("P1975: the commit check's opening step", () => {
  let dir: string;
  const LIMIT = ENTRY_GZIP_LIMIT_BYTES;
  const write = (name: string, content: string) => {
    const path = join(dir, name);
    writeFileSync(path, content);
    return path;
  };
  const result = (room: number) => write(`room-${room}.json`, JSON.stringify({ total: LIMIT - room, limit: LIMIT, target: 1, files: [] }));
  const hasSize = (lines: string[]) => /\d KB/.test(lines.join('\n'));

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'p1975-step-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it('one byte under the warning level: the opening line and one warning', () => {
    const r = openingSizeReport('passed', result(LOW_ROOM_BYTES - 1));
    expect(r.warn).toBe(true);
    // 5,119 bytes is shown rounded DOWN, so the line never claims the 5.0 KB it does not have.
    expect(r.lines[0]).toBe("Opening download (this branch's build): 475.0 KB of 480.0 KB, 4.9 KB of room.");
    expect(r.lines.filter((l) => l.startsWith('⚠'))).toHaveLength(1);
    expect(r.lines.join(' ')).toMatch(/P1854/);
    expect(r.lines.join(' ')).toMatch(/founder/);
  });

  it('exactly at the warning level: the same line and no warning', () => {
    const r = openingSizeReport('passed', result(LOW_ROOM_BYTES));
    expect(r.warn).toBe(false);
    expect(r.lines).toEqual(["Opening download (this branch's build): 475.0 KB of 480.0 KB, 5.0 KB of room."]);
  });

  it('this check ran no build: not measured and no size, even with a complete older result at the path', () => {
    const r = openingSizeReport('none', result(20_000));
    expect(r).toEqual({ lines: ['Opening download: not measured, this check ran no build.'], warn: false });
    expect(hasSize(r.lines)).toBe(false);
  });

  it("this check's Build step failed: no size, even with a complete result at the path", () => {
    const r = openingSizeReport('failed', result(20_000));
    expect(r).toEqual({ lines: ['Opening download: no size shown, the Build step failed (its output above says why).'], warn: false });
    expect(hasSize(r.lines)).toBe(false);
  });

  it('the check could not make a file for the result: says so, and does not blame the branch', () => {
    const r = openingSizeReport('nofile', '');
    expect(r).toEqual({ lines: ["Opening download: not measured, the check could not make a temporary file for the build's result."], warn: false });
    expect(r.lines.join(' ')).not.toMatch(/P1975/);
  });

  it('a build state the step does not know: not measured, no size, no warning', () => {
    const r = openingSizeReport('something-new', result(20_000));
    expect(r).toEqual({ lines: ['Opening download: not measured (build state "something-new" is not one this step knows).'], warn: false });
  });

  it.each([
    ['absent', () => join(dir, 'never-written.json')],
    ['no path at all', () => ''],
    ['empty, as the check creates it before a build from before P1975', () => write('empty.json', '')],
    ['not JSON', () => write('broken.json', '{ "total": 12')],
    ['unreadable (a folder)', () => dir],
    ['without a total', () => write('no-total.json', JSON.stringify({ limit: LIMIT }))],
    ['a total that is not a number', () => write('text-total.json', JSON.stringify({ total: '477800', limit: LIMIT }))],
    ['a negative total', () => write('neg.json', JSON.stringify({ total: -5, limit: LIMIT }))],
    ['without a limit', () => write('no-limit.json', JSON.stringify({ total: 1000 }))],
    ['null', () => write('null.json', 'null')],
    ['a total that is not a whole number', () => write('float.json', JSON.stringify({ total: 100.5, limit: LIMIT }))],
    ['a limit that is not a whole number', () => write('float-limit.json', JSON.stringify({ total: 1000, limit: LIMIT + 0.5 }))],
    ['a limit of zero', () => write('zero-limit.json', JSON.stringify({ total: 0, limit: 0 }))],
  ])('the build passed and the result is %s: one information line, no size, no warning', (_name, path) => {
    const r = openingSizeReport('passed', path());
    expect(r.warn).toBe(false);
    expect(r.lines).toEqual(["Opening download: this branch's build recorded no size (a branch from before P1975 records none; otherwise the build could not read its own files or write the result)."]);
  });

  it('under a tenth of a KB of room the line gives the bytes, and exactly at the limit it says 0.0 KB', () => {
    const tight = openingSizeReport('passed', result(51));
    expect(tight.lines[0]).toBe("Opening download (this branch's build): 480.0 KB of 480.0 KB, 51 bytes of room.");
    expect(tight.warn).toBe(true);
    expect(openingSizeReport('passed', result(1)).lines[0]).toMatch(/, 1 byte of room\.$/);
    expect(openingSizeReport('passed', result(102)).lines[0]).toMatch(/, 102 bytes of room\.$/);
    expect(openingSizeReport('passed', result(103)).lines[0]).toMatch(/, 0\.1 KB of room\.$/);
    const none = openingSizeReport('passed', result(0));
    expect(none.lines[0]).toBe("Opening download (this branch's build): 480.0 KB of 480.0 KB, 0.0 KB of room.");
    expect(none.warn).toBe(true);
  });

  it('a result over its limit (a build that should have failed) is called out, not shown as room', () => {
    const r = openingSizeReport('passed', result(-2048));
    expect(r.warn).toBe(true);
    expect(r.lines[0]).toBe("Opening download (this branch's build): 482.0 KB of 480.0 KB, over the limit by 2,048 bytes.");
    // One byte over reads 480.0 KB of 480.0 KB: the bytes say why that is over.
    expect(openingSizeReport('passed', result(-1)).lines[0]).toBe(
      "Opening download (this branch's build): 480.0 KB of 480.0 KB, over the limit by 1 byte.",
    );
  });

  // The control for every case above: run as the commit check runs it, the step exits 3 only when it warned
  // and 0 otherwise, whatever it is handed. A step that crashed would exit 1 and print a stack instead.
  it('as a command: exit 3 with a warning, exit 0 without, exit 0 for anything unusable', () => {
    const run = (...args: string[]) => {
      const out = spawnSync('node', [STEP, ...args], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
      return { status: out.status, stdout: out.stdout.trim(), stderr: out.stderr.trim() };
    };
    const low = run('passed', result(1000));
    expect(low.status).toBe(3);
    expect(low.stdout).toContain('0.9 KB of room.');
    expect(low.stdout).toContain('⚠ Under 5.0 KB of room.');

    const roomy = run('passed', result(30_000));
    expect(roomy).toEqual({ status: 0, stdout: "Opening download (this branch's build): 450.7 KB of 480.0 KB, 29.2 KB of room.", stderr: '' });

    expect(run('passed', write('bad.json', 'not json'))).toEqual({
      status: 0,
      stdout: "Opening download: this branch's build recorded no size (a branch from before P1975 records none; otherwise the build could not read its own files or write the result).",
      stderr: '',
    });
    expect(run('failed', result(30_000)).stdout).toBe('Opening download: no size shown, the Build step failed (its output above says why).');
    expect(run('nofile').stdout).toBe("Opening download: not measured, the check could not make a temporary file for the build's result.");
    expect(run('none').stdout).toBe('Opening download: not measured, this check ran no build.');
    expect(run()).toEqual({ status: 0, stdout: 'Opening download: not measured, this check ran no build.', stderr: '' });
  });

  it('started through a symlinked folder it still prints and still exits 3 on a warning', () => {
    // Node resolves the module's own address through the link and leaves argv as typed; a plain comparison of
    // the two made the step print nothing and exit 0.
    const link = join(dir, 'lib-link');
    symlinkSync(resolve(process.cwd(), 'scripts/lib'), link);
    const out = spawnSync('node', [join(link, 'opening-size-report.mjs'), 'passed', result(1000)], {
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1' },
    });
    expect(out.status).toBe(3);
    expect(out.stdout).toContain('0.9 KB of room.');
  });
});

describe('P1975: the step as the commit check runs it', () => {
  const SCRIPT = readFileSync(resolve(process.cwd(), 'scripts/pre-commit-checks.sh'), 'utf8');
  /** The check's own step 6, cut out of the real script, so this cannot drift from what a commit runs. */
  const block = (() => {
    const start = SCRIPT.indexOf('# 6. Opening download (P1975)');
    const end = SCRIPT.indexOf('# 7. Console.log check');
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    return SCRIPT.slice(start, end);
  })();
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'p1975-block-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  /** Runs step 6 under the check's own `set -e`, with the step file looked for beside `libDir`. */
  const runBlock = (libDir: string, build: string, report: string) => {
    const out = spawnSync(
      HOOK_SHELL,
      ['-c', `set -e\nWARNINGS=0\nRUN_QUIET_LIB="$1/run-quiet.sh"\nOPENING_BUILD="$2"\nOPENING_REPORT="$3"\n${block}\necho "WARNINGS=$WARNINGS"\necho reached-the-next-step`, 'bash', libDir, build, report],
      { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } },
    );
    return { status: out.status, stdout: out.stdout };
  };
  const realLib = resolve(process.cwd(), 'scripts/lib');
  const report = (room: number) => {
    const path = join(dir, 'result.json');
    writeFileSync(path, JSON.stringify({ total: ENTRY_GZIP_LIMIT_BYTES - room, limit: ENTRY_GZIP_LIMIT_BYTES }));
    return path;
  };

  it('the shell these tests run in is the one the commit check names', () => {
    expect(SCRIPT.split('\n')[0]).toBe(`#!${HOOK_SHELL}`);
  });

  it("the step's own file is absent (a hook older or newer than the branch): one information line, and the check goes on", () => {
    const r = runBlock(dir, 'passed', report(1000));
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('Opening download: the size step could not run (exit 127), so nothing was measured.');
    expect(r.stdout).not.toMatch(/KB of room/);
    expect(r.stdout).toContain('WARNINGS=0');
    expect(r.stdout).toContain('reached-the-next-step');
  });

  it('a step file that crashes: one information line, no warning counted, and the check goes on', () => {
    writeFileSync(join(dir, 'opening-size-report.mjs'), 'process.exit(1);\n');
    const r = runBlock(dir, 'passed', report(1000));
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('Opening download: the size step could not run (exit 1), so nothing was measured.');
    expect(r.stdout).toContain('WARNINGS=0');
    expect(r.stdout).toContain('reached-the-next-step');
  });

  it('low room: the warning is counted once, the result file is removed, and the check goes on', () => {
    const path = report(1000);
    const r = runBlock(realLib, 'passed', path);
    expect(r.status).toBe(0);
    expect(r.stdout).toContain('0.9 KB of room.');
    expect(r.stdout).toContain('WARNINGS=1');
    expect(r.stdout).toContain('reached-the-next-step');
    expect(existsSync(path)).toBe(false);
  });

  it('enough room, and no build at all: no warning counted', () => {
    expect(runBlock(realLib, 'passed', report(30_000)).stdout).toContain('WARNINGS=0');
    const none = runBlock(realLib, 'none', '');
    expect(none.status).toBe(0);
    expect(none.stdout).toContain('Opening download: not measured, this check ran no build.');
    expect(none.stdout).toContain('WARNINGS=0');
  });

  describe('with the lines before and around the Build step', () => {
    /**
     * The check's own lines from where the build state starts to where the passed branch goes on to other checks,
     * cut out of the real script and closed, then followed by its step 6. `run_quiet` runs the command it is given;
     * `npm` is a stand-in build, first on PATH, whose behaviour each test picks.
     */
    const before = (() => {
      const start = SCRIPT.indexOf('OPENING_BUILD=none\n');
      const end = SCRIPT.indexOf('        # P1705: the TEST-functions banner');
      expect(start).toBeGreaterThan(0);
      expect(end).toBeGreaterThan(start);
      const lines = SCRIPT.slice(start, end);
      expect(lines).toContain('if ! run_quiet "Build" env ENTRY_SIZE_REPORT_PATH="$OPENING_REPORT" npm run build; then');
      return `${lines}    fi\nfi\n`;
    })();
    let tmp: string;
    const seenPath = () => join(dir, 'seen-path');
    const good = JSON.stringify({ total: ENTRY_GZIP_LIMIT_BYTES - 1000, limit: ENTRY_GZIP_LIMIT_BYTES });
    const BUILDS: Record<string, string> = {
      // records the path it was handed, then behaves as named
      writes: `printf '%s' "$ENTRY_SIZE_REPORT_PATH" > "$SEEN"; printf '%s' '${good}' > "$ENTRY_SIZE_REPORT_PATH"`,
      'writes-then-fails': `printf '%s' "$ENTRY_SIZE_REPORT_PATH" > "$SEEN"; printf '%s' '${good}' > "$ENTRY_SIZE_REPORT_PATH"; exit 1`,
      'writes-nothing': `printf '%s' "$ENTRY_SIZE_REPORT_PATH" > "$SEEN"`,
      'locks-the-folder': `printf '%s' "$ENTRY_SIZE_REPORT_PATH" > "$SEEN"; printf '%s' '${good}' > "$ENTRY_SIZE_REPORT_PATH"; chmod 555 "$TMPDIR"`,
    };
    type Opts = { buildAffecting?: string; tmpdir?: string; posix?: boolean; checkDiesAfterBuild?: boolean };
    const runCheck = (build: keyof typeof BUILDS, opts: Opts = {}) => {
      const bin = join(dir, 'bin');
      mkdirSync(bin, { recursive: true });
      writeFileSync(join(bin, 'npm'), `#!/bin/bash\n${BUILDS[build]}\n`, { mode: 0o755 });
      const script = [
        'set -e',
        'ERRORS=0',
        'WARNINGS=0',
        'BUILD_AFFECTING="$1"',
        `RUN_QUIET_LIB="${realLib}/run-quiet.sh"`,
        // Runs the step's command as the real run_quiet does; can then end the whole check, as an abort would.
        `run_quiet() { shift; "$@" || return 1; ${opts.checkDiesAfterBuild ? 'exit 9' : ':'}; }`,
        before,
        // What the steps after the build inherit: the result path must not be among it.
        'echo "LEAK=[${ENTRY_SIZE_REPORT_PATH:-}]"',
        block,
        'echo "ERRORS=$ERRORS WARNINGS=$WARNINGS"',
        'echo reached-the-next-step',
      ].join('\n');
      const args = [...(opts.posix ? ['--posix'] : []), '-c', script, 'bash', opts.buildAffecting ?? 'src/x.ts'];
      const out = spawnSync(HOOK_SHELL, args, {
        encoding: 'utf8',
        env: {
          ...process.env,
          NO_COLOR: '1',
          PATH: `${bin}:${process.env.PATH}`,
          TMPDIR: opts.tmpdir ?? tmp,
          SEEN: seenPath(),
          ENTRY_SIZE_REPORT_PATH: '',
        },
      });
      return { status: out.status, stdout: out.stdout, stderr: out.stderr };
    };
    beforeEach(() => {
      tmp = join(dir, 'tmp');
      mkdirSync(tmp);
    });
    afterEach(() => chmodSync(tmp, 0o755));

    it('a build that records its size: the step prints that size, counts the warning, and leaves no file behind', () => {
      const r = runCheck('writes');
      expect(r.status).toBe(0);
      expect(r.stdout).toContain('0.9 KB of room.');
      expect(r.stdout).toContain('ERRORS=0 WARNINGS=1');
      expect(r.stdout).toContain('reached-the-next-step');
      // The build was handed a path of its own, inside the temp folder, and the file is gone afterwards.
      const handed = readFileSync(seenPath(), 'utf8');
      expect(handed.startsWith(`${tmp}/`)).toBe(true);
      expect(handed).toMatch(/\/opening-size\.[A-Za-z0-9]+$/);
      expect(readdirSync(tmp)).toEqual([]);
      // Only the build had the path: the steps after it do not.
      expect(r.stdout).toContain('LEAK=[]');
    });

    it('the same holds when bash runs in POSIX mode, where a variable set before a function call would stay set', () => {
      const r = runCheck('writes', { posix: true });
      expect(r.status).toBe(0);
      expect(r.stdout).toContain('0.9 KB of room.');
      expect(r.stdout).toContain('LEAK=[]');
      expect(readdirSync(tmp)).toEqual([]);
    });

    it('a build that fails after recording its size: one error, no size and no warning from this step', () => {
      const r = runCheck('writes-then-fails');
      expect(r.status).toBe(0);
      expect(r.stdout).toContain('Opening download: no size shown, the Build step failed (its output above says why).');
      expect(r.stdout).not.toMatch(/KB of room/);
      expect(r.stdout).toContain('ERRORS=1 WARNINGS=0');
      expect(readdirSync(tmp)).toEqual([]);
    });

    it('a build from before this change records nothing: one information line, no warning', () => {
      const r = runCheck('writes-nothing');
      expect(r.status).toBe(0);
      expect(r.stdout).toContain("Opening download: this branch's build recorded no size (a branch from before P1975 records none; otherwise the build could not read its own files or write the result).");
      expect(r.stdout).toContain('ERRORS=0 WARNINGS=0');
      expect(readdirSync(tmp)).toEqual([]);
    });

    it('no temporary file can be made: the build is asked for nothing, the step says why, and the check goes on', () => {
      const r = runCheck('writes-nothing', { tmpdir: join(dir, 'no-such-folder') });
      expect(r.status).toBe(0);
      expect(readFileSync(seenPath(), 'utf8')).toBe('');
      expect(r.stdout).toContain("Opening download: not measured, the check could not make a temporary file for the build's result.");
      expect(r.stdout).toContain('ERRORS=0 WARNINGS=0');
      expect(r.stdout).toContain('reached-the-next-step');
    });

    it('nothing staged that needs a build: no build runs, nothing is left behind, and the step says so', () => {
      const r = runCheck('writes', { buildAffecting: '' });
      expect(r.status).toBe(0);
      expect(existsSync(seenPath())).toBe(false);
      expect(readdirSync(tmp)).toEqual([]);
      expect(r.stdout).toContain('Opening download: not measured, this check ran no build.');
      expect(r.stdout).toContain('ERRORS=0 WARNINGS=0');
    });

    it('the check dies after the build and before the step: the result file is still removed', () => {
      const r = runCheck('writes', { checkDiesAfterBuild: true });
      expect(r.status).toBe(9);
      expect(r.stdout).not.toContain('reached-the-next-step');
      expect(readFileSync(seenPath(), 'utf8')).toContain('opening-size.');
      expect(readdirSync(tmp)).toEqual([]);
    });

    it('a result file that cannot be removed does not end the check', () => {
      const r = runCheck('locks-the-folder');
      expect(r.status).toBe(0);
      expect(r.stdout).toContain('0.9 KB of room.');
      expect(r.stdout).toContain('reached-the-next-step');
    });

    it('only the Build step sets the build state, and nothing else gives the result path a value', () => {
      expect(SCRIPT.match(/OPENING_BUILD=\S+/g)).toEqual(['OPENING_BUILD=none', 'OPENING_BUILD=failed', 'OPENING_BUILD=passed', 'OPENING_BUILD=nofile']);
      expect(SCRIPT.match(/OPENING_REPORT=\S*/g)).toEqual(['OPENING_REPORT=""', 'OPENING_REPORT="$(mktemp']);
    });
  });

  it('the old size step is gone: no total line, no 7 MB warning, no "No dist folder" line', () => {
    expect(SCRIPT).not.toMatch(/Shipped payload|SHIPPED_MB|No dist folder|Checking bundle size/);
    const doc = readFileSync(resolve(process.cwd(), 'docs/technical/git-workflow.md'), 'utf8');
    expect(doc).not.toMatch(/Alerts if dist\/ exceeds/);
    expect(doc).toMatch(/\*\*Opening download\*\* \| Warning \|/);
  });
});

