import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { TakeMeta } from '../../src/app/tree/face-avatar/takes/take-file';
import { fitSize, readTake } from './read-take';

// The real reads need Chrome, ffmpeg and the network (reader library and model); opt in with FACE_TAKE_REAL=1.
const real = process.env.FACE_TAKE_REAL ? describe : describe.skip;

describe('fitSize', () => {
  it('shrinks the long side, keeps the shape, uses even numbers', () => {
    expect(fitSize(1280, 960, 640)).toEqual({ w: 640, h: 480 });
    expect(fitSize(960, 1280, 640)).toEqual({ w: 480, h: 640 });
    expect(fitSize(1000, 333, 640)).toEqual({ w: 640, h: 214 });
  });
  it('never enlarges', () => {
    expect(fitSize(320, 240, 640)).toEqual({ w: 320, h: 240 });
  });
});

describe('readTake refusals', () => {
  it('refuses a take inside a git work tree, before touching the file', async () => {
    await expect(readTake(path.join(__dirname, 'not-there.facetake'))).rejects.toThrow(/git work tree/);
  });
  it('refuses a file that is not a take', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'rt-'));
    const f = path.join(dir, 'x.facetake');
    await writeFile(f, 'hello');
    await expect(readTake(f)).rejects.toThrow(/not a face take/);
  });
});

const meta: TakeMeta = { take: 'pull-faces', mime: 'video/webm', device: 'test', camera: { width: 640, height: 480, larger: false }, before: { readings: 0, frames: 0, ms: 0, camera: 0 }, marks: [] };

/** The file format by hand: the project's setup file makes Blob unreliable here, and unpackHead is what pins it. */
const pack = (video: Uint8Array): Buffer => {
  const json = Buffer.from(JSON.stringify(meta));
  return Buffer.concat([Buffer.from(`FACETAKE1 ${json.length}\n`), json, video]);
};

const ROOT = path.resolve(__dirname, '../..');

/** esbuild cannot load inside the jsdom test environment, so a real read runs in its own process. */
const readInChild = (take: string, fresh: boolean): { frames: { t: number; scores: number[] | null; points: number[] | null }[] } => {
  const code = `import('./scripts/face-take/read-take.ts').then(async (m) => { const r = await m.readTake(${JSON.stringify(take)}, { fresh: ${fresh}, stallMs: 20000 }); process.stdout.write('@@' + JSON.stringify(r.readings)); }).catch((e) => { console.error(String(e)); process.exit(1); });`;
  const out = execFileSync('npx', ['--no-install', 'tsx', '-e', code], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 });
  return JSON.parse(out.slice(out.indexOf('@@') + 2)) as { frames: { t: number; scores: number[] | null; points: number[] | null }[] };
};

real('readTake on a picture with no face', () => {
  it('returns null scores for every frame, and a second read equals the first and the cache', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'rt-'));
    const video = path.join(dir, 'v.webm');
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=320x240:rate=30', '-t', '1', '-c:v', 'libvpx', video]);
    const take = path.join(dir, 't.facetake');
    await writeFile(take, pack(await readFile(video)));
    const a = readInChild(take, true);
    expect(a.frames).toHaveLength(30);
    expect(a.frames.every((f) => f.scores === null && f.points === null)).toBe(true);
    expect(a.frames[0]?.t).toBe(0);
    expect(readInChild(take, true)).toEqual(a);
    expect(readInChild(take, false)).toEqual(a);
    expect((await stat(`${take}.readings.json`)).mode & 0o777).toBe(0o600);
  }, 120_000);

  it('gives up with a message when ffmpeg cannot decode the video', async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), 'rt-'));
    const take = path.join(dir, 't.facetake');
    await writeFile(take, pack(Buffer.from('this is not a video')));
    expect(() => readInChild(take, true)).toThrow(/ffprobe|ffmpeg/);
  }, 60_000);
});
