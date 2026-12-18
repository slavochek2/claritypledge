import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCtx } from './face-loop';
import { MOVEMENTS, type Blend } from './movements';
import { PERSONAL_PROMPTS, summarizeRange, usePersonalRange } from './use-personal-range';

describe('PERSONAL_PROMPTS', () => {
  it('asks for real movements only', () => {
    for (const t of PERSONAL_PROMPTS.flatMap((p) => p.targets)) expect(MOVEMENTS).toContain(t);
  });
});

describe('summarizeRange', () => {
  const all = (v: number): Blend => Object.fromEntries(PERSONAL_PROMPTS.flatMap((p) => p.targets.map((t) => [t, v])));

  const seen = (biggest: Blend) => summarizeRange({ rest: {}, noise: {}, biggest });

  it('names nothing as barely seen when every movement was strong', () => {
    expect(seen(all(0.8))).toEqual({ recorded: 6, total: 6, barelySeen: [] });
  });

  it('names every prompt that showed little or nothing, not only the first', () => {
    const biggest: Blend = { ...all(0.8), eyeSquintLeft: 0.1, cheekSquintLeft: 0.1 };
    delete biggest.mouthPucker;
    delete biggest.mouthFunnel;
    expect(seen(biggest)).toEqual({ recorded: 5, total: 6, barelySeen: ['Left eye squeezed', 'Lips puckered'] });
  });

  it('a movement kept in the profile but lost in the noise does not count as recorded', () => {
    expect(seen({ ...all(0.8), mouthPucker: 0.03, mouthFunnel: 0 })).toEqual({ recorded: 5, total: 6, barelySeen: ['Lips puckered'] });
  });
});

describe('usePersonalRange', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const run = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

  function setup() {
    const ctxRef = { current: createCtx() };
    ctxRef.current.profile = { rest: { eyeSquintLeft: 0.1 }, noise: {}, biggest: { eyeSquintLeft: 0.3, jawOpen: 0.7 } };
    return { ctxRef, hook: renderHook(() => usePersonalRange(ctxRef)) };
  }

  it('records the first prompt from its hold and touches nothing it did not ask for', () => {
    const { ctxRef, hook } = setup();
    act(() => hook.result.current.start());
    run(2100);
    for (let i = 0; i < 10; i++) ctxRef.current.recorder?.({ eyeSquintLeft: 0.6, jawOpen: 0.2 });
    run(1950);
    expect(ctxRef.current.profile.biggest.eyeSquintLeft).toBeCloseTo(0.5, 6);
    expect(ctxRef.current.profile.biggest.jawOpen).toBe(0.7);
  });

  it('a prompt with the face out of view keeps the range learned before', () => {
    const { ctxRef, hook } = setup();
    act(() => hook.result.current.start());
    run(2100);
    for (let i = 0; i < 10; i++) ctxRef.current.recorder?.(null);
    run(1950);
    expect(ctxRef.current.profile.biggest.eyeSquintLeft).toBe(0.3);
  });

  it('reset clears the range and keeps the resting face', () => {
    const { ctxRef, hook } = setup();
    act(() => hook.result.current.reset());
    expect(ctxRef.current.profile).toEqual({ rest: { eyeSquintLeft: 0.1 }, noise: {}, biggest: {} });
  });
});
