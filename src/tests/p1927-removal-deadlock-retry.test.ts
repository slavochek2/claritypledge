/**
 * P1927 /finish freshness round: a host removal deadlocked with the person's own cancellation is sent once more, and the
 * removal email goes once. (The owed-email sender's read-failure case is in e2e/integration/p1927-waiting-list.spec.ts,
 * which runs the edge module under Node; importing it here pulls Deno-only files into the app type check.)
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
const invokeEventEmails = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: (...a: unknown[]) => rpc(...a), functions: { invoke: vi.fn() } } }));
vi.mock('@/lib/event-emails', () => ({ invokeEventEmails: (...a: unknown[]) => invokeEventEmails(...a) }));

import { canvasService } from '@/app/data/canvas-service';

describe('removeEventAttendee: a deadlock with the person\'s own cancellation', () => {
  beforeEach(() => { vi.clearAllMocks(); vi.spyOn(console, 'error').mockImplementation(() => {}); });

  it('is sent once more, and the removal email goes once', async () => {
    rpc.mockResolvedValueOnce({ error: { code: '40P01', message: 'deadlock detected' } }).mockResolvedValueOnce({ error: null });
    await expect(canvasService.removeEventAttendee('event-id-1234', 'user-id-1234')).resolves.toBeUndefined();
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenLastCalledWith('remove_event_attendee', { p_event: 'event-id-1234', p_user: 'user-id-1234' });
    expect(invokeEventEmails).toHaveBeenCalledTimes(1);
  });

  it('a second deadlock fails the removal, and no email goes', async () => {
    rpc.mockResolvedValue({ error: { code: '40P01', message: 'deadlock detected' } });
    await expect(canvasService.removeEventAttendee('event-id-1234', 'user-id-1234')).rejects.toBeDefined();
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(invokeEventEmails).not.toHaveBeenCalled();
  });
});
