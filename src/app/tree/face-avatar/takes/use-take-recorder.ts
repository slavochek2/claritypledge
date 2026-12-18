/**
 * @file use-take-recorder.ts
 * @description Runs one test take: pauses the face reader, asks the camera for a larger picture, records it without
 * sound while the prompts run, and saves one `.facetake` file on this device. Nothing is sent anywhere (D8).
 * However a take ends, the screen lock, the camera size, the reader and the beeps go back to normal.
 */
import { useCallback, useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { LoopCtx } from '../face-loop';
import { useGuidedSteps, type GuidedView } from '../use-guided-steps';
import { runTake, type MarkStep } from './run-take';
import { download, openBeeps } from './take-browser';
import { planOf, type TakeId, type TakePrompt } from './take-plan';
import { createSession, Cut } from './take-session';

export type TakeStatus = 'idle' | 'preparing' | 'recording' | 'saved' | 'cut' | 'failed';
export interface TakeState { status: TakeStatus; takeId: TakeId | null; reason: string; fileName: string }
const IDLE: TakeState = { status: 'idle', takeId: null, reason: '', fileName: '' };
const NO_PROMPTS: TakePrompt[] = [];

interface Deps { ctxRef: MutableRefObject<LoopCtx>; videoRef: RefObject<HTMLVideoElement | null> }
interface Active { abort: (reason: string) => void; mark: MarkStep }

export function useTakeRecorder({ ctxRef, videoRef }: Deps) {
  const [state, setState] = useState<TakeState>(IDLE);
  const [saved, setSaved] = useState<TakeId[]>([]);
  const busy = useRef(false);
  const active = useRef<Active | null>(null);
  const kept = useRef<{ blob: Blob; name: string } | null>(null);
  const finished = useRef<(() => void) | null>(null);
  const prompts = (state.takeId ? planOf(state.takeId)?.prompts : undefined) ?? NO_PROMPTS;

  const guided = useGuidedSteps<TakePrompt>({
    steps: prompts,
    ctxRef,
    onStepDone: (_step, _read, _hold, index) => { if (index === prompts.length - 1) finished.current?.(); },
    onPhase: (step, phase) => active.current?.mark(step.id, phase),
  });
  const guidedRef = useRef(guided);
  guidedRef.current = guided;

  const record = useCallback(async (id: TakeId): Promise<void> => {
    const plan = planOf(id);
    if (!plan || busy.current) return;
    busy.current = true;
    kept.current = null;
    const beeps = openBeeps();
    // The steps of this take must be rendered before the prompts start.
    flushSync(() => setState({ status: 'preparing', takeId: id, reason: '', fileName: '' }));

    const session = createSession((reason) => setState({ status: 'cut', takeId: id, reason, fileName: '' }));
    // Set at once: a take that is still preparing can be cut by the page closing.
    const me: Active = { abort: session.abort, mark: () => undefined };
    active.current = me;
    try {
      const { blob, name } = await runTake({
        id, ctx: ctxRef.current, video: videoRef.current, session, beeps,
        onRunning: (mark) => { me.mark = mark; },
        showPrompts: () => {
          const done = new Promise<void>((resolve) => { finished.current = resolve; });
          setState({ status: 'recording', takeId: id, reason: '', fileName: '' });
          guidedRef.current.start();
          return done;
        },
      });
      kept.current = { blob, name };
      download(blob, name);
      setSaved((s) => (s.includes(id) ? s : [...s, id]));
      setState({ status: 'saved', takeId: id, reason: '', fileName: name });
    } catch (e) {
      if (!(e instanceof Cut)) {
        session.teardown();
        setState({ status: 'failed', takeId: id, reason: `${e instanceof Error ? e.message : 'The take failed.'} Nothing was saved.`, fileName: '' });
      }
    } finally {
      session.teardown();
      guidedRef.current.stop();
      if (active.current === me) active.current = null;
      finished.current = null;
      busy.current = false;
    }
  }, [ctxRef, videoRef]);

  const stop = useCallback((reason = 'You stopped the take. Nothing was saved.') => { active.current?.abort(reason); }, []);

  const saveAgain = useCallback(() => {
    if (kept.current) download(kept.current.blob, kept.current.name);
  }, []);

  useEffect(() => () => {
    active.current?.abort('The page was closed.');
    kept.current = null;
  }, []);

  const view: GuidedView = guided.view;
  return { state, view, prompts, saved, record, stop, saveAgain };
}

export type TakeRecorder = ReturnType<typeof useTakeRecorder>;
