/** P1908: the call you are in is read again after the live connection was lost, once, and only by a page on screen. */
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { useOwnCallAfterReconnect } from '@/app/contexts/use-running-calls';
import { emitChatResync } from '@/app/data/chat-calls';

const read = vi.fn();
let shown: 'visible' | 'hidden' = 'visible';
beforeEach(() => {
  vi.useFakeTimers();
  read.mockReset();
  shown = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => shown);
});
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });
const back = (ms = 600) => act(() => { emitChatResync(); vi.advanceTimersByTime(ms); });

it('reads the call you are in once when the connection is back; two signs of one return are one read', () => {
  renderHook(() => useOwnCallAfterReconnect('c1', read));
  expect(read).not.toHaveBeenCalled();
  act(() => emitChatResync());
  back();
  expect(read.mock.calls).toEqual([['c1']]);
});

it('a hidden page waits until it is shown; out of a call, or after it, nothing is read', () => {
  const { rerender } = renderHook(({ own }: { own: string | null }) => useOwnCallAfterReconnect(own, read), { initialProps: { own: 'c1' as string | null } });
  shown = 'hidden';
  back();
  expect(read).not.toHaveBeenCalled();
  shown = 'visible';
  act(() => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(read).toHaveBeenCalledTimes(1);
  rerender({ own: null });
  back();
  expect(read).toHaveBeenCalledTimes(1);
});
