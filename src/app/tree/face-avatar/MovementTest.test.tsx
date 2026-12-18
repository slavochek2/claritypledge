import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MovementTest } from './MovementTest';
import { createCtx } from './face-loop';
import type { FaceAvatarState } from './use-face-avatar';
import type { Results } from './use-movement-test';

function fakeFa(hasBaseline = false): FaceAvatarState {
  return {
    ctxRef: { current: createCtx() },
    stats: { readings: 17, frames: 60, ms: 20, slow: false },
    light: true,
    calibration: { hasBaseline },
  } as unknown as FaceAvatarState;
}

/** The page around the panel: it owns the results and can close and reopen the panel. */
function Host({ fa }: { fa: FaceAvatarState }) {
  const kept = useState<Results>({});
  const [open, setOpen] = useState(true);
  return open
    ? <MovementTest fa={fa} kept={kept} onClose={() => setOpen(false)} />
    : <button onClick={() => setOpen(true)}>Open again</button>;
}

/** Run the whole test with a face that makes only the left eye squint, 20 readings a second. */
async function runAll(fa: FaceAvatarState) {
  const rest = { eyeSquintLeft: 0.05, eyeSquintRight: 0.05 };
  const hold = { eyeSquintLeft: 0.6, eyeSquintRight: 0.05 };
  let hosted = false;
  const feed = setInterval(() => {
    const phase = hosted ? hold : rest;
    fa.ctxRef.current.recorder?.(phase);
  }, 50);
  // The first row is held with the squint; every later row gets the resting face on both windows.
  hosted = false;
  await act(async () => { vi.advanceTimersByTime(1000); });
  hosted = true;
  await act(async () => { vi.advanceTimersByTime(2000); });
  hosted = false;
  await act(async () => { vi.advanceTimersByTime(3000 * 27 + 100); });
  clearInterval(feed);
}

const clipboard = vi.fn();

beforeEach(() => {
  vi.useFakeTimers();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: clipboard } });
});
afterEach(() => { cleanup(); vi.useRealTimers(); clipboard.mockReset(); });

describe('MovementTest', () => {
  it('starts on a Start button and shows progress while running', () => {
    const fa = fakeFa();
    render(<Host fa={fa} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    expect(screen.getByText('1 of 28')).toBeTruthy();
    expect(screen.getByText('Relax')).toBeTruthy();
    expect(screen.getByText('Next: Squint your left eye')).toBeTruthy();
    expect(fa.ctxRef.current.recorder).not.toBeNull();
    act(() => { vi.advanceTimersByTime(1000); });
    expect(screen.getByText('Squint your left eye')).toBeTruthy();
    expect(screen.queryByText(/^Next:/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(fa.ctxRef.current.recorder).toBeNull();
  });

  it('releases the recorder when closed or unmounted mid-test', () => {
    const fa = fakeFa();
    const { unmount } = render(<Host fa={fa} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    unmount();
    expect(fa.ctxRef.current.recorder).toBeNull();
  });

  it('after a full run, Copy results puts the phone line, header and 28 rows on the clipboard', async () => {
    const fa = fakeFa();
    clipboard.mockResolvedValue(undefined);
    render(<Host fa={fa} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await runAll(fa);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy results' })); });
    expect(clipboard).toHaveBeenCalledTimes(1);
    const lines = (clipboard.mock.calls[0]?.[0] as string).split('\n');
    expect(lines).toHaveLength(30);
    expect(lines[0]).toBe(`${navigator.userAgent}\t17 readings/s\tlight mode on`);
    expect(lines[1]).toBe('Movement\tVerdict\tScore lift\tOther side\tPoints lift');
    expect(lines[2]?.startsWith('Left eye squint\tworks')).toBe(true);
    expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy();
    expect(fa.ctxRef.current.recorder).toBeNull();
    // New results have not been copied yet, so the button must say so.
    fireEvent.click(screen.getByRole('button', { name: 'Run again' }));
    await runAll(fa);
    expect(screen.getByRole('button', { name: 'Copy results' })).toBeTruthy();
  });

  it('results that were not copied are still there after closing and opening the panel', async () => {
    const fa = fakeFa();
    render(<Host fa={fa} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await runAll(fa);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Open again' }));
    expect(screen.getByRole('button', { name: 'Copy results' })).toBeTruthy();
    expect(screen.getByText('works')).toBeTruthy();
  });

  it('a row that worked teaches the personal range, only for its own targets and only once calibrated', async () => {
    for (const calibrated of [true, false]) {
      const fa = fakeFa(calibrated);
      fa.ctxRef.current.profile = { rest: { eyeSquintLeft: 0.05, eyeSquintRight: 0.05 }, noise: {}, biggest: {} };
      render(<Host fa={fa} />);
      fireEvent.click(screen.getByRole('button', { name: 'Start' }));
      await runAll(fa);
      const { biggest } = fa.ctxRef.current.profile;
      expect(Object.keys(biggest)).toEqual(calibrated ? ['eyeSquintLeft'] : []);
      if (calibrated) expect(biggest.eyeSquintLeft).toBeCloseTo(0.55, 6);
      cleanup();
    }
  });

  it('a row that worked does not shrink a range recorded as the biggest', async () => {
    const fa = fakeFa(true);
    fa.ctxRef.current.profile = { rest: { eyeSquintLeft: 0.05, eyeSquintRight: 0.05 }, noise: {}, biggest: { eyeSquintLeft: 0.9 } };
    render(<Host fa={fa} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await runAll(fa);
    expect(screen.getByText('works')).toBeTruthy();
    expect(fa.ctxRef.current.profile.biggest).toEqual({ eyeSquintLeft: 0.9 });
  });

  it('when the clipboard fails, the same text appears in a read-only textarea', async () => {
    const fa = fakeFa();
    clipboard.mockRejectedValue(new Error('denied'));
    render(<Host fa={fa} />);
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await runAll(fa);
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Copy results' })); });
    const box = screen.getByRole('textbox', { name: 'Results text' }) as HTMLTextAreaElement;
    expect(box.readOnly).toBe(true);
    expect(box.value.split('\n')).toHaveLength(30);
    expect(screen.queryByRole('button', { name: 'Copied' })).toBeNull();
  });
});
