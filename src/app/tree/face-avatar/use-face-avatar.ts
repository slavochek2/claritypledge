/**
 * @file use-face-avatar.ts
 * @description Camera, face reader and page state for the face-avatar prototype page.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { NEUTRAL_FRAME } from './expression';
import { createStore } from './expression-store';
import type { AmplifyLevel } from './signal';
import { CameraError, loadLandmarker, openCamera, stopStream } from './face-reader';
import { createCtx, type Stats } from './face-loop';
import { EMPTY_STATS, useFaceLoop } from './use-face-loop';
import { useCalibration } from './use-calibration';
import { patchNumbers } from './patches';
import { createPictureGrabber, type PictureGrabber } from './picture-grabber';

export type Phase = 'idle' | 'loading' | 'running' | 'error';
export type ErrorKind = 'denied' | 'none' | 'busy' | 'insecure' | 'library';
export interface FaceError { kind: ErrorKind; detail: string }

/** Anything that is not a camera problem is the reader (library, model or detection) failing. */
function describeError(err: unknown): FaceError {
  return { kind: err instanceof CameraError ? err.kind : 'library', detail: err instanceof Error ? err.message : String(err) };
}

export function useFaceAvatar() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const ctxRef = useRef(createCtx());
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef(0);
  const rateStopRef = useRef<(() => void) | null>(null);
  const grabberRef = useRef<PictureGrabber | null>(null);
  const wantedRef = useRef(false);
  const openingRef = useRef(false);
  const startingRef = useRef(false);
  const [store] = useState(() => createStore(NEUTRAL_FRAME));
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<FaceError>({ kind: 'library', detail: '' });
  const [amplify, setAmplify] = useState<AmplifyLevel>('off');
  const [light, setLight] = useState(false);
  const [noFace, setNoFace] = useState(false);
  const [stats, setStats] = useState<Stats>(EMPTY_STATS);
  const baseCalibration = useCalibration(ctxRef);
  const { cancelAndClearStatus, clear: clearCalibrationTimers } = baseCalibration;
  /** Nothing else sets a resting-face baseline any more: a finished setup counts as one. */
  const [setupKept, setSetupKept] = useState(false);
  const calibration = { ...baseCalibration, hasBaseline: baseCalibration.hasBaseline || setupKept };

  const fail = useCallback((err: unknown) => {
    wantedRef.current = false;
    cancelAndClearStatus();
    setError(describeError(err));
    setPhase('error');
  }, [cancelAndClearStatus]);

  const stopCamera = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    rafRef.current = 0;
    rateStopRef.current?.();
    rateStopRef.current = null;
    stopStream(streamRef.current);
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    grabberRef.current?.close();
    grabberRef.current = null;
    ctxRef.current.readPatches = null;
  }, []);

  /** One picture grabber while the camera runs. Reading the picture shows what the face reader misses (the tongue, and what a setup taught). */
  const openGrabber = useCallback(() => {
    grabberRef.current?.close();
    const grabber = createPictureGrabber();
    grabberRef.current = grabber;
    const ctx = ctxRef.current;
    ctx.readPatches = (video, points) => {
      const picture = grabber.grab(video, points);
      return picture && patchNumbers(picture, points);
    };
  }, []);

  const onFatal = useCallback((err: unknown) => {
    stopCamera();
    // A reader that failed 30 frames in a row is not reused: "Try again" loads a fresh one.
    ctxRef.current.landmarker?.close();
    ctxRef.current.landmarker = null;
    fail(err);
  }, [stopCamera, fail]);

  const startLoop = useFaceLoop({ ctxRef, videoRef, rafRef, rateStopRef, store, onFatal, setStats, setNoFace });

  /** Attach the stream to the video and start the loop, unless the page moved on while play() was pending. */
  const attach = useCallback(async (stream: MediaStream): Promise<boolean> => {
    const video = videoRef.current;
    let playError: unknown = null;
    if (video) {
      video.srcObject = stream;
      await video.play().catch((err: unknown) => { playError = err; });
    }
    if (streamRef.current !== stream) { stopStream(stream); return false; }
    if (!wantedRef.current || document.hidden) { stopCamera(); return false; }
    // A play() refused while the page is visible leaves a paused video and a frozen avatar: show the error instead.
    if (playError) {
      stopCamera();
      const why = playError instanceof Error ? `${playError.name}: ${playError.message}` : String(playError);
      throw new CameraError('busy', `The camera picture did not start. ${why}`);
    }
    openGrabber();
    startLoop();
    return true;
  }, [startLoop, stopCamera, openGrabber]);

  /** The camera was taken away (another app, unplugged) while we hold it: say so instead of freezing the avatar. */
  const watchForEnd = useCallback((stream: MediaStream) => {
    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      if (streamRef.current !== stream || !wantedRef.current || document.hidden) return;
      stopCamera();
      fail(new CameraError('busy', 'The camera stopped. Another app may have taken it.'));
    });
  }, [stopCamera, fail]);

  /** One try at opening the camera. A call while one is opening does nothing; a held stream counts as open. */
  const attemptOpen = useCallback(async (): Promise<boolean> => {
    if (streamRef.current) return true;
    if (openingRef.current) return false;
    openingRef.current = true;
    try {
      const stream = await openCamera();
      if (!wantedRef.current || document.hidden || streamRef.current) { stopStream(stream); return false; }
      streamRef.current = stream;
      watchForEnd(stream);
      return await attach(stream);
    } finally {
      openingRef.current = false;
    }
  }, [attach, watchForEnd]);

  /** Open the camera; if that bailed while the page is still wanted and visible with no stream, try once more. */
  const openAndRun = useCallback(async (): Promise<boolean> => {
    if (await attemptOpen()) return true;
    const again = wantedRef.current && !document.hidden && ctxRef.current.landmarker && !streamRef.current && !openingRef.current;
    return again ? attemptOpen() : false;
  }, [attemptOpen]);

  const start = useCallback(async () => {
    if (startingRef.current) return;
    startingRef.current = true;
    wantedRef.current = true;
    setPhase('loading');
    try {
      if (!ctxRef.current.landmarker) {
        const reader = await loadLandmarker();
        // The page was left while the model downloaded: do not keep (or leak) the new reader.
        if (!wantedRef.current) { reader.close(); return; }
        ctxRef.current.landmarker = reader;
      }
      // Hidden now: the visibility handler opens the camera when the page comes back.
      const opened = document.hidden ? false : await openAndRun();
      if (!wantedRef.current) return;
      if (opened || document.hidden || streamRef.current) setPhase('running');
      else fail(new CameraError('busy', 'The camera did not start.'));
    } catch (err) {
      stopCamera();
      fail(err);
    } finally {
      startingRef.current = false;
    }
  }, [openAndRun, stopCamera, fail]);

  const stop = useCallback(() => {
    wantedRef.current = false;
    cancelAndClearStatus();
    stopCamera();
    setNoFace(false);
    setPhase('idle');
  }, [cancelAndClearStatus, stopCamera]);

  /** Reopen after the page comes back; a bail with nothing held and the page still wanted is an error, as in start(). */
  const reopen = useCallback(async () => {
    const opened = await openAndRun();
    // An open still in flight owns the outcome, so only a bail with nothing opening counts.
    if (!opened && wantedRef.current && !document.hidden && !streamRef.current && !openingRef.current) {
      fail(new CameraError('busy', 'The camera did not start.'));
    }
  }, [openAndRun, fail]);

  useEffect(() => {
    const ctx = ctxRef.current; // created once and never replaced, so the cleanup sees the same object
    const onVisibility = () => {
      if (document.hidden) { cancelAndClearStatus(); stopCamera(); setNoFace(false); setStats(EMPTY_STATS); return; }
      if (wantedRef.current && ctx.landmarker && !streamRef.current) reopen().catch(fail);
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
  }, [reopen, stopCamera, fail, cancelAndClearStatus, clearCalibrationTimers]);

  const setAmplifyLevel = (a: AmplifyLevel) => { ctxRef.current.amplify = a; setAmplify(a); };
  const setLightMode = (v: boolean) => { ctxRef.current.light = v; setLight(v); };

  return { videoRef, ctxRef, store, phase, error, stats, noFace, amplify, light, calibration, setupKept, setSetupKept, start, stop, setAmplifyLevel, setLightMode };
}

export type FaceAvatarState = ReturnType<typeof useFaceAvatar>;
