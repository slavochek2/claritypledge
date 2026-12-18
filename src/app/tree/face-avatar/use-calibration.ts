/**
 * @file use-calibration.ts
 * @description Resting-face calibration: a 3-2-1 countdown, then 2.5 s of samples that give every movement
 * its resting value and resting noise, and the head its resting turn.
 */
import { useCallback, useRef, useState, type MutableRefObject } from 'react';
import type { Calib, LoopCtx } from './face-loop';
import { NO_TURN, meanQuat } from './pose';
import { EMPTY_PROFILE, measureRest } from './signal';

const COLLECT_MS = 2500;
/** A resting face from fewer frames than this is not a baseline worth trusting. */
export const MIN_CALIBRATION_SAMPLES = 5;

export function useCalibration(ctxRef: MutableRefObject<LoopCtx>) {
  const timers = useRef<number[]>([]);
  const baselineRef = useRef(false);
  const [calib, setCalibState] = useState<Calib>('none');
  const [count, setCount] = useState(3);
  const [hasBaseline, setHasBaseline] = useState(false);

  const setMode = useCallback((c: Calib) => { ctxRef.current.calibMode = c; setCalibState(c); }, [ctxRef]);
  const clear = useCallback(() => { timers.current.forEach((t) => window.clearTimeout(t)); timers.current = []; }, []);
  const later = (fn: () => void, ms: number) => { timers.current.push(window.setTimeout(fn, ms)); };

  const finish = () => {
    const ctx = ctxRef.current;
    if (ctx.samples.length < MIN_CALIBRATION_SAMPLES) { setMode('failed'); return; }
    // A new resting face makes the recorded biggest movements meaningless: they were measured from the old one.
    ctx.profile = { ...measureRest(ctx.samples), biggest: {} };
    ctx.restTurn = meanQuat(ctx.turnSamples);
    baselineRef.current = true;
    setHasBaseline(true);
    setMode('done');
  };

  const start = () => {
    clear();
    setMode('count');
    setCount(3);
    later(() => setCount(2), 1000);
    later(() => setCount(1), 2000);
    later(() => { ctxRef.current.samples = []; ctxRef.current.turnSamples = []; setMode('collecting'); }, 3000);
    later(finish, 3000 + COLLECT_MS);
  };

  const reset = () => {
    clear();
    ctxRef.current.profile = EMPTY_PROFILE;
    ctxRef.current.restTurn = NO_TURN;
    baselineRef.current = false;
    setHasBaseline(false);
    setMode('none');
  };

  /** Abandon a running calibration (page hidden, camera off): back to where it was, no failure text. */
  const cancel = useCallback(() => {
    const mode = ctxRef.current.calibMode;
    if (mode !== 'count' && mode !== 'collecting') return;
    clear();
    setMode(baselineRef.current ? 'done' : 'none');
  }, [ctxRef, clear, setMode]);

  /** Camera turned off: also drop a 'failed' status, so the next session starts with a clean line. */
  const cancelAndClearStatus = useCallback(() => {
    cancel();
    if (ctxRef.current.calibMode === 'failed') setMode(baselineRef.current ? 'done' : 'none');
  }, [ctxRef, cancel, setMode]);

  return { calib, count, hasBaseline, start, reset, clear, cancel, cancelAndClearStatus };
}
