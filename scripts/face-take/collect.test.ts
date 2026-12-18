import { mkdtemp, mkdir, readFile, readdir, stat, writeFile, chmod } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { collectTakes, type Ran, type Runner } from './collect';

let dir: string;
let downloads: string;
let folder: string;
let phoneFiles: Record<string, string>; // name on the phone to contents
let calls: string[][];

const ok = (stdout: string): Ran => ({ code: 0, stdout, stderr: '' });

/** A phone that answers like adb does; the devices line is what each test changes. */
const phone = (devices: string): Runner => async (cmd, args) => {
  calls.push([cmd, ...args]);
  if (args[0] === 'devices') return ok(`List of devices attached\n${devices}`);
  if (args.includes('shell')) return ok(Object.entries(phoneFiles).map(([n, c]) => `${c.length} /sdcard/Download/${n}`).join('\n'));
  if (args.includes('pull')) {
    const remote = args[args.indexOf('pull') + 1]!;
    await writeFile(args[args.length - 1]!, phoneFiles[path.posix.basename(remote)]!);
    return ok('1 file pulled');
  }
  return { code: 1, stdout: '', stderr: 'unexpected' };
};

beforeEach(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), 'collect-'));
  downloads = path.join(dir, 'Downloads');
  folder = path.join(dir, 'takes');
  await mkdir(downloads);
  phoneFiles = { 'one.facetake': 'AAAA', 'two (1).facetake': 'BBBBBB' };
  calls = [];
});

describe('collectTakes', () => {
  it('makes the folder private, also when it already exists', async () => {
    await mkdir(folder, { mode: 0o755 });
    await chmod(folder, 0o755);
    await collectTakes({ folder, downloads, run: phone('') });
    expect((await stat(folder)).mode & 0o777).toBe(0o700);
  });

  it('moves takes out of Downloads and leaves other files alone', async () => {
    await writeFile(path.join(downloads, 'a.facetake'), 'x');
    await writeFile(path.join(downloads, 'photo.jpg'), 'y');
    const r = await collectTakes({ folder, downloads, run: phone('') });
    expect(await readdir(downloads)).toEqual(['photo.jpg']);
    expect(r.takes).toEqual([path.join(folder, 'a.facetake')]);
    expect((await stat(r.takes[0]!)).mode & 0o777).toBe(0o600);
  });

  it('never overwrites a take of the same name', async () => {
    await mkdir(folder);
    await writeFile(path.join(folder, 'a.facetake'), 'old');
    await writeFile(path.join(downloads, 'a.facetake'), 'new');
    const r = await collectTakes({ folder, downloads, run: phone('') });
    expect(r.takes).toHaveLength(2);
    expect(await readFile(path.join(folder, 'a.facetake'), 'utf8')).toBe('old');
  });

  it('pulls from exactly one phone, keeps Chrome\'s "(1)" names, and does not pull the same size twice', async () => {
    const run = phone('R5CT\tdevice');
    const first = await collectTakes({ folder, downloads, run });
    expect(first.takes.map((t) => path.basename(t))).toEqual(['one.facetake', 'two (1).facetake']);
    expect(await readFile(path.join(folder, 'two (1).facetake'), 'utf8')).toBe('BBBBBB');
    expect(calls.filter((c) => c.includes('pull'))).toHaveLength(2);
    await collectTakes({ folder, downloads, run });
    expect(calls.filter((c) => c.includes('pull'))).toHaveLength(2);
    expect((await readdir(folder)).some((n) => n.endsWith('.part'))).toBe(false);
  });

  it('never replaces a take by another of the same name from the phone, and says so', async () => {
    phoneFiles = { 'a.facetake': 'another take' };
    await mkdir(folder, { recursive: true });
    await writeFile(path.join(folder, 'a.facetake'), 'mine');
    const { notes } = await collectTakes({ folder, downloads, run: phone('S1\tdevice\n') });
    expect(await readFile(path.join(folder, 'a.facetake'), 'utf8')).toBe('mine');
    expect(notes.join(' ')).toContain('another recording of that name');
  });

  it('never deletes on the phone', async () => {
    await collectTakes({ folder, downloads, run: phone('R5CT\tdevice') });
    expect(calls.flat().some((a) => /\brm\b|\bdelete\b|--delete/.test(a))).toBe(false);
  });

  it.each([
    ['no phone', '', /none connected/],
    ['two phones', 'A\tdevice\nB\tdevice', /2 devices/],
    ['unauthorised', 'A\tunauthorized', /unauthorized/],
  ])('says so, without an error, for %s', async (_n, devices, note) => {
    const r = await collectTakes({ folder, downloads, run: phone(devices) });
    expect(r.notes.join('\n')).toMatch(note);
    expect(calls.some((c) => c.includes('pull'))).toBe(false);
  });

  it('notes a missing adb instead of failing', async () => {
    const run: Runner = async () => { throw new Error('spawn adb ENOENT'); };
    const r = await collectTakes({ folder, downloads, run });
    expect(r.notes.join('\n')).toMatch(/adb is not available/);
  });
});
