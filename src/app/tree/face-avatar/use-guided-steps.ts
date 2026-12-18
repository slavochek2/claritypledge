/**
 * @file use-guided-steps.ts
 * @description Timed steps shared by the movement test and the personal range: a read phase, then a hold phase, for each
 * step. Records the raw scores of every reading through the loop's recorder and always lets the recorder go.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject } from 'react';
import type { LoopCtx } from './face-loop';
import type { Sample } from './movement-test';
import type { Quat } from './pose';

export interface GuidedStep { id: string; readMs: number; holdMs: number; ignoreMs: number }
export type GuidedPhase = 'read' | 'hold';
export type GuidedStatus = 'idle' | 'running' | 'done';

export interface GuidedView { status: GuidedStatus; index: number; phase: GuidedPhase; remainingMs: number }
const IDLE_VIEW: GuidedView = { status: 'idle', index: 0, phase: 'read', remainingMs: 0 };

const TICK_MS = 50;
/** Felt, because several movements take the eyes off the screen. Phones without it just stay silent. */
const BUZZ_START = 60;
const BUZZ_STOP = [60, 80, 60];
const buzz = (pattern: number | number[]) => { navigator.vibrate?.(pattern); };

interface Options<S extends GuidedStep> {
  steps: S[];
  ctxRef: MutableRefObject<LoopCtx>;
  /** Called when a step ran to its end (not when it was skipped). */
  onStepDone: (step: S, read: Sample[], hold: Sample[], index: number) => void;
  /** Called when a step's read phase begins, when its hold phase begins, and at 'end' of its hold. */
  onPhase?: (step: S, phase: GuidedPhase | 'end', index: number) => void;
  /** Every reading of a hold phase with the picture numbers and the head's turn, and ms since the hold began. */
  onHoldReading?: (step: S, scores: Sample, patches: number[] | null, turn: Quat | null, sinceHoldMs: number) => void;
}

export function useGuidedSteps<S extends GuidedStep>({ steps, ctxRef, onStepDone, onPhase, onHoldReading }: Options<S>) {
  const [view, setView] = useState<GuidedView>(IDLE_VIEW);
  const timer = useRef<number | null>(null);
  const run = useRef({ index: 0, phase: 'read' as GuidedPhase, phaseStart: 0, single: false });
  const read = useRef<Sample[]>([]);
  const hold = useRef<Sample[]>([]);
  const stepsRef = useRef(steps);
  const doneRef = useRef(onStepDone);
  const phaseRef = useRef(onPhase);
  const readingRef = useRef(onHoldReading);
  stepsRef.current = steps;
  doneRef.current = onStepDone;
  phaseRef.current = onPhase;
  readingRef.current = onHoldReading;

  const release = useCallback(() => {
    if (timer.current !== null) window.clearInterval(timer.current);
    timer.current = null;
    ctxRef.current.recorder = null;
  }, [ctxRef]);

  const finish = useCallback(() => {
    release();
    setView((v) => ({ ...v, status: 'done', remainingMs: 0 }));
  }, [release]);

  const recorder = useCallback((scores: Sample, patches?: number[] | null, turn?: Quat | null) => {
    const r = run.current;
    if (r.phase === 'read') { read.current.push(scores); return; }
    const step = stepsRef.current[r.index];
    if (!step) return;
    const since = Date.now() - r.phaseStart;
    readingRef.current?.(step, scores, patches ?? null, turn ?? null, since);
    if (since >= step.ignoreMs) hold.current.push(scores);
  }, []);

  const enterHold = useCallback((step: S, index: number, now: number) => {
    run.current = { ...run.current, phase: 'hold', phaseStart: now };
    buzz(BUZZ_START);
    phaseRef.current?.(step, 'hold', index);
    setView({ status: 'running', index, phase: 'hold', remainingMs: step.holdMs });
  }, []);

  const begin = useCallback((index: number, now: number) => {
    run.current = { ...run.current, index, phase: 'read', phaseStart: now };
    read.current = [];
    hold.current = [];
    const step = stepsRef.current[index];
    if (step) phaseRef.current?.(step, 'read', index);
    // Without a pause before it, a step starts at once: waiting for the next tick would flash "relax".
    if (step && step.readMs <= 0) { enterHold(step, index, now); return; }
    setView({ status: 'running', index, phase: 'read', remainingMs: step?.readMs ?? 0 });
  }, [enterHold]);

  const advance = useCallback((from: number, now: number) => {
    if (run.current.single || from + 1 >= stepsRef.current.length) { finish(); return; }
    begin(from + 1, now);
  }, [begin, finish]);

  const tick = useCallback(() => {
    const r = run.current;
    const step = stepsRef.current[r.index];
    if (!step) { finish(); return; }
    const now = Date.now();
    const elapsed = now - r.phaseStart;
    if (r.phase === 'read') {
      if (elapsed >= step.readMs) {
        enterHold(step, r.index, now);
      } else {
        setView({ status: 'running', index: r.index, phase: 'read', remainingMs: step.readMs - elapsed });
      }
      return;
    }
    if (elapsed >= step.holdMs) {
      buzz(BUZZ_STOP);
      phaseRef.current?.(step, 'end', r.index);
      doneRef.current(step, read.current, hold.current, r.index);
      advance(r.index, now);
    } else {
      setView({ status: 'running', index: r.index, phase: 'hold', remainingMs: step.holdMs - elapsed });
    }
  }, [advance, enterHold, finish]);

  const launch = useCallback((index: number, single: boolean) => {
    release();
    run.current = { index, phase: 'read', phaseStart: Date.now(), single };
    begin(index, Date.now());
    ctxRef.current.recorder = recorder;
    timer.current = window.setInterval(tick, TICK_MS);
  }, [release, begin, ctxRef, recorder, tick]);

  const start = useCallback(() => launch(0, false), [launch]);
  const redo = useCallback((index: number) => launch(index, true), [launch]);
  const skip = useCallback(() => advance(run.current.index, Date.now()), [advance]);
  const stop = useCallback(() => { release(); setView(IDLE_VIEW); }, [release]);

  // The camera stops with the page hidden (a locked phone), so the remaining steps would run with nothing to read.
  useEffect(() => {
    const onHidden = () => { if (document.hidden && timer.current !== null) stop(); };
    document.addEventListener('visibilitychange', onHidden);
    return () => { document.removeEventListener('visibilitychange', onHidden); release(); };
  }, [release, stop]);

  return { view, start, redo, skip, stop };
}
