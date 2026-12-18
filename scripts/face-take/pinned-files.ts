/**
 * @file pinned-files.ts
 * @description The reader library and its model, kept on this Mac after the first download: they are 18 MB, every read
 * starts an empty Chrome, and a slow line would make each recording wait for them again. The addresses name a fixed
 * version, so a stored copy does not go stale. Nothing about a recording is ever stored here.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export interface Pinned { body: Buffer; contentType: string }

const FOLDER = path.join(os.homedir(), 'Library/Caches/claritypledge-face-reader');
const TYPES: Record<string, string> = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm' };

/** `onProgress` is called for every piece that arrives, so a slow download is not taken for a stuck one. */
export async function pinnedFile(url: string, onProgress: () => void, folder = FOLDER): Promise<Pinned> {
  const { pathname } = new URL(url);
  const contentType = TYPES[path.posix.extname(pathname)] ?? 'application/octet-stream';
  const file = path.join(folder, `${createHash('sha256').update(url).digest('hex').slice(0, 16)}-${path.posix.basename(pathname)}`);
  const stored = await readFile(file).catch(() => null);
  if (stored) return { body: stored, contentType };

  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Could not download ${url}: ${res.status}`);
  const pieces: Uint8Array[] = [];
  const reader = res.body.getReader();
  for (let r = await reader.read(); !r.done; r = await reader.read()) { pieces.push(r.value); onProgress(); }
  const body = Buffer.concat(pieces);
  await mkdir(folder, { recursive: true });
  const tmp = `${file}.${process.pid}.part`;
  await writeFile(tmp, body);
  await rename(tmp, file);
  return { body, contentType };
}
