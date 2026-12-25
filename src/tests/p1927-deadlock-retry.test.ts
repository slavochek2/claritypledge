/**
 * P1927 (Invariants, "Lock order"): a cancellation and a host removal of the same person at the same moment can deadlock;
 * PostgreSQL aborts one side with 40P01 and the page sends that request once more. Any other answer is not retried.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const { from, clearListReturnCache } = vi.hoisted(() => ({ from: vi.fn(), clearListReturnCache: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { from } }));
vi.mock('@/lib/list-return-cache', () => ({ clearListReturnCache }));

import { cancelOwnRsvp, retryOnDeadlock } from '@/app/data/rsvp-delete';

const deadlock = { data: null, error: { code: '40P01', message: 'deadlock detected' }, status: 400 };
const deleted = { data: [{ id: 'rsvp-id-1234' }], error: null, status: 200 };

/** A delete chain that answers each call with the next queued result. */
function queue(...answers: unknown[]) {
  const select = vi.fn(() => Promise.resolve(answers.shift()));
  const chain = { delete: vi.fn(() => chain), eq: vi.fn(() => chain), select };
  from.mockReturnValue(chain);
  return select;
}

describe('retryOnDeadlock', () => {
  it('sends a request aborted as one side of a deadlock once more', async () => {
    const run = vi.fn().mockResolvedValueOnce(deadlock).mockResolvedValueOnce(deleted);
    expect(await retryOnDeadlock(run)).toBe(deleted);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('only once: a second deadlock is returned to the caller', async () => {
    const run = vi.fn().mockResolvedValue(deadlock);
    expect(await retryOnDeadlock(run)).toBe(deadlock);
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('never retries any other answer', async () => {
    const other = { data: null, error: { code: '42501', message: 'denied' } };
    const run = vi.fn().mockResolvedValue(other);
    expect(await retryOnDeadlock(run)).toBe(other);
    expect(run).toHaveBeenCalledTimes(1);
    const ok = vi.fn().mockResolvedValue(deleted);
    await retryOnDeadlock(ok);
    expect(ok).toHaveBeenCalledTimes(1);
  });
});

describe('cancelOwnRsvp', () => {
  beforeEach(() => { from.mockReset(); clearListReturnCache.mockReset(); });

  it('deletes this person\'s row, retrying a deadlock, and clears the Back cache', async () => {
    const select = queue(deadlock, deleted);
    expect(await cancelOwnRsvp('event-id-1234', 'user-id-1234')).toBe(deleted);
    expect(select).toHaveBeenCalledTimes(2);
    expect(from).toHaveBeenCalledWith('event_rsvps');
    expect(clearListReturnCache).toHaveBeenCalledTimes(1);
  });

  it('clears the Back cache when the request throws', async () => {
    const chain = { delete: vi.fn(() => chain), eq: vi.fn(() => chain), select: vi.fn(() => Promise.reject(new Error('network'))) };
    from.mockReturnValue(chain);
    await expect(cancelOwnRsvp('event-id-1234', 'user-id-1234')).rejects.toThrow('network');
    expect(clearListReturnCache).toHaveBeenCalledTimes(1);
  });
});
