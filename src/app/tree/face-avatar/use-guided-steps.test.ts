import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCtx } from './face-loop';
import { useGuidedSteps, type GuidedStep } from './use-guided-steps';

const steps: GuidedStep[] = [
  { id: 'a', readMs: 1000, holdMs: 2000, ignoreMs: 400 },
  { id: 'b', readMs: 1000, holdMs: 2000, ignoreMs: 400 },
];

function setup() {
  const ctxRef = { current: createCtx() };
  const done = vi.fn();
  const hook = renderHook(() => useGuidedSteps({ steps, ctxRef, onStepDone: done }));
  return { ctxRef, done, hook };
}
const feed = (ctxRef: { current: ReturnType<typeof createCtx> }, v: number | null) => ctxRef.current.recorder?.(v === null ? null : { x: v });
const run = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('useGuidedSteps', () => {
  it('reads for 1 s, holds for 2 s, then moves to the next step', () => {
    const { hook, done } = setup();
    act(() => hook.result.current.start());
    expect(hook.result.current.view).toMatchObject({ status: 'running', index: 0, phase: 'read' });
    run(1000);
    expect(hook.result.current.view).toMatchObject({ index: 0, phase: 'hold' });
    run(1950);
    expect(done).not.toHaveBeenCalled();
    run(100);
    expect(done).toHaveBeenCalledTimes(1);
    expect(hook.result.current.view).toMatchObject({ index: 1, phase: 'read' });
  });

  it('counts down the time left in the phase', () => {
    const { hook } = setup();
    act(() => hook.result.current.start());
    run(500);
    expect(hook.result.current.view.remainingMs).toBe(500);
  });

  it('keeps read readings apart from hold readings and drops the first 0.4 s of the hold', () => {
    const { hook, done, ctxRef } = setup();
    act(() => hook.result.current.start());
    feed(ctxRef, 1);
    run(1000);
    feed(ctxRef, 2); // inside the ignored window
    run(400);
    feed(ctxRef, 3);
    feed(ctxRef, null);
    run(1600);
    expect(done).toHaveBeenCalledTimes(1);
    const [, read, hold] = done.mock.calls[0] ?? [];
    expect(read).toEqual([{ x: 1 }]);
    expect(hold).toEqual([{ x: 3 }, null]);
  });

  it('finishes after the last step and releases the recorder', () => {
    const { hook, done, ctxRef } = setup();
    act(() => hook.result.current.start());
    expect(ctxRef.current.recorder).not.toBeNull();
    run(6000);
    expect(done).toHaveBeenCalledTimes(2);
    expect(hook.result.current.view.status).toBe('done');
    expect(ctxRef.current.recorder).toBeNull();
  });

  it('stop releases the recorder and ends the timers', () => {
    const { hook, done, ctxRef } = setup();
    act(() => hook.result.current.start());
    run(1500);
    act(() => hook.result.current.stop());
    expect(ctxRef.current.recorder).toBeNull();
    run(10000);
    expect(done).not.toHaveBeenCalled();
    expect(hook.result.current.view.status).toBe('idle');
  });

  it('a hidden page stops the run instead of marching on without a camera', () => {
    const { hook, done, ctxRef } = setup();
    act(() => hook.result.current.start());
    run(1500);
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    hidden.mockRestore();
    expect(hook.result.current.view.status).toBe('idle');
    expect(ctxRef.current.recorder).toBeNull();
    run(10000);
    expect(done).not.toHaveBeenCalled();
  });

  it('buzzes once when a hold starts and twice when it ends', () => {
    const vibrate = vi.fn();
    vi.stubGlobal('navigator', Object.assign(Object.create(navigator) as Navigator, { vibrate }));
    const { hook } = setup();
    act(() => hook.result.current.start());
    run(1000);
    expect(vibrate.mock.calls).toEqual([[60]]);
    run(2000);
    expect(vibrate.mock.calls).toEqual([[60], [[60, 80, 60]]]);
    vi.unstubAllGlobals();
  });

  it('unmounting releases the recorder', () => {
    const { hook, ctxRef } = setup();
    act(() => hook.result.current.start());
    hook.unmount();
    expect(ctxRef.current.recorder).toBeNull();
  });

  it('skip moves on without reporting the step, and skipping the last step finishes', () => {
    const { hook, done, ctxRef } = setup();
    act(() => hook.result.current.start());
    act(() => hook.result.current.skip());
    expect(done).not.toHaveBeenCalled();
    expect(hook.result.current.view.index).toBe(1);
    act(() => hook.result.current.skip());
    expect(hook.result.current.view.status).toBe('done');
    expect(ctxRef.current.recorder).toBeNull();
  });

  it('redo runs one step alone and then finishes', () => {
    const { hook, done, ctxRef } = setup();
    act(() => hook.result.current.redo(1));
    run(3000);
    expect(done).toHaveBeenCalledTimes(1);
    expect(done.mock.calls[0]?.[0].id).toBe('b');
    expect(hook.result.current.view.status).toBe('done');
    expect(ctxRef.current.recorder).toBeNull();
  });
});

describe('useGuidedSteps onPhase', () => {
  it('reports read, hold and end of each step in order, with the step and its index', () => {
    const onPhase = vi.fn();
    const ctxRef = { current: createCtx() };
    const hook = renderHook(() => useGuidedSteps({ steps, ctxRef, onStepDone: vi.fn(), onPhase }));
    act(() => hook.result.current.start());
    run(3050);
    run(3050);
    expect(onPhase.mock.calls.map(([s, p, i]) => `${(s as GuidedStep).id}:${p}:${i}`)).toEqual([
      'a:read:0', 'a:hold:0', 'a:end:0', 'b:read:1', 'b:hold:1', 'b:end:1',
    ]);
  });

  it('works without a listener', () => {
    const { hook, done } = setup();
    act(() => hook.result.current.start());
    run(3100);
    expect(done).toHaveBeenCalledTimes(1);
  });
});

describe('a step without a pause before it', () => {
  it('starts at once: no "relax" in between, the buzz and both reports at the same moment', () => {
    const buzz = vi.fn();
    Object.defineProperty(navigator, 'vibrate', { configurable: true, value: buzz });
    const seen: string[] = [];
    const tips = [{ id: 'a', readMs: 0, holdMs: 500, ignoreMs: 0 }, { id: 'b', readMs: 0, holdMs: 500, ignoreMs: 0 }];
    const ctxRef = { current: createCtx() };
    const hook = renderHook(() => useGuidedSteps({ steps: tips, ctxRef, onStepDone: vi.fn(), onPhase: (s, p) => seen.push(`${s.id} ${p}`) }));
    act(() => hook.result.current.start());
    expect(hook.result.current.view).toMatchObject({ index: 0, phase: 'hold', remainingMs: 500 });
    expect(seen).toEqual(['a read', 'a hold']);
    run(500);
    expect(hook.result.current.view).toMatchObject({ index: 1, phase: 'hold' });
    expect(seen).toEqual(['a read', 'a hold', 'a end', 'b read', 'b hold']);
    expect(buzz).toHaveBeenCalledTimes(3);
  });
});

describe('onHoldReading', () => {
  it('hands over the second recorder argument and the time into the hold, for hold readings only', () => {
    const seen: [string, number | null, number][] = [];
    const ctxRef = { current: createCtx() };
    const hook = renderHook(() => useGuidedSteps({
      steps, ctxRef, onStepDone: vi.fn(),
      onHoldReading: (s, _scores, patches, _turn, since) => seen.push([s.id, patches?.[0] ?? null, since]),
    }));
    act(() => hook.result.current.start());
    ctxRef.current.recorder?.({ x: 1 }, [7]); // read phase: not reported
    run(1000);
    run(300);
    ctxRef.current.recorder?.({ x: 2 }, [8]);
    ctxRef.current.recorder?.({ x: 3 });
    expect(seen).toEqual([['a', 8, 300], ['a', null, 300]]);
  });
});
