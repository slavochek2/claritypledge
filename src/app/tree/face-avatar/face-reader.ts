/**
 * @file face-reader.ts
 * @description Loads MediaPipe Face Landmarker from a pinned CDN, owns the camera stream and runs the detect loop.
 * Everything stays on the device: camera frames are only passed to the in-browser model.
 */
import type { Blend } from './movements';
import { pointSignals, type FacePoint } from './point-signals';

// Written out in full: the supply-chain audit reads the version from this address.
const BASE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.4.0';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

interface Category { categoryName: string; score: number }
interface LandmarkerResult {
  faceBlendshapes?: { categories: Category[] }[];
  faceLandmarks?: FacePoint[][];
  facialTransformationMatrixes?: { data: number[] }[];
}
interface Landmarker {
  detectForVideo(video: HTMLVideoElement, timestampMs: number): LandmarkerResult;
  close(): void;
}
interface VisionModule {
  FilesetResolver: { forVisionTasks(basePath: string): Promise<unknown> };
  FaceLandmarker: { createFromOptions(fileset: unknown, options: Record<string, unknown>): Promise<Landmarker> };
}

export interface Detection {
  /** Movement scores by name plus the points signals under their prefixed names, or null when no face is in view. */
  blend: Blend | null;
  /** The face points, for the person's own preview only. Never part of what drives an avatar. */
  points: FacePoint[] | null;
  matrix: number[] | undefined;
  durationMs: number;
}

export class CameraError extends Error {
  constructor(public kind: 'denied' | 'none' | 'busy' | 'insecure', message: string) {
    super(message);
  }
}

/** Where the library reports its own usage every minute: system, counts and reading times, no pictures. It has no switch for it. */
const USAGE_LOG = 'https://odml.pa.googleapis.com/';
let refusing = false;

/** Nothing may leave the device, so that one address is refused. After a failed send the library stops reporting for good. */
export function refuseUsageLog(): void {
  if (refusing) return;
  refusing = true;
  const send = globalThis.fetch;
  globalThis.fetch = (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.startsWith(USAGE_LOG)) return Promise.reject(new TypeError('Not sent: nothing leaves the device.'));
    return send.call(globalThis, input, init);
  };
}

export async function loadLandmarker(): Promise<Landmarker> {
  refuseUsageLog();
  const vision = (await import(/* @vite-ignore */ `${BASE}/vision_bundle.mjs`)) as VisionModule;
  const fileset = await vision.FilesetResolver.forVisionTasks(`${BASE}/wasm`);
  const make = (delegate: 'GPU' | 'CPU') =>
    vision.FaceLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MODEL, delegate },
      runningMode: 'VIDEO',
      numFaces: 1,
      outputFaceBlendshapes: true,
      outputFacialTransformationMatrixes: true,
    });
  let gpu: Landmarker;
  try {
    gpu = await make('GPU');
  } catch {
    return make('CPU');
  }
  return withCpuFallback(gpu, () => make('CPU'));
}

/** GPU frames with a face that must fail with no good reading between them before the CPU reader takes over. */
export const GPU_FAILURES_BEFORE_CPU = 3;
/** How long the CPU reader may take to load before the switch counts as failed. */
export const CPU_SWITCH_LIMIT_MS = 30_000;

const asError = (e: unknown) => (e instanceof Error ? e : new Error(String(e)));

/**
 * Some phones' graphics (seen on a Galaxy S25) load the GPU reader fine but fail on every frame with a face in it.
 * After a few such failures with no good reading between them, this frees the GPU reader, builds the CPU reader and
 * uses it from then on; until it is ready, frames read as "no face". Frames with no face neither count nor clear the
 * count, because on those phones only frames with a face fail. Fails for real if the CPU reader fails or takes longer
 * than CPU_SWITCH_LIMIT_MS.
 */
export function withCpuFallback(gpu: Landmarker, makeCpu: () => Promise<Landmarker>): Landmarker {
  let cpu: Landmarker | null = null;
  let state: 'gpu' | 'switching' | 'cpu' | 'failed' = 'gpu';
  let closed = false;
  let failedInRow = 0;
  let cpuError: Error | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const safeClose = (l: Landmarker) => { try { l.close(); } catch { /* already gone */ } };
  const fail = (e: unknown) => {
    if (state !== 'switching') return;
    clearTimeout(timer);
    cpuError = asError(e);
    state = 'failed';
  };
  const startSwitch = () => {
    state = 'switching';
    safeClose(gpu); // never read again
    timer = setTimeout(() => fail(new Error('The CPU face reader did not load in time.')), CPU_SWITCH_LIMIT_MS);
    Promise.resolve().then(makeCpu).then(
      (made) => {
        if (closed || state !== 'switching') { safeClose(made); return; }
        clearTimeout(timer);
        cpu = made;
        state = 'cpu';
      },
      fail,
    );
  };
  return {
    detectForVideo(video, timestampMs) {
      if (closed) return {};
      if (state === 'failed') throw cpuError;
      if (state === 'switching') return {};
      if (state === 'cpu' && cpu) return cpu.detectForVideo(video, timestampMs);
      try {
        const r = gpu.detectForVideo(video, timestampMs);
        if (r.faceLandmarks?.length) failedInRow = 0;
        return r;
      } catch (err) {
        if (++failedInRow < GPU_FAILURES_BEFORE_CPU) throw err;
        startSwitch();
        return {};
      }
    },
    close() {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      if (state === 'gpu') safeClose(gpu);
      if (cpu) safeClose(cpu);
    },
  };
}

export async function openCamera(): Promise<MediaStream> {
  // Browsers expose no mediaDevices on an insecure page (plain http on a non-localhost address).
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new CameraError('insecure', 'The camera only works on a secure page.');
  }
  try {
    return await navigator.mediaDevices.getUserMedia({
      video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 30 } },
      audio: false,
    });
  } catch (err) {
    const e = err as { name?: unknown; message?: unknown } | null;
    const name = typeof e?.name === 'string' ? e.name : '';
    if (name === 'NotAllowedError' || name === 'SecurityError') throw new CameraError('denied', 'Camera access was blocked.');
    if (name === 'NotFoundError' || name === 'OverconstrainedError') throw new CameraError('none', 'No front camera found.');
    const detail = name ? `${name}: ${String(e?.message ?? '')}` : String(err);
    throw new CameraError('busy', detail);
  }
}

export function stopStream(stream: MediaStream | null): void {
  stream?.getTracks().forEach((t) => t.stop());
}

/** Run one detection on the (un-mirrored) video element. */
export function detect(landmarker: Landmarker, video: HTMLVideoElement): Detection {
  const t0 = performance.now();
  const r = landmarker.detectForVideo(video, t0);
  const cats = r.faceBlendshapes?.[0]?.categories;
  let blend: Blend | null = null;
  if (cats && cats.length) {
    blend = {};
    for (const c of cats) if (c.categoryName !== '_neutral') blend[c.categoryName] = c.score;
    Object.assign(blend, pointSignals(r.faceLandmarks?.[0], video.videoWidth, video.videoHeight, blend));
  }
  return { blend, points: r.faceLandmarks?.[0] ?? null, matrix: r.facialTransformationMatrixes?.[0]?.data, durationMs: performance.now() - t0 };
}

export type { Landmarker };
