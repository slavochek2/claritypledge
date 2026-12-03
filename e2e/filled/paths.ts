/** P1765 harness: per-checkout port and build dir, so two worktrees never share a server or a build. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(HERE, '../..');

function hash(s: string): number {
  return Math.abs([...s].reduce((h, c) => ((h << 5) - h + c.charCodeAt(0)) | 0, 0));
}

export const FILLED_PORT = Number(process.env.FILLED_PORT) || 7900 + (hash(REPO_ROOT) % 90);
export const FILLED_ROOT = process.env.FILLED_ROOT || path.join(os.tmpdir(), `p1765-filled-${hash(REPO_ROOT)}`);
export const FILLED_DIST = path.join(FILLED_ROOT, 'dist');
export const BASE_URL = `http://localhost:${FILLED_PORT}`;
export const SHOTS_DIR = process.env.P1765_SHOTS || path.join(FILLED_ROOT, 'shots');

/** Cut (or restore) the server for every client, the service worker included. */
export function setServerDown(down: boolean) {
  fs.mkdirSync(FILLED_ROOT, { recursive: true });
  const f = path.join(FILLED_ROOT, 'down');
  if (down) fs.writeFileSync(f, '1');
  else if (fs.existsSync(f)) fs.unlinkSync(f);
}
