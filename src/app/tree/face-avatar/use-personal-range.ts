/**
 * @file use-personal-range.ts
 * @description The six "show me your biggest" prompts. Each one updates only its own target movements in the profile.
 */
import { useCallback, useMemo, useState, type MutableRefObject } from 'react';
import type { LoopCtx } from './face-loop';
import { WORKS_LIFT, type Sample } from './movement-test';
import { pointName } from './movements';
import { learnBiggest, rangeTrust, type Profile } from './signal';
import { useGuidedSteps, type GuidedStep } from './use-guided-steps';

export interface RangePrompt { id: string; label: string; instruction: string; targets: string[] }

export const PERSONAL_PROMPTS: RangePrompt[] = [
  { id: 'squintL', label: 'Left eye squeezed', instruction: 'Squeeze your left eye as hard as you can', targets: ['eyeSquintLeft', 'cheekSquintLeft'] },
  { id: 'squintR', label: 'Right eye squeezed', instruction: 'Squeeze your right eye as hard as you can', targets: ['eyeSquintRight', 'cheekSquintRight'] },
  {
    id: 'browsUp', label: 'Brows up, mouth wide', instruction: 'Brows as high as they go, mouth wide open',
    targets: ['browInnerUp', 'browOuterUpLeft', 'browOuterUpRight', 'eyeWideLeft', 'eyeWideRight', 'jawOpen'],
  },
  {
    id: 'noseDown', label: 'Nose wrinkled, brows down', instruction: 'Wrinkle your nose and pull your brows down hard',
    targets: ['noseSneerLeft', 'noseSneerRight', 'browDownLeft', 'browDownRight', 'mouthUpperUpLeft', 'mouthUpperUpRight'],
  },
  {
    id: 'smile', label: 'Widest smile', instruction: 'Your widest smile',
    targets: ['mouthSmileLeft', 'mouthSmileRight', 'mouthDimpleLeft', 'mouthDimpleRight', 'mouthStretchLeft', 'mouthStretchRight'],
  },
  { id: 'pucker', label: 'Lips puckered', instruction: 'Pucker your lips hard', targets: ['mouthPucker', 'mouthFunnel'] },
];

const READ_MS = 1500;
const HOLD_MS = 2500;
const IGNORE_MS = 500;

type PromptStep = GuidedStep & { prompt: RangePrompt };

export interface RangeSummary { recorded: number; total: number; barelySeen: string[] }

/** How many prompts gave a range that stands clear of the noise, and which ones showed little or nothing. */
export function summarizeRange(profile: Profile, prompts: RangePrompt[] = PERSONAL_PROMPTS): RangeSummary {
  const peaks = prompts.map((p) => {
    const names = p.targets.flatMap((t) => [t, pointName(t)]).filter((n) => (profile.biggest[n] ?? 0) > 0 && rangeTrust(n, profile) >= 0.5);
    return { p, peak: Math.max(0, ...names.map((n) => profile.biggest[n] ?? 0)) };
  });
  return {
    recorded: peaks.filter((x) => x.peak > 0).length,
    total: prompts.length,
    barelySeen: peaks.filter((x) => x.peak < WORKS_LIFT).map((x) => x.p.label),
  };
}

export function usePersonalRange(ctxRef: MutableRefObject<LoopCtx>) {
  const [tick, setTick] = useState(0);
  const steps = useMemo<PromptStep[]>(
    () => PERSONAL_PROMPTS.map((prompt) => ({ id: prompt.id, prompt, readMs: READ_MS, holdMs: HOLD_MS, ignoreMs: IGNORE_MS })),
    [],
  );

  const onStepDone = useCallback((step: PromptStep, _read: Sample[], hold: Sample[]) => {
    const holds = hold.filter((s): s is NonNullable<Sample> => s !== null);
    ctxRef.current.profile = learnBiggest(ctxRef.current.profile, holds, step.prompt.targets);
    setTick((n) => n + 1);
  }, [ctxRef]);

  const guided = useGuidedSteps({ steps, ctxRef, onStepDone });

  const reset = () => { ctxRef.current.profile = { ...ctxRef.current.profile, biggest: {} }; setTick((n) => n + 1); };

  // Read on every render; `tick` re-renders after each change made through the ref.
  void tick;
  const summary = summarizeRange(ctxRef.current.profile);

  return { prompts: PERSONAL_PROMPTS, view: guided.view, summary, start: guided.start, stop: guided.stop, reset };
}
