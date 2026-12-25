/**
 * P1799 review r1: accepting a direct call that is already recording asks Join / Leave before it connects (spec
 * 2026-12-08 (b)). Join connects; Leave hangs the direct call up and never opens the call screen or starts the call.
 */
import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { whileSigningOut } from '@/app/data/before-sign-out';
import { useDirectConnect } from '@/app/contexts/use-direct-connect';

function setup(answer: boolean | null) {
  const start = vi.fn().mockResolvedValue(undefined);
  const setScreenOpen = vi.fn();
  const hangUp = vi.fn();
  const confirm = vi.fn(async () => answer as boolean);
  const ask = { current: answer === null ? null : confirm };
  const leave = { current: hangUp };
  const attempt = { current: 0 };
  const { result } = renderHook(() => useDirectConnect(false, vi.fn(), start, setScreenOpen, ask, leave, attempt));
  return { result, start, setScreenOpen, hangUp, confirm, attempt };
}

describe('useDirectConnect (P1799 review r1)', () => {
  it('asks before connecting; Join opens the screen and starts the call', async () => {
    const h = setup(true);
    await act(() => h.result.current.connect('conv-1', { callId: 'call-1' }));
    expect(h.confirm).toHaveBeenCalledWith('conv-1', expect.any(Function)); // the function: whether this press still counts
    expect(h.setScreenOpen).toHaveBeenCalledWith(true);
    expect(h.start).toHaveBeenCalledWith('conv-1', { callId: 'call-1' });
    expect(h.hangUp).not.toHaveBeenCalled();
  });

  it('Leave hangs the direct call up and never connects', async () => {
    const h = setup(false);
    await act(() => h.result.current.connect('conv-1'));
    expect(h.hangUp).toHaveBeenCalledTimes(1);
    expect(h.start).not.toHaveBeenCalled();
    expect(h.setScreenOpen).not.toHaveBeenCalled();
  });

  it('a newer press, Leave or another account while it asks: the call is left, never joined', async () => {
    const h = setup(true);
    let answer: (v: boolean) => void = () => {};
    h.confirm.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    const connecting = h.result.current.connect('conv-1');
    h.attempt.current += 1;
    await act(async () => { answer(true); await connecting; });
    expect(h.start).not.toHaveBeenCalled();
    expect(h.setScreenOpen).not.toHaveBeenCalled();
    expect(h.hangUp).toHaveBeenCalledTimes(1);
  });

  it('a sign-out begun while it asks stops it too', async () => {
    const h = setup(true);
    let answer: (v: boolean) => void = () => {};
    h.confirm.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    const connecting = h.result.current.connect('conv-1');
    let settle: () => void = () => {};
    const signingOut = whileSigningOut(() => new Promise<void>((r) => { settle = r; }));
    await act(async () => { answer(true); await connecting; });
    expect(h.start).not.toHaveBeenCalled();
    settle();
    await signingOut;
  });

  it('a newer direct call taken while the first still asks: only the newer connects, and nothing hangs it up', async () => {
    const h = setup(true);
    let answer: (v: boolean) => void = () => {};
    h.confirm.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    const older = h.result.current.connect('conv-1');
    await act(() => h.result.current.connect('conv-2'));
    await act(async () => { answer(false); await older; });
    expect(h.start.mock.calls).toEqual([['conv-2', undefined]]);
    expect(h.hangUp).not.toHaveBeenCalled();
  });

  it('P1918: names the chat while it asks, and no longer once it goes on or is refused', async () => {
    for (const join of [true, false]) {
      const h = setup(true);
      let answer: (v: boolean) => void = () => {};
      h.confirm.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
      let connecting: Promise<void> | undefined;
      act(() => { connecting = h.result.current.connect('conv-1'); });
      expect(h.result.current.opening).toEqual({ id: 'conv-1', muted: false });
      await act(async () => { answer(join); await connecting; });
      expect(h.result.current.opening).toBeNull();
    }
  });

  it('P1918: while it asks, Mute shows the choice made while ringing, and a press goes to the join', async () => {
    const h = setup(true);
    let answer: (v: boolean) => void = () => {};
    h.confirm.mockImplementation(() => new Promise((r) => { answer = r; }));
    let connecting: Promise<void> | undefined;
    act(() => { connecting = h.result.current.connect('conv-1', { callId: 'call-1', muted: true }); });
    expect(h.result.current.opening?.muted).toBe(true);
    await act(async () => { answer(true); await connecting; });
    expect(h.start).toHaveBeenLastCalledWith('conv-1', { callId: 'call-1', muted: true });
    act(() => { connecting = h.result.current.connect('conv-1', { callId: 'call-1', muted: false }); });
    await act(() => h.result.current.toggleOpeningMute());
    expect(h.result.current.opening?.muted).toBe(true);
    await act(async () => { answer(true); await connecting; });
    expect(h.start).toHaveBeenLastCalledWith('conv-1', { callId: 'call-1', muted: true });
  });

  it('before the notice exists it connects as before', async () => {
    const h = setup(null);
    await act(() => h.result.current.connect('conv-1'));
    expect(h.start).toHaveBeenCalledTimes(1);
  });
});
