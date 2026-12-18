// P1885: prepareOrgAutoJoin loads the prep-parts move on demand. A failed load must never block the join.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const MODULE = '@/app/prototypes/events/prep/prep-local-parts';
const INVITER = '11111111-2222-4333-8444-555555555555';
const move = vi.fn();

async function load(failing: boolean) {
  vi.resetModules();
  vi.doMock(MODULE, () => {
    if (failing) throw new Error('chunk failed to load');
    return { moveLocalPrepPartsToAccount: move };
  });
  return import('@/auth/org-auto-join');
}

describe('P1885 prepareOrgAutoJoin with an on-demand prep-parts load', () => {
  beforeEach(() => {
    move.mockReset();
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('moves the parts, then returns the inviter', async () => {
    move.mockResolvedValue(undefined);
    const { prepareOrgAutoJoin } = await load(false);
    await expect(prepareOrgAutoJoin('user-id-1234', `from=${INVITER}`)).resolves.toBe(INVITER);
    expect(move).toHaveBeenCalledWith('user-id-1234');
  });

  it('a module that fails to load still joins', async () => {
    const { prepareOrgAutoJoin } = await load(true);
    await expect(prepareOrgAutoJoin('user-id-1234', `from=${INVITER}`)).resolves.toBe(INVITER);
    expect(move).not.toHaveBeenCalled();
  });

  it('a move that throws still joins', async () => {
    move.mockRejectedValue(new Error('network'));
    const { prepareOrgAutoJoin } = await load(false);
    await expect(prepareOrgAutoJoin('user-id-1234', 'from=not-a-uuid')).resolves.toBeUndefined();
    expect(move).toHaveBeenCalledWith('user-id-1234');
  });

  it('a module that never arrives joins after the deadline', async () => {
    vi.resetModules();
    vi.doMock(MODULE, () => new Promise(() => {}));
    const { prepareOrgAutoJoin } = await import('@/auth/org-auto-join');
    vi.useFakeTimers();
    try {
      const joined = prepareOrgAutoJoin('user-id-1234', `from=${INVITER}`);
      await vi.advanceTimersByTimeAsync(5000);
      await expect(joined).resolves.toBe(INVITER);
      expect(move).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
