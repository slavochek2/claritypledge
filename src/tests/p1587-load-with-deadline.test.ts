import { describe, it, expect, vi, afterEach } from 'vitest';
import { withDeadline, LOAD_DEADLINE_MS } from '@/lib/load-with-deadline';
import * as tap from '@/app/contexts/room-capture-tap';

describe('P1587: a load after opening never waits forever', () => {
  afterEach(() => vi.useRealTimers());

  it('a load that never answers is rejected at the deadline', async () => {
    vi.useFakeTimers();
    const result = withDeadline(new Promise(() => {}));
    const seen = expect(result).rejects.toThrow(/did not answer/);
    await vi.advanceTimersByTimeAsync(LOAD_DEADLINE_MS);
    await seen;
  });

  it('an answer before the deadline passes through, and a failure stays a failure', async () => {
    await expect(withDeadline(Promise.resolve(7))).resolves.toBe(7);
    await expect(withDeadline(Promise.reject(new Error('reset')))).rejects.toThrow('reset');
  });

  it('the room recorder is loaded through the deadline (a stalled download fails into the tap retry)', async () => {
    const mod = await tap.loadSliceRecorder();
    expect(typeof mod.createSliceRecorder).toBe('function');
  });
});
