/**
 * @file p1748-meeting-service-peek.test.ts
 * @description P1748: a transport error on the invite peek throws (so the page can offer Try again); it is not "gone".
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { functions: { invoke } } }));

import { peekInvite } from '@/app/data/meeting-service';

beforeEach(() => vi.clearAllMocks());

describe('peekInvite', () => {
  it('rejects on a transport error', async () => {
    invoke.mockResolvedValue({ data: null, error: { message: 'Failed to send a request to the Edge Function' } });
    await expect(peekInvite('T1')).rejects.toThrow();
  });

  it('still answers gone when the server says so', async () => {
    invoke.mockResolvedValue({ data: { state: 'gone' }, error: null });
    await expect(peekInvite('T1')).resolves.toMatchObject({ state: 'gone' });
  });
});
