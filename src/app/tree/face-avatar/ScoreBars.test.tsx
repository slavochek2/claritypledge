import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCtx } from './face-loop';
import { MOVEMENTS } from './movements';
import { ScoreBars } from './ScoreBars';
import { EMPTY_PROFILE } from './signal';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

const bars = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>('[data-movement]'));

describe('ScoreBars', () => {
  it('shows each of the 51 movements exactly once, left before right', () => {
    const ctxRef = { current: createCtx() };
    const { container } = render(<ScoreBars ctxRef={ctxRef} />);
    const names = bars(container).map((b) => b.dataset.movement);
    expect(names).toHaveLength(51);
    expect(new Set(names).size).toBe(51);
    expect([...names].sort()).toEqual([...MOVEMENTS].sort());
    expect(names.indexOf('eyeBlinkLeft')).toBeLessThan(names.indexOf('eyeBlinkRight'));
  });

  it('writes the live score and the resting tick through styles, about every 100 ms', () => {
    const ctxRef = { current: createCtx() };
    ctxRef.current.profile = { ...EMPTY_PROFILE, rest: { jawOpen: 0.2 } };
    ctxRef.current.reading = { scores: { jawOpen: 0.6 }, points: [] };
    const { container } = render(<ScoreBars ctxRef={ctxRef} />);
    const jaw = bars(container).find((b) => b.dataset.movement === 'jawOpen');
    const fill = jaw?.children[0] as HTMLElement;
    const tick = jaw?.children[1] as HTMLElement;
    expect(fill.style.transform).toBe('scaleX(0.6)');
    expect(tick.style.left).toBe('20%');
    expect(tick.style.transform).toBe('translateX(-20%)');

    ctxRef.current.reading = { scores: { jawOpen: 0.9 }, points: [] };
    act(() => { vi.advanceTimersByTime(100); });
    expect(fill.style.transform).toBe('scaleX(0.9)');

    ctxRef.current.reading = null;
    act(() => { vi.advanceTimersByTime(100); });
    expect(fill.style.transform).toBe('scaleX(0)');
  });

  it('stops updating once unmounted', () => {
    const ctxRef = { current: createCtx() };
    const { unmount } = render(<ScoreBars ctxRef={ctxRef} />);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});
