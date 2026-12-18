/**
 * @file use-pull-faces.ts
 * @description The "Pull faces" setup: the resting face, then eight quick faces, one tip at a time. It can be stopped at
 * any point and keeps what the prompts that ran to their end taught. The learning itself is setup-learn.ts.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { newStranger } from './personal';
import { newQuietRest } from './quiet-rest';
import { NO_TURN } from './pose';
import { EMPTY_PROFILE } from './signal';
import { learnFromPrompts, type Held, type HeldByPrompt } from './setup-learn';
import { TAKES, type TakePrompt } from './takes/take-plan';
import type { FaceAvatarState } from './use-face-avatar';
import { useGuidedSteps } from './use-guided-steps';

/** `unseen`: no resting face was read, nothing changed. `stopped`: ended early, what ran to its end is kept. */
export type PullStatus = 'idle' | 'running' | 'done' | 'stopped' | 'unseen';

const PROMPTS: TakePrompt[] = TAKES.find((t) => t.id === 'pull-faces')?.prompts ?? [];

export function usePullFaces(fa: Pick<FaceAvatarState, 'ctxRef' | 'setupKept' | 'setSetupKept'>) {
  const { ctxRef, setupKept, setSetupKept } = fa;
  const [status, setStatus] = useState<PullStatus>('idle');
  const active = useRef(false);
  /** A complete or partial setup from before this run: only a run to the end may replace it. */
  const hadOne = useRef(false);
  const held = useRef<HeldByPrompt>({});
  const completed = useRef(new Set<string>());
  const previous = useRef<'idle' | 'running' | 'done'>('idle');

  /** Learn from the prompts that ran to their end and let the loop go. `quiet`: the panel is gone, nobody reads a status. */
  const finalize = useCallback((early: boolean, quiet = false) => {
    if (!active.current) return;
    active.current = false;
    const ctx = ctxRef.current;
    const kept: HeldByPrompt = {};
    for (const id of completed.current) kept[id] = held.current[id] ?? [];
    const learned = learnFromPrompts(PROMPTS, kept);
    if (learned && !(early && hadOne.current)) {
      ctx.profile = learned.profile;
      ctx.restTurn = learned.restTurn;
      ctx.personal = learned.personal ?? newStranger();
      ctx.headEffect = learned.headEffect;
      setSetupKept(true);
    }
    // The loop follows the resting face by itself once the setup lets go: it starts from nothing, not from what it held before.
    ctx.quietRest = newQuietRest();
    if (!quiet) setStatus(early && (learned || hadOne.current) ? 'stopped' : learned ? 'done' : 'unseen');
  }, [ctxRef, setSetupKept]);

  const guided = useGuidedSteps<TakePrompt>({
    steps: PROMPTS,
    ctxRef,
    onStepDone: (step) => { completed.current.add(step.id); },
    onPhase: (step, phase) => { if (phase === 'read') held.current[step.id] = []; },
    onHoldReading: (step, scores, patches, turn, sinceMs) => {
      if (scores) (held.current[step.id] ??= []).push({ ms: sinceMs, scores, patches, turn } satisfies Held);
    },
  });

  const start = useCallback(() => {
    held.current = {};
    completed.current = new Set();
    active.current = true;
    hadOne.current = setupKept;
    setStatus('running');
    guided.start();
  }, [guided, setupKept]);

  const stop = useCallback(() => {
    guided.stop();
    finalize(true);
  }, [guided, finalize]);

  const forget = useCallback(() => {
    const ctx = ctxRef.current;
    ctx.profile = EMPTY_PROFILE;
    ctx.restTurn = NO_TURN;
    ctx.personal = newStranger();
    ctx.headEffect = null;
    ctx.quietRest = newQuietRest();
    setSetupKept(false);
    setStatus('idle');
  }, [ctxRef, setSetupKept]);

  // Ran to the end: learn. Ended by itself before that (a hidden page): keep what ran to its end.
  const guidedStatus = guided.view.status;
  useEffect(() => {
    const was = previous.current;
    previous.current = guidedStatus;
    if (guidedStatus === 'done') finalize(false);
    else if (guidedStatus === 'idle' && was === 'running') finalize(true);
  }, [guidedStatus, finalize]);

  // The camera or the page went away while it ran: the panel is gone, keep what there is.
  useEffect(() => () => { finalize(true, true); }, [finalize]);

  return useMemo(() => ({ prompts: PROMPTS, view: guided.view, status, start, stop, forget }), [guided.view, status, start, stop, forget]);
}
