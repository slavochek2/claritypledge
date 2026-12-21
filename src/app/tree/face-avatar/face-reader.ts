/**
 * @file face-reader.ts
 * @description Loads MediaPipe Face Landmarker from a pinned CDN, owns the camera stream and runs the detect loop.
 * Everything stays on the device: camera frames are only passed to the in-browser model.
 */
import type { Blend } from './movements';
import { pointSignals, type FacePoint } from './point-signals';

const VERSION = '1.4.0';
const BASE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${VERSION}`;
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

/** GPU frames that must fail in a row before the CPU reader takes over, so one odd frame keeps a working GPU reader. */
export const GPU_FAILURES_BEFORE_CPU = 3;
/** How long the CPU reader may take to load before the switch counts as failed. */
export const CPU_SWITCH_LIMIT_MS = 30_000;

/**
 * Some phones' graphics (seen on a Galaxy S25) load the GPU reader fine but fail on every frame with a face in it.
 * After a few failing frames in a row this builds the CPU reader and uses it from then on; until it is ready, frames
 * read as "no face". Fails for real only if the CPU reader also fails.
 */
export function withCpuFallback(gpu: Landmarker, makeCpu: () => Promise<Landmarker>): Landmarker {
  let current = gpu;
  let state: 'gpu' | 'switching' | 'cpu' | 'failed' = 'gpu';
  let closed = false;
  let failedInRow = 0;
  let cpuError: unknown = null;
  let switchStartMs = 0;
  const safeClose = (l: Landmarker) => { try { l.close(); } catch { /* already gone */ } };
  return {
    detectForVideo(video, timestampMs) {
      if (closed) return {};
      if (state === 'switching' && timestampMs - switchStartMs > CPU_SWITCH_LIMIT_MS) {
        cpuError = new Error('The CPU face reader did not load in time.');
        state = 'failed';
        safeClose(gpu);
      }
      if (state === 'failed') throw cpuError;
      if (state === 'switching') return {};
      try {
        const r = current.detectForVideo(video, timestampMs);
        failedInRow = 0;
        return r;
      } catch (err) {
        if (state !== 'gpu' || ++failedInRow < GPU_FAILURES_BEFORE_CPU) throw err;
        state = 'switching';
        switchStartMs = timestampMs;
        Promise.resolve().then(makeCpu).then(
          (cpu) => {
            if (closed || state !== 'switching') { safeClose(cpu); return; }
            safeClose(gpu);
            current = cpu;
            state = 'cpu';
          },
          (e: unknown) => { if (state === 'switching') { cpuError = e; state = 'failed'; safeClose(gpu); } },
        );
        return {};
      }
    },
    close() {
      if (closed) return;
      closed = true;
      if (state !== 'failed') safeClose(current); // a failed switch already closed the GPU reader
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
