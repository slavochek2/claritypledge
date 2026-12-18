import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createCtx } from './face-loop';
import { PersonalRange } from './PersonalRange';
import type { FaceAvatarState } from './use-face-avatar';

function fakeFa(hasBaseline: boolean): FaceAvatarState {
  return { ctxRef: { current: createCtx() }, calibration: { hasBaseline } } as unknown as FaceAvatarState;
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('PersonalRange', () => {
  it('without a resting face it says what is missing and offers no Start', () => {
    render(<PersonalRange fa={fakeFa(false)} onClose={vi.fn()} />);
    expect(screen.getByText(/Calibrate your resting face first/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Start' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear my range' })).toBeNull();
  });

  it('shows each prompt first, then asks to hold it, and Stop comes back to Start', () => {
    render(<PersonalRange fa={fakeFa(true)} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(screen.getByText('1 of 6')).toBeTruthy();
    expect(screen.queryByText(/^Hold:/)).toBeNull();
    act(() => { vi.advanceTimersByTime(1600); });
    expect(screen.getByText(/^Hold:/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(screen.getByRole('button', { name: 'Start' })).toBeTruthy();
  });

  it('after a run with strong movements it names nothing as barely seen, and the range can be cleared', () => {
    const fa = fakeFa(true);
    render(<PersonalRange fa={fa} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    const strong = new Proxy({}, { get: () => 0.8 });
    const feed = setInterval(() => fa.ctxRef.current.recorder?.(strong), 50);
    act(() => { vi.advanceTimersByTime(40_000); });
    clearInterval(feed);
    expect(screen.getByRole('status').textContent).toBe('6 of 6 recorded.');
    fireEvent.click(screen.getByRole('button', { name: 'Clear my range' }));
    expect(fa.ctxRef.current.profile.biggest).toEqual({});
  });

  it('after a run with no face in view it names every movement', () => {
    render(<PersonalRange fa={fakeFa(true)} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    act(() => { vi.advanceTimersByTime(40_000); });
    expect(screen.getByRole('status').textContent).toMatch(/^0 of 6 recorded\. Barely seen: Left eye squeezed, .*Lips puckered\.$/);
  });
});
