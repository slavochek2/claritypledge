/**
 * @file use-movement-test.ts
 * @description The guided movement test: runs MOVEMENT_ROWS through the timed steps, classifies each row and keeps
 * the results in memory only. A finished row also teaches the personal range, when the resting face is calibrated.
 */
import { useCallback, useMemo, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { LoopCtx } from './face-loop';
import {
  HOLD_IGNORE_MS, HOLD_MS, MOVEMENT_ROWS, REST_MS, classifyMovement, type MovementRowDef, type RowResult, type Sample,
} from './movement-test';
import { learnBiggest } from './signal';
import { useGuidedSteps, type GuidedStep } from './use-guided-steps';

export type Results = Record<string, RowResult>;
/** Owned by the page, so a camera failure or Close does not lose a finished test before it is copied. */
export type ResultsState = [Results, Dispatch<SetStateAction<Results>>];

type RowStep = GuidedStep & { row: MovementRowDef };

export function useMovementTest(ctxRef: MutableRefObject<LoopCtx>, hasBaseline: boolean, [results, setResults]: ResultsState) {
  const steps = useMemo<RowStep[]>(
    () => MOVEMENT_ROWS.map((row) => ({ id: row.id, row, readMs: REST_MS, holdMs: HOLD_MS, ignoreMs: HOLD_IGNORE_MS })),
    [],
  );

  const onStepDone = useCallback((step: RowStep, rest: Sample[], hold: Sample[]) => {
    const result = classifyMovement(step.row, rest, hold);
    setResults((prev) => ({ ...prev, [step.id]: result }));
    if (hasBaseline && (result.verdict === 'works' || result.verdict === 'weak')) {
      const holds = hold.filter((s): s is NonNullable<Sample> => s !== null);
      // An ordinary movement in the test must not shrink a range that was recorded as the biggest.
      ctxRef.current.profile = learnBiggest(ctxRef.current.profile, holds, step.row.targets, true);
    }
  }, [ctxRef, hasBaseline, setResults]);

  const guided = useGuidedSteps({ steps, ctxRef, onStepDone });

  const start = () => { setResults({}); guided.start(); };

  const skip = () => {
    const row = MOVEMENT_ROWS[guided.view.index];
    if (row) setResults((prev) => ({ ...prev, [row.id]: { verdict: 'try again', score: null, points: null, skipped: true } }));
    guided.skip();
  };

  return { rows: MOVEMENT_ROWS, results, view: guided.view, start, redo: guided.redo, skip, stop: guided.stop };
}
