/**
 * P1917: the call bar and the room capture bar load right after opening instead of with it. Two things must hold:
 * a bar that was on screen does not blink when the layout mounts again on the next page, and nothing is recorded while the
 * bar's code is missing (P1307 D9: capture never runs without its sign).
 */
import { act, render, screen } from '@testing-library/react';
import type { ComponentType } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mic = vi.hoisted(() => ({ acquireMic: vi.fn(async () => 'stream') }));
vi.mock('@/lib/audio/mic-owner', async (orig) => ({ ...(await orig<object>()), acquireMic: mic.acquireMic }));
vi.mock('@/lib/audio/slice-recorder', () => ({ createSliceRecorder: 'recorder', createSerialSender: 'sender' }));

import { captureBarPart } from '@/app/components/session/capture-bar-part';
import { loadSliceRecorder, openMicWithBar } from '@/app/contexts/room-capture-tap';
import { deferredPart, useDeferredPart, type DeferredPart } from '@/app/hooks/use-deferred-component';

function Slot({ part }: { part: DeferredPart<object> }) {
  const Bar = useDeferredPart(part, { now: true });
  return Bar ? <Bar /> : null;
}

afterEach(() => { vi.restoreAllMocks(); mic.acquireMic.mockClear(); });

describe('P1917 a part drawn in a slot that mounts again on every page', () => {
  it('waits for its file the first time, then is there in the first render of every later mount', async () => {
    const Bar: ComponentType = () => <p>the bar</p>;
    const part = deferredPart(async () => ({ default: Bar }));
    const first = render(<Slot part={part} />);
    expect(screen.queryByText('the bar')).toBeNull();
    expect(await screen.findByText('the bar')).toBeInTheDocument();
    first.unmount();
    render(<Slot part={part} />);
    expect(screen.getByText('the bar')).toBeInTheDocument(); // no wait: no blink between pages
    await act(async () => undefined);
  });

  it('is drawn as soon as anything loads it, and the slot\'s own retries end there', async () => {
    vi.useFakeTimers();
    try {
      const Bar: ComponentType = () => <p>the bar</p>;
      const download = vi.fn(async () => ({ default: Bar })).mockRejectedValueOnce(new Error('dropped'));
      const part = deferredPart(download);
      render(<Slot part={part} />);
      await act(async () => { await vi.advanceTimersByTimeAsync(100); }); // the first try failed; the next is 2 s away
      expect(screen.queryByText('the bar')).toBeNull();
      await act(async () => { await part.load(); }); // the recorder's retry gets it
      expect(screen.getByText('the bar')).toBeInTheDocument();
      expect(download).toHaveBeenCalledTimes(2);
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(download).toHaveBeenCalledTimes(2);
    } finally { vi.useRealTimers(); }
  });
});

describe('P1917 no recording without the bar', () => {
  it('the recorder is not handed out while the bar cannot load', async () => {
    vi.spyOn(captureBarPart, 'load').mockRejectedValue(new Error('Failed to fetch dynamically imported module'));
    await expect(loadSliceRecorder()).rejects.toThrow(/dynamically imported/);
  });

  it('with the bar loaded, the recorder is handed out', async () => {
    const load = vi.spyOn(captureBarPart, 'load').mockResolvedValue({ default: () => null });
    await expect(loadSliceRecorder()).resolves.toMatchObject({ createSliceRecorder: 'recorder', createSerialSender: 'sender' });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('a bar that cannot load fails the start, after three tries, and the microphone never opens', async () => {
    vi.useFakeTimers();
    try {
      const load = vi.spyOn(captureBarPart, 'load').mockRejectedValue(new Error('dropped'));
      const start = expect(openMicWithBar(() => true)).rejects.toThrow('the recording bar could not load');
      await vi.advanceTimersByTimeAsync(10_000);
      await start;
      expect(load).toHaveBeenCalledTimes(3);
      expect(mic.acquireMic).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });

  it('stopped while the bar loads: the microphone never opens; still wanted: it opens after the bar', async () => {
    let wanted = true;
    vi.spyOn(captureBarPart, 'load').mockImplementation(async () => { wanted = false; return { default: () => null }; });
    await expect(openMicWithBar(() => wanted)).resolves.toBeNull();
    expect(mic.acquireMic).not.toHaveBeenCalled();
    await expect(openMicWithBar(() => true)).resolves.toBe('stream');
  });
});
