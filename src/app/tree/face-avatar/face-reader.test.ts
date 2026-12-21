import { afterEach, describe, expect, it, vi } from 'vitest';
import { CameraError, detect, openCamera, refuseUsageLog, withCpuFallback, type Landmarker } from './face-reader';

const fakeLandmarker = (result: unknown): Landmarker => ({ detectForVideo: () => result, close: () => undefined }) as unknown as Landmarker;
const video = (width: number, height: number) => ({ videoWidth: width, videoHeight: height }) as unknown as HTMLVideoElement;
const MATRIX = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

describe('detect', () => {
  it('returns the scores by name without the neutral entry', () => {
    const d = detect(fakeLandmarker({
      faceBlendshapes: [{ categories: [{ categoryName: '_neutral', score: 0.9 }, { categoryName: 'jawOpen', score: 0.4 }] }],
      facialTransformationMatrixes: [{ data: MATRIX }],
    }), video(640, 480));
    expect(d.blend?.jawOpen).toBe(0.4);
    expect(d.blend && '_neutral' in d.blend).toBe(false);
    expect(d.matrix).toEqual(MATRIX);
  });

  it('no face gives a null blend and no points', () => {
    const d = detect(fakeLandmarker({ faceBlendshapes: [], faceLandmarks: [] }), video(640, 480));
    expect(d.blend).toBeNull();
    expect(d.points).toBeNull();
  });

  it('adds the six points signals under their prefix when 478 points come back', () => {
    const points = Array.from({ length: 478 }, (_, i) => ({ x: 0.3 + (i % 7) * 0.05, y: 0.3 + (i % 5) * 0.05, z: 0 }));
    const d = detect(fakeLandmarker({
      faceBlendshapes: [{ categories: [{ categoryName: 'jawOpen', score: 0.1 }] }],
      faceLandmarks: [points],
    }), video(640, 480));
    const names = Object.keys(d.blend ?? {}).filter((n) => n.startsWith('pt:')).sort();
    expect(names).toEqual(['pt:cheekSquintLeft', 'pt:cheekSquintRight', 'pt:eyeSquintLeft', 'pt:eyeSquintRight', 'pt:noseSneerLeft', 'pt:noseSneerRight']);
    expect(d.points).toBe(points);
  });

  it('scores only, with no points signals, when no points come back', () => {
    const d = detect(fakeLandmarker({ faceBlendshapes: [{ categories: [{ categoryName: 'jawOpen', score: 0.1 }] }] }), video(640, 480));
    expect(Object.keys(d.blend ?? {})).toEqual(['jawOpen']);
  });
});

function stubGetUserMedia(errName: string) {
  const getUserMedia = vi.fn().mockRejectedValue(new DOMException('boom', errName));
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
}

/** The CameraError openCamera rejects with; the test fails if openCamera resolves. */
async function rejectionFor(errName: string): Promise<CameraError> {
  stubGetUserMedia(errName);
  const err = await openCamera().then(
    () => { throw new Error('openCamera resolved but should have rejected'); },
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(CameraError);
  return err as CameraError;
}

describe('openCamera error mapping', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each([
    ['NotAllowedError', 'denied'],
    ['SecurityError', 'denied'],
    ['NotFoundError', 'none'],
    ['OverconstrainedError', 'none'],
    ['NotReadableError', 'busy'],
    ['AbortError', 'busy'],
  ])('%s maps to %s', async (name, kind) => {
    expect((await rejectionFor(name)).kind).toBe(kind);
  });

  it('a page without mediaDevices is insecure', async () => {
    vi.stubGlobal('navigator', {});
    const err = await openCamera().then(
      () => { throw new Error('openCamera resolved but should have rejected'); },
      (e: unknown) => e,
    );
    expect(err).toBeInstanceOf(CameraError);
    expect((err as CameraError).kind).toBe('insecure');
  });

  it('busy keeps the error name and message for display', async () => {
    const err = await rejectionFor('NotReadableError');
    expect(err.message).toContain('NotReadableError');
    expect(err.message).toContain('boom');
  });
});

describe('refuseUsageLog', () => {
  it('refuses the library\'s report to Google however it is asked for, and lets everything else through once', async () => {
    const before = globalThis.fetch;
    const real = vi.fn((_input: RequestInfo | URL, _init?: RequestInit) => Promise.resolve(new Response('ok')));
    globalThis.fetch = real;
    try {
      refuseUsageLog();
      refuseUsageLog();
      const log = 'https://odml.pa.googleapis.com/v1/log';
      await expect(fetch(log, { method: 'POST', body: 'x' })).rejects.toThrow('Not sent');
      await expect(fetch(new URL(log))).rejects.toThrow('Not sent');
      await expect(fetch(new Request(log))).rejects.toThrow('Not sent');
      expect(real).not.toHaveBeenCalled();
      const init = { method: 'POST' };
      await fetch('https://storage.googleapis.com/model.task', init);
      await fetch('/rest/v1/points');
      expect(real.mock.calls).toEqual([['https://storage.googleapis.com/model.task', init], ['/rest/v1/points', undefined]]);
    } finally { globalThis.fetch = before; }
  });
});

describe('withCpuFallback', () => {
  const video = {} as HTMLVideoElement;
  const broken = () => ({ detectForVideo: vi.fn(() => { throw new Error('Design matrix norm is too small!'); }), close: vi.fn() });
  const working = () => ({ detectForVideo: vi.fn(() => ({ faceLandmarks: [[{ x: 1, y: 2, z: 3 }]] })), close: vi.fn() });

  it('switches to the CPU reader when the GPU reader fails on a frame', async () => {
    const gpu = broken();
    const cpu = working();
    const reader = withCpuFallback(gpu, () => Promise.resolve(cpu));
    expect(reader.detectForVideo(video, 1)).toEqual({});
    expect(reader.detectForVideo(video, 2)).toEqual({}); // still switching
    await Promise.resolve();
    expect(gpu.close).toHaveBeenCalled();
    expect(reader.detectForVideo(video, 3).faceLandmarks).toHaveLength(1);
    reader.close();
    expect(cpu.close).toHaveBeenCalled();
  });

  it('passes a GPU reader that works straight through and never builds a CPU one', () => {
    const makeCpu = vi.fn();
    const reader = withCpuFallback(working(), makeCpu);
    expect(reader.detectForVideo(video, 1).faceLandmarks).toHaveLength(1);
    expect(makeCpu).not.toHaveBeenCalled();
  });

  it('reports the failure when the CPU reader cannot be built either', async () => {
    const reader = withCpuFallback(broken(), () => Promise.reject(new Error('no')));
    reader.detectForVideo(video, 1);
    await Promise.resolve(); await Promise.resolve();
    expect(() => reader.detectForVideo(video, 2)).toThrow('Design matrix');
  });

  it('closes a CPU reader that arrives after the page closed the reader', async () => {
    const cpu = working();
    const reader = withCpuFallback(broken(), () => Promise.resolve(cpu));
    reader.detectForVideo(video, 1);
    reader.close();
    await Promise.resolve();
    expect(cpu.close).toHaveBeenCalled();
  });
});
