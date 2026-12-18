import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCtx, detectIfDue } from '../face-loop';
import { unpackHead } from './take-file';
import { lengthMs, planOf } from './take-plan';
import { useTakeRecorder } from './use-take-recorder';

const PLAN = planOf('pull-faces');
const TOTAL_MS = PLAN ? lengthMs(PLAN) : 0;
/** Switch wait + measurement, before the recorder starts. */
const PREPARE_MS = 1400;

interface Rig {
  fps: { current: number };
  settings: { width: number; height: number };
  refuseBig: { current: boolean };
  applyConstraints: ReturnType<typeof vi.fn>;
  listeners: Record<string, (() => void)[]>;
  video: HTMLVideoElement;
  lock: { release: ReturnType<typeof vi.fn> };
  recorders: FakeRecorder[];
  audio: { closed: number; beeps: number[] };
  clicks: { name: string; href: string }[];
  blobs: Map<string, Blob>;
}

let rig: Rig;
let hidden = false;

class FakeRecorder extends EventTarget {
  static supported = ['video/webm;codecs=vp8', 'video/webm'];
  static isTypeSupported = (t: string) => FakeRecorder.supported.includes(t);
  /** How long after `start()` the browser says the recording runs. On a Galaxy S22: about 200 to 350 ms. */
  static saysSoAfterMs = 0;
  state: 'inactive' | 'recording' = 'inactive';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  constructor(public stream: unknown, public options: { mimeType: string; videoBitsPerSecond: number }) {
    super();
    rig.recorders.push(this);
  }
  start() {
    this.state = 'recording';
    setTimeout(() => this.dispatchEvent(new Event('start')), FakeRecorder.saysSoAfterMs);
  }
  stop() {
    this.state = 'inactive';
    setTimeout(() => {
      this.ondataavailable?.({ data: new Blob(['VIDEOBYTES']) });
      this.dispatchEvent(new Event('stop'));
    }, 0);
  }
}

function makeRig(): Rig {
  const fps = { current: 30 };
  const settings = { width: 640, height: 480 };
  const refuseBig = { current: false };
  const listeners: Record<string, (() => void)[]> = {};
  const applyConstraints = vi.fn((c: { width?: { ideal: number } }) => {
    if (c.width?.ideal === 1280) {
      if (refuseBig.current) return Promise.reject(new Error('refused'));
      settings.width = 1280; settings.height = 960;
    } else { settings.width = 640; settings.height = 480; }
    return Promise.resolve();
  });
  const track = {
    getSettings: () => ({ ...settings }),
    applyConstraints,
    addEventListener: (t: string, fn: () => void) => { (listeners[t] ??= []).push(fn); },
    removeEventListener: (t: string, fn: () => void) => { listeners[t] = (listeners[t] ?? []).filter((f) => f !== fn); },
  };
  const timers = new Map<number, ReturnType<typeof setTimeout>>();
  let handle = 0;
  let presented = 0;
  const video = {
    srcObject: { getVideoTracks: () => [track] },
    readyState: 4, currentTime: 0, videoWidth: 640, videoHeight: 480,
    requestVideoFrameCallback: (cb: (n: number, m: { presentedFrames: number }) => void) => {
      handle += 1;
      const mine = handle;
      timers.set(mine, setTimeout(() => { presented += 1; cb(0, { presentedFrames: presented }); }, 1000 / fps.current));
      return mine;
    },
    cancelVideoFrameCallback: (h: number) => { clearTimeout(timers.get(h)); },
  } as unknown as HTMLVideoElement;
  return { fps, settings, refuseBig, applyConstraints, listeners, video, lock: { release: vi.fn(() => Promise.resolve()) }, recorders: [], audio: { closed: 0, beeps: [] }, clicks: [], blobs: new Map() };
}

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  rig = makeRig();
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  vi.stubGlobal('MediaStream', class { constructor(public tracks: unknown[]) {} });
  vi.stubGlobal('AudioContext', class {
    destination = {}; currentTime = 0;
    createOscillator() { const o = { frequency: { value: 0 }, connect() {}, start() { rig.audio.beeps.push(o.frequency.value); }, stop() {} }; return o; }
    close() { rig.audio.closed += 1; return Promise.resolve(); }
  });
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: vi.fn(() => Promise.resolve(rig.lock)) } });
  let n = 0;
  URL.createObjectURL = (b: Blob | MediaSource) => { n += 1; const u = `blob:fake-${n}`; rig.blobs.set(u, b as Blob); return u; };
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function click(this: HTMLAnchorElement) {
    rig.clicks.push({ name: this.download, href: this.href });
  });
});
afterEach(() => { FakeRecorder.saysSoAfterMs = 0; vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function setup() {
  const ctxRef = { current: createCtx() };
  const videoRef = { current: rig.video };
  const hook = renderHook(() => useTakeRecorder({ ctxRef, videoRef }));
  return { ...hook, ctxRef };
}
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const start = (h: ReturnType<typeof setup>, id: 'pull-faces' | 'take-1' = 'pull-faces') => act(() => { void h.result.current.record(id); });

async function recordWholeTake(h: ReturnType<typeof setup>) {
  start(h);
  await advance(PREPARE_MS + TOTAL_MS + 500);
  await advance(100);
}

const lastCall = () => rig.applyConstraints.mock.calls.at(-1)?.[0] as { width: { ideal: number } } | undefined;

async function bytesOf(blob: Blob): Promise<Uint8Array> {
  // jsdom's Blob has no arrayBuffer(), and its FileReader needs real timers. Call this after the take is over.
  vi.useRealTimers();
  const buffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as ArrayBuffer);
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });
  return new Uint8Array(buffer);
}

describe('useTakeRecorder: a whole take', () => {
  it('saves one file with the marks, the camera facts and the video, and puts everything back', async () => {
    const h = setup();
    h.ctxRef.current.readings.tick(performance.now());
    await recordWholeTake(h);

    expect(h.result.current.state.status).toBe('saved');
    expect(rig.clicks).toHaveLength(1);
    expect(rig.clicks[0]?.name).toMatch(/^pull-faces-\d{8}-\d{6}\.facetake$/);
    expect(h.result.current.state.fileName).toBe(rig.clicks[0]?.name);

    const blob = rig.blobs.get(rig.clicks[0]?.href ?? '');
    const bytes = await bytesOf(blob as Blob);
    const { meta, videoStart } = unpackHead(bytes);
    expect(new TextDecoder().decode(bytes.subarray(videoStart))).toBe('VIDEOBYTES');
    expect(meta.take).toBe('pull-faces');
    expect(meta.mime).toBe('video/webm;codecs=vp8');
    expect(meta.camera).toEqual({ width: 1280, height: 960, larger: true });
    expect(meta.before.readings).toBe(1);
    expect(meta.marks.map((m) => m.id)).toEqual(PLAN?.prompts.map((p) => p.id));
    const rest = meta.marks[0];
    expect(rest?.read).toBeLessThan(100);
    expect(Math.abs((rest?.from ?? 0) - 3000)).toBeLessThan(120);
    expect(Math.abs((rest?.to ?? 0) - 7000)).toBeLessThan(120);
    const last = meta.marks.at(-1);
    expect(Math.abs((last?.to ?? 0) - TOTAL_MS)).toBeLessThan(600);
    expect(rig.recorders[0]?.options.videoBitsPerSecond).toBe(8_000_000);
    expect(rig.recorders[0]?.options.mimeType).toBe('video/webm;codecs=vp8');

    expect(h.ctxRef.current.paused).toBe(false);
    expect(rig.lock.release).toHaveBeenCalled();
    expect(lastCall()?.width.ideal).toBe(640);
    expect(rig.audio.closed).toBeGreaterThan(0);
    expect(rig.audio.beeps.filter((b) => b === 880)).toHaveLength(PLAN?.prompts.length ?? -1);
    expect(rig.audio.beeps.filter((b) => b === 440)).toHaveLength(PLAN?.prompts.length ?? -1);
  });

  it('save again downloads the same file; starting another take drops it', async () => {
    const h = setup();
    await recordWholeTake(h);
    const first = rig.clicks[0];
    act(() => h.result.current.saveAgain());
    expect(rig.clicks).toHaveLength(2);
    expect(rig.clicks[1]?.name).toBe(first?.name);
    expect(rig.blobs.get(rig.clicks[1]?.href ?? '')).toBe(rig.blobs.get(first?.href ?? ''));
    start(h);
    await advance(10);
    act(() => h.result.current.saveAgain());
    expect(rig.clicks).toHaveLength(2);
  });

  it('keeps the face reader paused for the whole take', async () => {
    const h = setup();
    const detectForVideo = vi.fn(() => ({ faceBlendshapes: [], facialTransformationMatrixes: [] }));
    h.ctxRef.current.landmarker = { detectForVideo, close: vi.fn() } as never;
    start(h);
    await advance(PREPARE_MS + 3000);
    expect(h.result.current.state.status).toBe('recording');
    expect(h.ctxRef.current.paused).toBe(true);
    rig.video.currentTime = 5;
    expect(detectIfDue(h.ctxRef.current, rig.video, performance.now())).toBeNull();
    expect(detectForVideo).not.toHaveBeenCalled();
    await advance(TOTAL_MS);
    rig.video.currentTime = 6;
    detectIfDue(h.ctxRef.current, rig.video, performance.now());
    expect(detectForVideo).toHaveBeenCalledTimes(1);
  });

  it('ignores a second record while one is preparing or running', async () => {
    const h = setup();
    start(h);
    start(h);
    await advance(PREPARE_MS + 500);
    start(h, 'take-1');
    await advance(100);
    expect(rig.recorders).toHaveLength(1);
    expect(h.result.current.state.takeId).toBe('pull-faces');
    expect(navigator.wakeLock.request).toHaveBeenCalledTimes(1);
  });
});

describe('useTakeRecorder: the larger picture', () => {
  it('goes on at the usual size when the larger one is refused', async () => {
    rig.refuseBig.current = true;
    const h = setup();
    await recordWholeTake(h);
    const { meta } = unpackHead(await bytesOf(rig.blobs.get(rig.clicks[0]?.href ?? '') as Blob));
    expect(meta.camera).toEqual({ width: 640, height: 480, larger: false });
    expect(h.result.current.state.status).toBe('saved');
  });

  it('goes back to the usual size when the larger one comes under 24 frames a second', async () => {
    rig.fps.current = 20;
    const h = setup();
    start(h);
    await advance(PREPARE_MS + 200);
    const widths = rig.applyConstraints.mock.calls.map((c) => (c[0] as { width: { ideal: number } }).width.ideal);
    expect(widths.slice(0, 2)).toEqual([1280, 640]);
    expect(h.result.current.state.status).toBe('recording');
    await advance(TOTAL_MS + 600);
    const { meta } = unpackHead(await bytesOf(rig.blobs.get(rig.clicks[0]?.href ?? '') as Blob));
    expect(meta.camera.larger).toBe(false);
    expect(meta.camera.width).toBe(640);
  });
});

describe('useTakeRecorder: a take cut short saves nothing and puts everything back', () => {
  const cuts: { name: string; text: RegExp; cut: (h: ReturnType<typeof setup>) => void }[] = [
    { name: 'Stop', text: /stopped/, cut: (h) => act(() => h.result.current.stop()) },
    { name: 'page hidden', text: /hidden/, cut: () => act(() => { hidden = true; document.dispatchEvent(new Event('visibilitychange')); }) },
    { name: 'camera lost', text: /camera stopped/, cut: () => act(() => { rig.listeners.ended?.forEach((f) => f()); }) },
    { name: 'recorder error', text: /recording failed/, cut: () => act(() => { rig.recorders[0]?.dispatchEvent(new Event('error')); }) },
  ];

  it.each(cuts)('$name', async ({ text, cut }) => {
    const h = setup();
    start(h);
    await advance(PREPARE_MS + 3500);
    expect(h.ctxRef.current.paused).toBe(true);
    cut(h);
    await advance(TOTAL_MS);
    expect(h.result.current.state.status).toBe('cut');
    expect(h.result.current.state.reason).toMatch(text);
    expect(rig.clicks).toHaveLength(0);
    expect(h.ctxRef.current.paused).toBe(false);
    expect(rig.lock.release).toHaveBeenCalled();
    expect(lastCall()?.width.ideal).toBe(640);
    expect(rig.audio.closed).toBeGreaterThan(0);
    expect(rig.recorders[0]?.state).toBe('inactive');
    expect(rig.listeners.ended ?? []).toHaveLength(0);
    // A new take can start after a cut.
    start(h);
    await advance(10);
    expect(h.result.current.state.status).toBe('preparing');
  });

  it('the page closing during the take', async () => {
    const h = setup();
    start(h);
    await advance(PREPARE_MS + 3500);
    h.unmount();
    await advance(TOTAL_MS);
    expect(rig.clicks).toHaveLength(0);
    expect(h.ctxRef.current.paused).toBe(false);
    expect(rig.lock.release).toHaveBeenCalled();
    expect(lastCall()?.width.ideal).toBe(640);
    expect(rig.audio.closed).toBeGreaterThan(0);
  });

  it('the camera lost while the larger picture is still being measured', async () => {
    const h = setup();
    start(h);
    await advance(600);
    expect(h.result.current.state.status).toBe('preparing');
    act(() => { rig.listeners.ended?.forEach((f) => f()); });
    await advance(TOTAL_MS);
    expect(h.result.current.state.status).toBe('cut');
    expect(rig.recorders).toHaveLength(0);
    expect(h.ctxRef.current.paused).toBe(false);
    expect(rig.clicks).toHaveLength(0);
  });
});

describe('useTakeRecorder: failures', () => {
  it('says so when the browser cannot record, and leaves the reader running', async () => {
    FakeRecorder.supported = [];
    const h = setup();
    start(h);
    await advance(PREPARE_MS + 100);
    FakeRecorder.supported = ['video/webm;codecs=vp8', 'video/webm'];
    expect(h.result.current.state.status).toBe('failed');
    expect(h.result.current.state.reason).toMatch(/cannot record/);
    expect(h.ctxRef.current.paused).toBe(false);
    expect(lastCall()?.width.ideal).toBe(640);
  });
});

describe('useTakeRecorder: the clock of the prompts', () => {
  it('starts with the first picture, as the video does, not when the recorder says it runs', async () => {
    const h = setup();
    start(h);
    await advance(1250); // just before the recorder starts
    // A slow camera: the first picture comes half a second after the recorder started.
    rig.fps.current = 2;
    const pictures = rig.video as unknown as { requestVideoFrameCallback: (cb: (...a: unknown[]) => void) => number };
    let first = 0;
    const real = pictures.requestVideoFrameCallback;
    pictures.requestVideoFrameCallback = (cb) => real.call(rig.video, (...a) => { if (rig.recorders.length && !first) first = performance.now(); cb(...a); });
    await advance(1200);
    expect(h.result.current.state.status).toBe('recording');
    expect(first).toBeGreaterThan(0);
    // The rest prompt holds from 3 s after the first picture: the beep marks it.
    const beforeHold = first + 3000 - performance.now();
    await advance(beforeHold - 20);
    expect(rig.audio.beeps).toEqual([]);
    await advance(120);
    expect(rig.audio.beeps).toEqual([880]);
  });

  it('counts from the first picture recorded, not from the late message that the recording runs', async () => {
    FakeRecorder.saysSoAfterMs = 300;
    const h = setup();
    await recordWholeTake(h);
    expect(h.result.current.state.status).toBe('saved');
    const bytes = await bytesOf(rig.blobs.get(rig.clicks[0]?.href ?? '') as Blob);
    // The video already held about 0.3 s of pictures when the first prompt was shown.
    const shown = unpackHead(bytes).meta.marks[0]?.read ?? 0;
    expect(shown).toBeGreaterThan(220);
    expect(shown).toBeLessThan(320);
  });

  it('a camera that sends no picture fails the take instead of waiting for ever', async () => {
    const h = setup();
    start(h);
    await advance(1250); // just before the recorder starts
    (rig.video as unknown as { requestVideoFrameCallback: () => number }).requestVideoFrameCallback = () => 0;
    await advance(4000);
    expect(h.result.current.state).toMatchObject({ status: 'failed' });
    expect(h.result.current.state.reason).toContain('no picture');
    expect(h.ctxRef.current.paused).toBe(false);
    expect(rig.clicks).toEqual([]);
  });

  it('a camera that never answers the request for a larger picture can still be stopped', async () => {
    const h = setup();
    rig.applyConstraints.mockImplementationOnce(() => new Promise(() => undefined));
    start(h);
    await advance(5000);
    expect(h.result.current.state.status).toBe('preparing');
    act(() => h.result.current.stop('The camera went off. Nothing was saved.'));
    await advance(50);
    expect(h.result.current.state).toMatchObject({ status: 'cut', reason: 'The camera went off. Nothing was saved.' });
    expect(h.ctxRef.current.paused).toBe(false);
    expect(lastCall()?.width.ideal).toBe(640);
  });
});

describe('useTakeRecorder: the screen lock', () => {
  it('a lock that arrives after its take was stopped is given back, also when the next take already runs', async () => {
    const late = { release: vi.fn(() => Promise.resolve()) };
    let give: (lock: unknown) => void = () => undefined;
    const request = vi.fn().mockImplementationOnce(() => new Promise((resolve) => { give = resolve; })).mockImplementation(() => Promise.resolve(rig.lock));
    Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request } });
    const h = setup();
    start(h);
    await advance(100);
    act(() => h.result.current.stop());
    await advance(20);
    start(h);
    await advance(20);
    expect(h.ctxRef.current.paused).toBe(true);
    await act(async () => { give(late); await Promise.resolve(); });
    expect(late.release).toHaveBeenCalledTimes(1);
    expect(rig.lock.release).not.toHaveBeenCalled();
  });
});
