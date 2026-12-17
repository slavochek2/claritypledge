/**
 * @file use-face-avatar.ts
 * @description Camera, face reader and animation loop state for the face-avatar prototype page.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { NEUTRAL, type AmplifyLevel } from './expression';
import { createExpressionStore } from './expression-store';
import { CameraError, loadLandmarker, openCamera, stopStream } from './face-reader';
import { advanceFrame, computeStats, createCtx, detectIfDue, type Stats } from './face-loop';
import { useCalibration } from './use-calibration';

export type Phase = 'idle' | 'loading' | 'running' | 'error';
export type ErrorKind = 'denied' | 'none' | 'busy' | 'library';
export interface FaceError { kind: ErrorKind; detail: string }

const STATS_EVERY_MS = 250;

/** Anything that is not a camera problem is the reader (library, model or detection) failing. */
function describeError(err: unknown): FaceError {
  return { kind: err instanceof CameraError ? err.kind : 'library', detail: err instanceof Error ? err.message : String(err) };
}

export function useFaceAvatar() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const ctxRef = useRef(createCtx());
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef(0);
  const wantedRef = useRef(false);
  const openingRef = useRef(false);
  const startingRef = useRef(false);
  const [store] = useState(() => createExpressionStore(NEUTRAL));
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<FaceError>({ kind: 'library', detail: '' });
  const [amplify, setAmplify] = useState<AmplifyLevel>('off');
  const [light, setLight] = useState(false);
  const [noFace, setNoFace] = useState(false);
  const [stats, setStats] = useState<Stats>({ readings: 0, frames: 0, ms: 0, slow: false });
  const calibration = useCalibration(ctxRef);

  const fail = useCallback((err: unknown) => {
    wantedRef.current = false;
    setError(describeError(err));
    setPhase('error');
  }, []);

  const stopLoop = useCallback(() => { cancelAnimationFrame(rafRef.current); rafRef.current = 0; }, []);
  const stopCamera = useCallback(() => {
    stopLoop();
    stopStream(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  }, [stopLoop]);

  const startLoop = useCallback(() => {
    stopLoop();
    const ctx = ctxRef.current;
    ctx.failedFrames = 0;
    ctx.lastVideoTime = -1;
    let prev = performance.now();
    let lastStats = 0;
    const tick = () => {
      const now = performance.now();
      const failure = detectIfDue(ctx, videoRef.current, now);
      if (failure) {
        stopCamera();
        // A reader that failed 30 frames in a row is not reused: "Try again" loads a fresh one.
        ctx.landmarker?.close();
        ctx.landmarker = null;
        fail(failure.error);
        return;
      }
      advanceFrame(ctx, now - prev, now);
      prev = now;
      store.set(ctx.current);
      if (now - lastStats > STATS_EVERY_MS) {
        lastStats = now;
        const s = computeStats(ctx, now);
        setStats(s.stats);
        setNoFace(s.noFace);
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [stopLoop, stopCamera, fail, store]);

  /** Open the camera once: a call while one is opening, or while a stream is already held, does nothing. */
  const openAndRun = useCallback(async () => {
    if (openingRef.current || streamRef.current) return;
    openingRef.current = true;
    try {
      const stream = await openCamera();
      if (!wantedRef.current || document.hidden || streamRef.current) { stopStream(stream); return; }
      streamRef.current = stream;
      const video = videoRef.current;
      if (video) {
        video.srcObject = stream;
        await video.play().catch(() => undefined);
      }
      startLoop();
    } finally {
      openingRef.current = false;
    }
  }, [startLoop]);

  const start = useCallback(async () => {
    if (startingRef.current) return;
    startingRef.current = true;
    wantedRef.current = true;
    setPhase('loading');
    setNoFace(false);
    try {
      if (!ctxRef.current.landmarker) {
        const reader = await loadLandmarker();
        // The page was left while the model downloaded: do not keep (or leak) the new reader.
        if (!wantedRef.current) { reader.close(); return; }
        ctxRef.current.landmarker = reader;
      }
      await openAndRun();
      if (wantedRef.current) setPhase('running');
    } catch (err) {
      stopCamera();
      fail(err);
    } finally {
      startingRef.current = false;
    }
  }, [openAndRun, stopCamera, fail]);

  const { clear: clearCalibrationTimers } = calibration;
  useEffect(() => {
    const ctx = ctxRef.current; // created once and never replaced, so the cleanup sees the same object
    const onVisibility = () => {
      if (document.hidden) { stopCamera(); return; }
      if (wantedRef.current && ctx.landmarker && !streamRef.current) openAndRun().catch(fail);
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      wantedRef.current = false;
      clearCalibrationTimers();
      stopCamera();
      ctx.landmarker?.close();
      ctx.landmarker = null;
    };
  }, [openAndRun, stopCamera, fail, clearCalibrationTimers]);

  const setAmplifyLevel = (a: AmplifyLevel) => { ctxRef.current.amplify = a; setAmplify(a); };
  const setLightMode = (v: boolean) => { ctxRef.current.light = v; setLight(v); };

  return { videoRef, store, phase, error, stats, noFace, amplify, light, calibration, start, setAmplifyLevel, setLightMode };
}

export type FaceAvatarState = ReturnType<typeof useFaceAvatar>;
