import { mkdtemp, readdir, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pinnedFile } from './pinned-files';

const URL_1 = 'https://cdn.example/lib@1.4.0/wasm/reader.wasm';
let folder = '';
/** Arrives in pieces, as from a slow line; with `cut`, the connection breaks before the end. */
const serve = (pieces: string[], cut = false, status = 200) => vi.fn(() => Promise.resolve({
  ok: status < 400, status,
  body: new ReadableStream<Uint8Array>({
    start(c) {
      for (const p of pieces) c.enqueue(new TextEncoder().encode(p));
      if (!cut) c.close();
    },
    pull(c) { if (cut) c.error(new Error('connection lost')); },
  }),
}));

beforeEach(async () => { folder = await mkdtemp(path.join(os.tmpdir(), 'pinned-')); });
afterEach(async () => { vi.unstubAllGlobals(); await rm(folder, { recursive: true, force: true }); });

describe('pinnedFile', () => {
  it('downloads once, says so piece by piece, and then answers from this Mac', async () => {
    const fetched = serve(['ab', 'cd', 'ef']);
    vi.stubGlobal('fetch', fetched);
    const progress = vi.fn();
    const first = await pinnedFile(URL_1, progress, folder);
    expect([first.body.toString(), first.contentType]).toEqual(['abcdef', 'application/wasm']);
    expect(progress).toHaveBeenCalledTimes(3);
    expect((await pinnedFile(URL_1, progress, folder)).body.toString()).toBe('abcdef');
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it('another version is another file, although the name is the same', async () => {
    vi.stubGlobal('fetch', serve(['old']));
    await pinnedFile(URL_1, vi.fn(), folder);
    vi.stubGlobal('fetch', serve(['new']));
    expect((await pinnedFile(URL_1.replace('1.4.0', '1.5.0'), vi.fn(), folder)).body.toString()).toBe('new');
  });

  it('a download that breaks off or is refused leaves nothing behind that a later read would trust', async () => {
    vi.stubGlobal('fetch', serve(['ab'], true));
    await expect(pinnedFile(URL_1, vi.fn(), folder)).rejects.toThrow('connection lost');
    vi.stubGlobal('fetch', serve(['not found'], false, 404));
    await expect(pinnedFile(URL_1, vi.fn(), folder)).rejects.toThrow('404');
    expect(await readdir(folder)).toEqual([]);
  });
});
