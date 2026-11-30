/**
 * P1711 review round 34 (Codex 1 and 2, Gemini 2 and 3): a polled read keeps at most one request open, and cancels the
 * request itself, not only the wait, on its deadline and when the reader is cancelled.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { oneReadAtATime, POLL_READ_DEADLINE_MS } from '@/lib/one-read-at-a-time';

const settle = async () => { for (let i = 0; i < 5; i++) await Promise.resolve(); };

afterEach(() => { vi.useRealTimers(); });

describe('one read at a time', () => {
  it('sends no second request while one is open, and the next read after it answers does', async () => {
    let answer: (v: string) => void = () => {};
    const start = vi.fn().mockImplementationOnce(() => new Promise<string>((r) => { answer = r; })).mockResolvedValue('second');
    const apply = vi.fn();
    const reader = oneReadAtATime(start, apply, 'test read');
    reader.read();
    reader.read();
    expect(start).toHaveBeenCalledTimes(1);
    answer('first');
    await settle();
    expect(apply).toHaveBeenLastCalledWith('first');
    reader.read();
    await settle();
    expect(start).toHaveBeenCalledTimes(2);
    expect(apply).toHaveBeenLastCalledWith('second');
  });

  it('cancels the request itself at the deadline, applies nothing, and lets the next read go', async () => {
    vi.useFakeTimers();
    const signals: AbortSignal[] = [];
    const start = vi.fn((signal: AbortSignal) => { signals.push(signal); return new Promise<string>(() => {}); });
    const apply = vi.fn();
    const reader = oneReadAtATime(start, apply, 'test read');
    reader.read();
    await vi.advanceTimersByTimeAsync(POLL_READ_DEADLINE_MS - 1);
    expect(signals[0]?.aborted, 'still open inside the deadline').toBe(false);
    reader.read();
    expect(start).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(signals[0]?.aborted, 'the request is cancelled, not only the wait').toBe(true);
    reader.read();
    expect(start).toHaveBeenCalledTimes(2);
    expect(apply).not.toHaveBeenCalled();
  });

  it('cancel closes the open request, drops its answer and sends nothing more', async () => {
    let answer: (v: string) => void = () => {};
    let signal: AbortSignal | undefined;
    const start = vi.fn((s: AbortSignal) => { signal = s; return new Promise<string>((r) => { answer = r; }); });
    const apply = vi.fn();
    const reader = oneReadAtATime(start, apply, 'test read');
    reader.read();
    reader.cancel();
    expect(signal?.aborted).toBe(true);
    answer('late');
    await settle();
    expect(apply).not.toHaveBeenCalled();
    reader.read();
    expect(start).toHaveBeenCalledTimes(1);
  });

  // New (review round 35, Gemini 1): a start that throws before returning a promise is a failed read, not a stuck one.
  it('a start that throws at once applies nothing and does not block the next read', async () => {
    const start = vi.fn().mockImplementationOnce(() => { throw new Error('bad state'); }).mockResolvedValue('back');
    const apply = vi.fn();
    const reader = oneReadAtATime(start, apply, 'test read');
    expect(() => reader.read()).not.toThrow();
    await settle();
    reader.read();
    await settle();
    expect(start).toHaveBeenCalledTimes(2);
    expect(apply).toHaveBeenCalledWith('back');
  });

  // New (round 36, Gemini 3): a start that answers its own abort with a fallback value never has that value applied.
  // Changed (round 37, Codex 3): named as the guard it is. Neither public path reaches it today (cancel sets its flag
  // first, and the deadline rejects before the request is aborted), so the aborted state is set by hand here.
  it('guard: an answer from a request whose signal is already aborted is not applied', async () => {
    let signal: AbortSignal | undefined;
    let answer: (v: string) => void = () => {};
    const start = vi.fn((s: AbortSignal) => { signal = s; return new Promise<string>((r) => { answer = r; }); });
    const apply = vi.fn();
    const reader = oneReadAtATime(start, apply, 'test read');
    reader.read();
    // Stands in for the signal being aborted from outside the reader before the request's own fallback answer arrives.
    Object.defineProperty(signal, 'aborted', { value: true });
    answer('fallback');
    await settle();
    expect(apply).not.toHaveBeenCalled();
  });

  it('a failed read applies nothing, and the next read goes', async () => {
    const start = vi.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue('back');
    const apply = vi.fn();
    const reader = oneReadAtATime(start, apply, 'test read');
    reader.read();
    await settle();
    expect(apply).not.toHaveBeenCalled();
    reader.read();
    await settle();
    expect(apply).toHaveBeenCalledWith('back');
  });
});
