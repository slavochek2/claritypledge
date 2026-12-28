/**
 * @file p1947-create-meeting-name.test.ts
 * @description P1947: what createMeeting sends as the name. Blank is sent as null, so the default is never stored.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: h.rpc } }));

import { createMeeting } from '@/app/data/meeting-service';

beforeEach(() => {
  h.rpc.mockReset().mockResolvedValue({ data: { conversation_id: 'c1', code: 'CODE' }, error: null });
});

describe('P1947 createMeeting', () => {
  it('sends a typed name trimmed', async () => {
    expect(await createMeeting('  Product demo ')).toEqual({ conversationId: 'c1', code: 'CODE' });
    expect(h.rpc).toHaveBeenCalledWith('circle_create', { p_title: 'Product demo' });
  });

  it.each(['', '   ', '\n'])('sends null for a blank name (%j)', async (blank) => {
    await createMeeting(blank);
    expect(h.rpc).toHaveBeenCalledWith('circle_create', { p_title: null });
  });
});
