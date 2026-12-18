/**
 * @file collect.ts
 * @description Brings face takes to one private folder on the Mac: moves them out of Downloads (which the nightly
 * backup copies off the device) and pulls them from a single connected phone. Nothing is ever deleted on the phone.
 */
import { spawn } from 'node:child_process';
import { chmod, copyFile, mkdir, readdir, rename, stat, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface Ran { code: number | null; stdout: string; stderr: string }
export type Runner = (cmd: string, args: string[]) => Promise<Ran>;

export interface CollectPaths {
  /** Where takes end up. */
  folder?: string;
  downloads?: string;
  /** Where the phone keeps them. */
  phoneDir?: string;
  run?: Runner;
}

export const defaultRunner: Runner = (cmd, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d: Buffer) => { stdout += d.toString(); });
    child.stderr.on('data', (d: Buffer) => { stderr += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, stdout, stderr }));
  });

const isTake = (name: string) => name.endsWith('.facetake');

async function sizeOf(file: string): Promise<number | null> {
  try { return (await stat(file)).size; } catch { return null; }
}

/** A name that does not exist yet: never overwrite a take. */
async function freeName(folder: string, name: string): Promise<string> {
  const ext = '.facetake';
  const stem = name.slice(0, -ext.length);
  for (let n = 1; ; n += 1) {
    const candidate = path.join(folder, n === 1 ? name : `${stem}-${n}${ext}`);
    if ((await sizeOf(candidate)) === null) return candidate;
  }
}

async function moveIn(from: string, folder: string): Promise<string> {
  const to = await freeName(folder, path.basename(from));
  try {
    await rename(from, to);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'EXDEV') throw err;
    const tmp = path.join(folder, `.${path.basename(to)}.part`);
    await copyFile(from, tmp);
    await rename(tmp, to);
    await unlink(from);
  }
  await chmod(to, 0o600);
  return to;
}

/** Pulls from the phone when exactly one is connected; every other situation is a note. */
async function pullFromPhone(folder: string, phoneDir: string, run: Runner, notes: string[]): Promise<void> {
  let devices: Ran;
  try {
    devices = await run('adb', ['devices']);
  } catch {
    notes.push('Phone: adb is not available, so nothing was pulled from a phone.');
    return;
  }
  const lines = devices.stdout.split('\n').slice(1).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) { notes.push('Phone: none connected, nothing pulled.'); return; }
  if (lines.length > 1) { notes.push(`Phone: ${lines.length} devices connected, unplug all but one; nothing pulled.`); return; }
  const [serial = '', state = ''] = (lines[0] ?? '').split(/\s+/);
  if (state !== 'device') {
    notes.push(`Phone: ${serial} is "${state}" (unlock it and allow USB debugging); nothing pulled.`);
    return;
  }
  const listing = await run('adb', ['-s', serial, 'shell', `stat -c '%s %n' ${phoneDir}/*.facetake`]);
  const found = listing.stdout.split('\n').map((l) => /^(\d+) (.+\.facetake)$/.exec(l.trim())).filter((m): m is RegExpExecArray => m !== null);
  if (found.length === 0) { notes.push('Phone: no takes in its Download folder.'); return; }
  let pulled = 0;
  let here = 0;
  for (const [, size, remote = ''] of found) {
    const name = path.posix.basename(remote);
    const target = path.join(folder, name);
    const have = await sizeOf(target);
    if (have === Number(size)) { here += 1; continue; }
    if (have !== null) { notes.push(`Phone: ${name} was not pulled, another recording of that name is already here.`); continue; }
    const tmp = path.join(folder, `.${name}.part`);
    const r = await run('adb', ['-s', serial, 'pull', remote, tmp]);
    if (r.code !== 0 || (await sizeOf(tmp)) !== Number(size)) {
      await unlink(tmp).catch(() => undefined);
      notes.push(`Phone: could not pull ${name} (${r.stderr.trim() || 'size differs'}).`);
      continue;
    }
    await chmod(tmp, 0o600);
    await rename(tmp, target);
    pulled += 1;
  }
  notes.push(`Phone: ${pulled} new take(s) pulled, ${here} already here; nothing was deleted on the phone.`);
}

export async function collectTakes(paths: CollectPaths = {}): Promise<{ folder: string; takes: string[]; notes: string[] }> {
  const folder = paths.folder ?? path.join(os.homedir(), 'Library/Caches/claritypledge-face-takes');
  const downloads = paths.downloads ?? path.join(os.homedir(), 'Downloads');
  const run = paths.run ?? defaultRunner;
  const notes: string[] = [];

  await mkdir(folder, { recursive: true, mode: 0o700 });
  await chmod(folder, 0o700); // also when it already existed

  let moved = 0;
  const inDownloads = await readdir(downloads).catch(() => [] as string[]);
  for (const name of inDownloads.filter(isTake)) {
    await moveIn(path.join(downloads, name), folder);
    moved += 1;
  }
  notes.push(`Downloads: ${moved} take(s) moved.`);

  await pullFromPhone(folder, paths.phoneDir ?? '/sdcard/Download', run, notes);

  const takes = (await readdir(folder)).filter((n) => isTake(n) && !n.startsWith('.')).sort().map((n) => path.join(folder, n));
  return { folder, takes, notes };
}
