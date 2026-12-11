/**
 * P1799 review r1: accepting a direct call that is already recording asks Join / Leave before it connects (spec
 * 2026-12-08 (b)). Join connects; Leave hangs the direct call up and never opens the call screen or starts the call.
 */
import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useDirectConnect } from '@/app/contexts/use-direct-connect';

function setup(answer: boolean | null) {
  const start = vi.fn().mockResolvedValue(undefined);
  const setScreenOpen = vi.fn();
  const hangUp = vi.fn();
  const confirm = vi.fn(async () => answer as boolean);
  const ask = { current: answer === null ? null : confirm };
  const leave = { current: hangUp };
  const { result } = renderHook(() => useDirectConnect(false, vi.fn(), start, setScreenOpen, ask, leave));
  return { result, start, setScreenOpen, hangUp, confirm };
}

describe('useDirectConnect (P1799 review r1)', () => {
  it('asks before connecting; Join opens the screen and starts the call', async () => {
    const h = setup(true);
    await act(() => h.result.current.connect('conv-1', { callId: 'call-1' }));
    expect(h.confirm).toHaveBeenCalledWith('conv-1');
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

  it('before the notice exists it connects as before', async () => {
    const h = setup(null);
    await act(() => h.result.current.connect('conv-1'));
    expect(h.start).toHaveBeenCalledTimes(1);
  });
});
