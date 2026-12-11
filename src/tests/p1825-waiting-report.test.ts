/**
 * @file p1825-waiting-report.test.ts
 * @description P1825 /finish round 5: the waiting-list read reports a failure once per meeting per page load, counted only
 * when logDbError really reported it. Every failure still throws.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const rpc = vi.hoisted(() => vi.fn());
const logDbError = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));
vi.mock('@/app/data/db-error-logger', () => ({ logDbError, throwDbError: vi.fn() }));

import { getWaiting } from '@/app/data/meeting-service';

const err = { message: 'boom', code: 'XX000' };
beforeEach(() => {
  vi.clearAllMocks();
  rpc.mockResolvedValue({ data: null, error: err });
});

describe('P1825 getWaiting failure reporting', () => {
  it('reports once per meeting, reports a different meeting, and always throws', async () => {
    logDbError.mockReturnValue(true);
    await expect(getWaiting('r-a')).rejects.toThrow();
    await expect(getWaiting('r-a')).rejects.toThrow();
    await expect(getWaiting('r-a')).rejects.toThrow();
    expect(logDbError).toHaveBeenCalledTimes(1);
    await expect(getWaiting('r-b')).rejects.toThrow();
    expect(logDbError).toHaveBeenCalledTimes(2);
  });

  it('a failure logDbError did not report (a blip) is tried again next time', async () => {
    logDbError.mockReturnValueOnce(false).mockReturnValue(true);
    await expect(getWaiting('r-c')).rejects.toThrow();
    await expect(getWaiting('r-c')).rejects.toThrow();
    expect(logDbError).toHaveBeenCalledTimes(2);
    await expect(getWaiting('r-c')).rejects.toThrow();
    expect(logDbError).toHaveBeenCalledTimes(2); // reported on the second try, so quiet now
  });
});
