/**
 * P1857 D81 (review round 5): the words of a Not now never change, so one request's words are read once per page, whoever asks
 * (the notice at the top, the request's thread, a tab that was hidden meanwhile). A read that brought nothing is tried again.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({ maybeSingle: vi.fn() }));
vi.mock('@/lib/supabase', () => {
  const chain = { select: () => chain, eq: () => chain, maybeSingle: db.maybeSingle };
  return { supabase: { from: () => chain, rpc: vi.fn() } };
});

import { getListeningDeclineReason } from '@/app/data/call-listening-topics';

beforeEach(() => { db.maybeSingle.mockReset(); });

describe('getListeningDeclineReason', () => {
  it('two who ask at once, and one who asks later, share one read; another request has its own', async () => {
    db.maybeSingle.mockResolvedValue({ data: { reason: 'in ten minutes' }, error: null });
    expect(await Promise.all([getListeningDeclineReason('a'), getListeningDeclineReason('a')])).toEqual(['in ten minutes', 'in ten minutes']);
    expect(await getListeningDeclineReason('a')).toBe('in ten minutes');
    expect(db.maybeSingle).toHaveBeenCalledTimes(1);
    await getListeningDeclineReason('b');
    expect(db.maybeSingle).toHaveBeenCalledTimes(2);
  });

  it('an error, a failed request and no row read as nothing and are not kept', async () => {
    db.maybeSingle.mockResolvedValueOnce({ data: null, error: { message: 'x' } });
    expect(await getListeningDeclineReason('c')).toBeNull();
    db.maybeSingle.mockRejectedValueOnce(new Error('offline'));
    expect(await getListeningDeclineReason('c')).toBeNull();
    db.maybeSingle.mockResolvedValueOnce({ data: { reason: 'later' }, error: null });
    expect(await getListeningDeclineReason('c')).toBe('later');
    expect(db.maybeSingle).toHaveBeenCalledTimes(3);
  });
});
