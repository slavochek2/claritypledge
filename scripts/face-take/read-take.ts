/**
 * @file read-take.ts
 * @description The read step of the Mac scorer: every video frame of a `.facetake` goes through the page's real face
 * reader in a real Chrome, and the raw numbers (scores, points, head matrix) come back with the frame's own time.
 * Frames live in memory only: ffmpeg decodes them to a pipe, a localhost page pulls them, nothing touches the disk.
 * Privacy: only the reader library and its model are fetched from the internet; every other request fails loudly.
 */
import { createHash, randomUUID } from 'node:crypto';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { open, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { pinnedFile } from './pinned-files';
import type { TakeReadings } from '../../src/app/tree/face-avatar/takes/replay';
import { unpackHead, type TakeMeta } from '../../src/app/tree/face-avatar/takes/take-file';
import { PATCH_NAMES } from '../../src/app/tree/face-avatar/patches';

export interface ReadOptions {
  fresh?: boolean;
  /** Long side the reader sees, never enlarged. */
  longSide?: number;
  /** Milliseconds without progress before the read aborts. Only tests change it. */
  stallMs?: number;
}

/** What the last real (not cached) read learned about itself; for reports, not for results. */
export interface RunInfo {
  renderer: string;
  /** The reader's own log lines about its delegate: it falls back to CPU without saying so any other way. */
  delegateLog: string[];
  source: 'VideoFrame' | 'ImageData';
  frames: number;
  seconds: number;
}
export let lastRunInfo: RunInfo | null = null;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const READER_DIR = path.join(ROOT, 'src/app/tree/face-avatar');
const ALLOWED_HOSTS = new Set(['cdn.jsdelivr.net', 'storage.googleapis.com']);
/** ffmpeg may read this one file, as a phone's video and nothing else: a playlist inside it could name other files or addresses. */
const ONLY_VIDEO = ['-protocol_whitelist', 'subfile,file', '-format_whitelist', 'matroska,webm,mov,mp4'];
/** Frames held between ffmpeg and the page. Small: a 640-wide RGBA frame is over a megabyte. */
const QUEUE_MAX = 4;

// The page: pulls frames one by one, runs the page's own loadLandmarker, posts every result back.
const PAGE_SOURCE = `
import { loadLandmarker } from './face-reader';
import { patchNumbers } from './patches';
const w = window;
function renderer() {
  const gl = document.createElement('canvas').getContext('webgl2') ?? document.createElement('canvas').getContext('webgl');
  if (!gl) return 'no webgl';
  const x = gl.getExtension('WEBGL_debug_renderer_info');
  return x ? String(gl.getParameter(x.UNMASKED_RENDERER_WEBGL)) : 'unknown';
}
const round = (a) => Array.from(a);
w.__run = async () => {
  const gpu = renderer();
  const landmarker = await loadLandmarker();
  const size = await (await fetch('/size')).json();
  let source = 'VideoFrame';
  let prev = 0;
  let count = 0;
  let named = false;
  for (;;) {
    const res = await fetch('/next' + location.search);
    if (res.status === 204) break;
    if (!res.ok) throw new Error('frame server: ' + (await res.text()));
    const index = Number(res.headers.get('x-index'));
    const t = Number(res.headers.get('x-t'));
    const bytes = new Uint8Array(await res.arrayBuffer());
    // Strictly increasing, first above 0: the reader refuses anything else in video mode.
    const ts = Math.max(t + 1, prev + 0.001);
    prev = ts;
    const detect = (kind) => {
      if (kind === 'VideoFrame') {
        const frame = new VideoFrame(bytes, { format: 'RGBA', codedWidth: size.width, codedHeight: size.height, timestamp: Math.round(t * 1000) });
        try { return landmarker.detectForVideo(frame, ts); } finally { frame.close(); }
      }
      return landmarker.detectForVideo(new ImageData(new Uint8ClampedArray(bytes.buffer, bytes.byteOffset, bytes.byteLength), size.width, size.height), ts);
    };
    let r;
    try {
      r = detect(source);
    } catch (err) {
      if (count > 0 || source !== 'VideoFrame') throw err;
      source = 'ImageData'; // the reader refused a VideoFrame on the very first frame
      prev = 0;
      r = detect(source);
    }
    const cats = r.faceBlendshapes?.[0]?.categories;
    const body = { names: null, scores: null, points: null, matrix: null, patches: null };
    if (cats && cats.length) {
      const kept = cats.filter((c) => c.categoryName !== '_neutral');
      if (!named) { body.names = kept.map((c) => c.categoryName); named = true; }
      body.scores = kept.map((c) => c.score);
      const pts = r.faceLandmarks?.[0];
      body.points = pts ? pts.flatMap((p) => [p.x, p.y, p.z]) : null;
      // The same bytes the reader got; only the numbers leave.
      body.patches = pts ? patchNumbers({ data: bytes, width: size.width, height: size.height }, pts) : null;
      const m = r.facialTransformationMatrixes?.[0]?.data;
      body.matrix = m ? round(m) : null;
    }
    const post = await fetch('/result' + location.search + '&i=' + index, { method: 'POST', body: JSON.stringify(body) });
    if (!post.ok) throw new Error('result server: ' + (await post.text()));
    count += 1;
  }
  return { renderer: gpu, source, frames: count };
};
`;

const PAGE_HTML = '<!doctype html><meta charset="utf-8"><title>reader</title><script type="module" src="/bundle.js"></script>';

const PAGE_HEADERS = { 'content-type': 'text/html', 'content-security-policy': `connect-src 'self' blob: data: ${[...ALLOWED_HOSTS].map((h) => `https://${h}`).join(' ')}` };

const sha256 = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
/** Six decimals; `+ 0` turns -0 into 0 so a cached result equals a fresh one. */
const r6 = (v: number): number => {
  if (!Number.isFinite(v)) throw new Error('The reader returned a number that is not finite.');
  return Math.round(v * 1e6) / 1e6 + 0;
};

interface Done { code: number | null; stdout: Buffer; stderr: string }

/** Runs a command to the end; the message of a failure is the command's own stderr. */
function run(cmd: string, args: string[]): Promise<Done> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    let err = '';
    child.stdout.on('data', (d: Buffer) => out.push(d));
    child.stderr.on('data', (d: Buffer) => { err += d.toString(); });
    child.on('error', (e) => reject(new Error(`${cmd}: ${e.message}`)));
    child.on('close', (code) => resolve({ code, stdout: Buffer.concat(out), stderr: err }));
  });
}

async function refuseInsideGit(file: string): Promise<void> {
  const r = await run('git', ['-C', path.dirname(file), 'rev-parse', '--is-inside-work-tree']).catch(() => null);
  if (r && r.code === 0 && r.stdout.toString().trim() === 'true') {
    throw new Error(`Refusing to read a take that lies inside a git work tree: ${file}`);
  }
}

/** The header is a few kB at most; read a block, and double it while the take looks cut off. */
async function readHead(file: string, size: number): Promise<{ meta: TakeMeta; videoStart: number }> {
  const fh = await open(file, 'r');
  try {
    for (let want = 64 * 1024; ; want *= 2) {
      const n = Math.min(want, size);
      const buf = Buffer.alloc(n);
      await fh.read(buf, 0, n, 0);
      try {
        return unpackHead(buf);
      } catch (err) {
        if (n >= size || !(err instanceof Error) || !/cut off/.test(err.message)) throw err;
      }
    }
  } finally {
    await fh.close();
  }
}

function hashFile(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    createReadStream(file).on('data', (d) => h.update(d)).on('error', reject).on('end', () => resolve(h.digest('hex')));
  });
}

async function bundleReader(): Promise<{ code: string; hash: string }> {
  const { build } = await import('esbuild'); // lazy: importing this file must work where esbuild cannot load (jsdom tests)
  const out = await build({
    stdin: { contents: PAGE_SOURCE, resolveDir: READER_DIR, loader: 'js', sourcefile: 'page-entry.js' },
    bundle: true, write: false, format: 'esm', platform: 'browser', target: 'chrome120', logLevel: 'silent', absWorkingDir: ROOT,
  });
  const code = out.outputFiles[0]?.text;
  if (!code) throw new Error('esbuild produced no reader bundle.');
  return { code, hash: sha256(code) };
}

interface Probe { width: number; height: number; times: number[] }

/** Frame size and every frame's time, read through ffmpeg's slice protocol so the video is never copied out. */
async function probeVideo(url: string): Promise<Probe> {
  const stream = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_streams', '-of', 'json', ...ONLY_VIDEO, '-i', url]);
  if (stream.code !== 0) throw new Error(`ffprobe failed: ${stream.stderr.trim()}`);
  const s = (JSON.parse(stream.stdout.toString()) as { streams?: { width?: number; height?: number; side_data_list?: { rotation?: number }[]; tags?: { rotate?: string } }[] }).streams?.[0];
  if (!s?.width || !s.height) throw new Error('ffprobe found no video stream in the take.');
  const rotation = Math.abs(s.side_data_list?.find((d) => d.rotation !== undefined)?.rotation ?? Number(s.tags?.rotate ?? 0));
  const turned = rotation % 180 === 90; // ffmpeg decodes upright; the stream size is the sensor's
  const frames = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'frame=best_effort_timestamp_time', '-of', 'json', ...ONLY_VIDEO, '-i', url]);
  if (frames.code !== 0) throw new Error(`ffprobe failed: ${frames.stderr.trim()}`);
  const list = (JSON.parse(frames.stdout.toString()) as { frames?: { best_effort_timestamp_time?: string }[] }).frames ?? [];
  const times = list.map((f) => Number(f.best_effort_timestamp_time));
  if (!times.length || times.some((x) => !Number.isFinite(x))) throw new Error('ffprobe gave no usable time stamp for every frame.');
  // The frames come from ffmpeg in this order: sorting would put a time on the wrong picture.
  if (times.some((x, i) => i > 0 && x < (times[i - 1] ?? x))) throw new Error('The time stamps of the video go backwards.');
  const start = times[0] ?? 0;
  return { width: turned ? s.height : s.width, height: turned ? s.width : s.height, times: times.map((x) => (x - start) * 1000) };
}

/** Long side = longSide, never enlarged, even numbers, shape kept. */
export function fitSize(width: number, height: number, longSide: number): { w: number; h: number } {
  const f = Math.min(1, longSide / Math.max(width, height));
  const even = (n: number) => Math.max(2, Math.round((n * f) / 2) * 2);
  return { w: even(width), h: even(height) };
}

const takeSliceUrl = (file: string, videoStart: number) => `subfile,,start,${videoStart},end,0,,:file:${file}`;

interface Posted { names: string[] | null; scores: number[] | null; points: number[] | null; matrix: number[] | null; patches: number[] | null }

async function readFrames(file: string, videoStart: number, key: string, bundle: string, o: Required<Pick<ReadOptions, 'longSide' | 'stallMs'>>): Promise<TakeReadings> {
  const t0 = Date.now();
  const url = takeSliceUrl(file, videoStart);
  const probe = await probeVideo(url);
  const { w, h } = fitSize(probe.width, probe.height, o.longSide);
  const frameBytes = w * h * 4;

  const cleanups: (() => unknown)[] = [];
  let failNow: (e: Error) => void = () => undefined;
  const failure = new Promise<never>((_, rej) => { failNow = rej; });
  failure.catch(() => undefined);
  let last = Date.now();
  const progress = () => { last = Date.now(); };
  const stall = new Promise<never>((_, rej) => {
    const id = setInterval(() => {
      if (Date.now() - last > o.stallMs) rej(new Error(`No progress for ${Math.round(o.stallMs / 1000)} s, giving up.`));
    }, 250);
    cleanups.push(() => clearInterval(id));
  });
  stall.catch(() => undefined);

  try {
    // ffmpeg: frames to a pipe; paused whenever the page is behind.
    const ffmpeg: ChildProcessWithoutNullStreams = spawn('ffmpeg', [
      '-v', 'error', ...ONLY_VIDEO, '-i', url, '-fps_mode', 'passthrough', '-vf', `scale=${w}:${h}`, '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1',
    ]);
    cleanups.push(() => { if (ffmpeg.exitCode === null) ffmpeg.kill('SIGKILL'); });
    let ffErr = '';
    ffmpeg.stderr.on('data', (d: Buffer) => { ffErr += d.toString(); progress(); });
    const queue: Buffer[] = [];
    const waiters: http.ServerResponse[] = [];
    let chunks: Buffer[] = [];
    let held = 0;
    let produced = 0;
    let served = 0;
    let ended = false;
    const send = (res: http.ServerResponse, frame: Buffer) => {
      const i = served++;
      if (i >= probe.times.length) { failNow(new Error(`ffmpeg decoded more frames than the ${probe.times.length} time stamps ffprobe found.`)); return; }
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'x-index': String(i), 'x-t': String(probe.times[i]) });
      res.end(frame);
      progress();
    };
    ffmpeg.stdout.on('data', (d: Buffer) => {
      chunks.push(d);
      held += d.length;
      if (held < frameBytes) return;
      const all = Buffer.concat(chunks);
      let at = 0;
      for (; all.length - at >= frameBytes; at += frameBytes) {
        const frame = all.subarray(at, at + frameBytes);
        produced += 1;
        const waiter = waiters.shift();
        if (waiter) send(waiter, frame); else queue.push(frame);
      }
      chunks = at < all.length ? [all.subarray(at)] : [];
      held = all.length - at;
      if (queue.length >= QUEUE_MAX) ffmpeg.stdout.pause();
      progress();
    });
    ffmpeg.on('error', (e) => failNow(new Error(`ffmpeg: ${e.message}`)));
    ffmpeg.on('close', (code, signal) => {
      if (signal) return; // killed by cleanup
      if (code !== 0) { failNow(new Error(`ffmpeg failed (exit ${code}): ${ffErr.trim()}`)); return; }
      if (held) { failNow(new Error(`ffmpeg ended in the middle of a frame (${held} stray bytes). ${ffErr.trim()}`)); return; }
      if (produced !== probe.times.length) {
        failNow(new Error(`ffmpeg decoded ${produced} frames but ffprobe found ${probe.times.length} time stamps.`));
        return;
      }
      ended = true;
      for (const waiter of waiters.splice(0)) waiter.writeHead(204).end();
    });

    // The page's server: one page, one bundle, frames out, results in.
    const pass = randomUUID();
    const posted: (Posted | undefined)[] = [];
    const server = http.createServer((req, res) => {
      progress();
      const u = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (u.pathname === '/') { res.writeHead(200, PAGE_HEADERS).end(PAGE_HTML); return; }
      if (u.pathname === '/bundle.js') { res.writeHead(200, { 'content-type': 'text/javascript' }).end(bundle); return; }
      if (u.pathname === '/size') { res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ width: w, height: h })); return; }
      // Frames go only to the page opened below, and results come only from it, not from whatever else on this Mac finds the port.
      if (u.pathname === '/next' && u.searchParams.get('pass') === pass) {
        const frame = queue.shift();
        if (frame) {
          if (queue.length < QUEUE_MAX) ffmpeg.stdout.resume();
          send(res, frame);
        } else if (ended) res.writeHead(204).end();
        else waiters.push(res);
        return;
      }
      if (u.pathname === '/result' && req.method === 'POST' && u.searchParams.get('pass') === pass) {
        const body: Buffer[] = [];
        req.on('data', (d: Buffer) => body.push(d));
        req.on('end', () => {
          try {
            posted[Number(u.searchParams.get('i'))] = JSON.parse(Buffer.concat(body).toString()) as Posted;
            res.writeHead(200).end('ok');
            progress();
          } catch (e) {
            res.writeHead(400).end(String(e));
          }
        });
        return;
      }
      res.writeHead(404).end('not found');
    });
    cleanups.push(() => { server.closeAllConnections(); server.close(); });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

    const { chromium } = await import('playwright');
    const browser = await chromium.launch({
      channel: 'chrome', headless: true,
      args: process.env.FACE_TAKE_CPU ? ['--disable-gpu'] : ['--use-angle=metal', '--enable-gpu'],
    });
    cleanups.push(() => browser.close());
    const context = await browser.newContext();
    // Anything but our own server and a GET for the reader library or its model is refused, and the read fails.
    await context.route('**/*', (route) => {
      const req = route.request();
      const u = new URL(req.url());
      if (u.origin === origin) { void route.continue(); return; }
      if (req.method() === 'GET' && u.protocol === 'https:' && ALLOWED_HOSTS.has(u.hostname)) {
        pinnedFile(req.url(), progress).then(
          (f) => route.fulfill({ body: f.body, contentType: f.contentType, headers: { 'access-control-allow-origin': '*' } }),
        ).catch((e: unknown) => failNow(e instanceof Error ? e : new Error(String(e))));
        return;
      }
      failNow(new Error(`Blocked a request the reader must not make: ${req.method()} ${req.url()}`));
      void route.abort();
    });
    // Sockets do not pass through the rule above.
    await context.routeWebSocket(/.*/, (ws) => {
      failNow(new Error(`Blocked a socket the reader must not open: ${ws.url()}`));
      void ws.close();
    });
    const page = await context.newPage();
    // The reader falls back to CPU silently; its own log lines are the only trace of which delegate ran.
    const delegateLog = new Set<string>();
    page.on('console', (m) => { if (/delegate|gpu|gl_context|xnnpack/i.test(m.text())) delegateLog.add(m.text().slice(0, 160)); });
    page.on('pageerror', (e) => failNow(new Error(`Page error: ${e.message}`)));
    await page.goto(`${origin}/?pass=${pass}`);
    await page.waitForFunction('typeof window.__run === "function"');
    progress();
    const info = (await Promise.race([page.evaluate('window.__run()'), failure, stall])) as { renderer: string; source: 'VideoFrame' | 'ImageData'; frames: number };
    if (/swiftshader|llvmpipe|software/i.test(info.renderer)) {
      console.warn(`face-take: Chrome is not using the graphics card (renderer: ${info.renderer}); reading will be slow.`);
    }
    if (info.frames !== probe.times.length || produced !== probe.times.length) {
      throw new Error(`The page read ${info.frames} frames, ffmpeg made ${produced}, ffprobe found ${probe.times.length} time stamps.`);
    }

    let names: string[] = [];
    const frames = probe.times.map((t, i) => {
      const p = posted[i];
      if (!p) throw new Error(`No result came back for frame ${i}.`);
      if (p.names && !names.length) names = p.names;
      if (p.scores && p.scores.length !== names.length) throw new Error(`Frame ${i} has ${p.scores.length} scores, expected ${names.length}.`);
      return { t: r6(t), scores: p.scores?.map(r6) ?? null, points: p.points?.map(r6) ?? null, matrix: p.matrix?.map(r6) ?? null, patches: p.patches?.map(r6) ?? null };
    });
    lastRunInfo = { renderer: info.renderer, delegateLog: [...delegateLog], source: info.source, frames: info.frames, seconds: (Date.now() - t0) / 1000 };
    return { key, width: w, height: h, names, patchNames: PATCH_NAMES, frames };
  } finally {
    for (const c of cleanups.reverse()) {
      try { await c(); } catch { /* cleanup must not hide the real error */ }
    }
  }
}

export async function readTake(file: string, opts: ReadOptions = {}): Promise<{ meta: TakeMeta; readings: TakeReadings }> {
  const abs = path.resolve(file);
  const longSide = opts.longSide ?? 640;
  await refuseInsideGit(abs);
  const { meta, videoStart } = await readHead(abs, (await stat(abs)).size);
  const bundle = await bundleReader();
  const key = sha256(`${await hashFile(abs)}\n${bundle.hash}\n${longSide}`);
  const cache = `${abs}.readings.json`;
  if (!opts.fresh) {
    try {
      const cached = JSON.parse(await readFile(cache, 'utf8')) as TakeReadings;
      if (cached.key === key) return { meta, readings: cached };
    } catch { /* no usable cache: read again */ }
  }
  const readings = await readFrames(abs, videoStart, key, bundle.code, { longSide, stallMs: opts.stallMs ?? 60_000 });
  const tmp = `${cache}.${process.pid}.tmp`;
  try {
    await writeFile(tmp, JSON.stringify(readings), { mode: 0o600 });
    await rename(tmp, cache);
  } catch (err) {
    await unlink(tmp).catch(() => undefined);
    throw err;
  }
  return { meta, readings };
}
