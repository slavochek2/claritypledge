/**
 * P1780 review rounds 1-2: useCallShare's start/stop outcomes. The engine steps are faked through the runtime loader;
 * the hook itself is real. One test per outcome: stop, refused, a start that lost D2 while the chooser was open, a
 * call that is not up, and a pass without the right to share.
 */
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MutableRefObject } from 'react';
import { emptySession, type CallRoom, type CallStatus, type Session } from '@/lib/calls/call-config';

const rt = vi.hoisted(() => ({ shareOf: vi.fn(), startShare: vi.fn(), stopShare: vi.fn() }));
vi.mock('@/lib/calls/call-loader', () => ({ runtime: () => rt }));

import { useCallShare } from '@/lib/calls/use-call-share';

const NONE = { share: null, sharing: false, stopLocal: false };

function setup(status: CallStatus = 'in-call', allowed = true) {
  const s: Session = emptySession();
  s.room = {} as CallRoom;
  s.shareAllowed = allowed;
  const session = { current: s } as MutableRefObject<Session>;
  const gen = { current: 1 } as MutableRefObject<number>;
  const statusRef = { current: status } as MutableRefObject<CallStatus>;
  const hook = renderHook(() => useCallShare(session, gen, statusRef));
  return { s, hook };
}

beforeEach(() => {
  vi.clearAllMocks();
  rt.shareOf.mockReturnValue(NONE);
  rt.stopShare.mockResolvedValue(undefined);
});

describe('P1780 useCallShare.toggleShare', () => {
  it('sharing: the press stops the share', async () => {
    const { hook } = setup();
    rt.shareOf.mockReturnValueOnce({ share: null, sharing: true, stopLocal: false });
    await act(() => hook.result.current.view.toggleShare());
    expect(rt.stopShare).toHaveBeenCalledTimes(1);
    expect(rt.startShare).not.toHaveBeenCalled();
    expect(hook.result.current.view.sharePending).toBe(false);
  });

  it('a refused start shows the refusal', async () => {
    const { hook } = setup();
    rt.startShare.mockResolvedValue('refused');
    await act(() => hook.result.current.view.toggleShare());
    expect(hook.result.current.view.shareRefused).toBe(true);
    expect(rt.stopShare).not.toHaveBeenCalled();
  });

  it('a start that a newer share overtook while the chooser was open is stopped (D2)', async () => {
    const { hook } = setup();
    rt.startShare.mockResolvedValue('started');
    rt.shareOf.mockReturnValueOnce(NONE).mockReturnValueOnce({ share: null, sharing: true, stopLocal: true });
    await act(() => hook.result.current.view.toggleShare());
    expect(rt.stopShare).toHaveBeenCalledTimes(1);
  });

  it('a started share that nothing overtook keeps running', async () => {
    const { hook } = setup();
    rt.startShare.mockResolvedValue('started');
    await act(() => hook.result.current.view.toggleShare());
    expect(rt.stopShare).not.toHaveBeenCalled();
    expect(hook.result.current.view.shareRefused).toBe(false);
  });

  it('a call that is not up, or a pass without the right to share, starts nothing', async () => {
    for (const [status, allowed] of [['connecting', true], ['in-call', false]] as const) {
      const { hook } = setup(status, allowed);
      await act(() => hook.result.current.view.toggleShare());
      expect(rt.startShare).not.toHaveBeenCalled();
    }
  });
});
