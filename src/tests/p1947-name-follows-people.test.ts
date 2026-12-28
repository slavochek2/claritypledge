/** P1947: someone new in a meeting call re-reads the chat list once, so an unnamed meeting's name follows who is in it. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useNameFollowsPeople } from '@/app/components/calls/use-name-follows-people';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

const tile = (identity: string, isLocal = false) => ({ identity, name: identity, isLocal, isSpeaking: false, micMuted: false, video: null });
const inCall = (id: string, ...others: string[]) =>
  fakeCtx({ conversationId: id, call: fakeCall({ status: 'in-call', tiles: [tile('me', true), ...others.map((o) => tile(o))] }) } as never);

describe('useNameFollowsPeople', () => {
  const refresh = vi.fn(async () => null);
  const chat = { chats: [{ conversationId: 'm1', kind: 'circle' }, { conversationId: 'd1', kind: 'dm' }], refresh } as never;
  const mount = (ctx: ReturnType<typeof inCall> | null) => renderHook(({ c }) => useNameFollowsPeople(c, chat), { initialProps: { c: ctx } });
  beforeEach(() => { vi.useFakeTimers(); refresh.mockClear(); });
  afterEach(() => vi.useRealTimers());
  const settle = () => vi.advanceTimersByTime(1000);

  it('reads the list once when somebody joins, not again while they talk or leave, and again when they come back after more than a minute', () => {
    const { rerender } = mount(inCall('m1'));
    settle();
    expect(refresh).not.toHaveBeenCalled(); // alone
    rerender({ c: inCall('m1', 'anna') });
    settle();
    expect(refresh).toHaveBeenCalledTimes(1);
    for (const c of [inCall('m1', 'anna'), inCall('m1')]) { rerender({ c }); settle(); }
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(61_000);
    rerender({ c: inCall('m1', 'anna') });
    settle();
    expect(refresh).toHaveBeenCalledTimes(2);
    rerender({ c: inCall('m1', 'anna', 'ben') });
    settle();
    expect(refresh).toHaveBeenCalledTimes(3);
  });

  it('makes no more reads however often a connection drops and comes back: theirs, or our own', () => {
    const { rerender } = mount(inCall('m1', 'anna', 'ben'));
    settle();
    expect(refresh).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 10; i++) {
      for (const c of [inCall('m1', 'ben'), inCall('m1', 'anna', 'ben'), null, inCall('m1', 'anna', 'ben')]) {
        rerender({ c });
        vi.advanceTimersByTime(20_000);
      }
    }
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('makes one read of several people let in together', () => {
    const { rerender } = mount(inCall('m1', 'anna'));
    vi.advanceTimersByTime(300);
    rerender({ c: inCall('m1', 'anna', 'ben') });
    settle();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('makes no request while the tab is hidden, and does not catch up twice: the return to the tab reads the list itself', () => {
    const tab = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const { rerender } = mount(inCall('m1', 'anna'));
    settle();
    expect(refresh).not.toHaveBeenCalled();
    tab.mockReturnValue('visible');
    rerender({ c: inCall('m1', 'anna') });
    settle();
    expect(refresh).not.toHaveBeenCalled();
    rerender({ c: inCall('m1', 'anna', 'ben') });
    settle();
    expect(refresh).toHaveBeenCalledTimes(1);
    tab.mockRestore();
  });

  it('does nothing in a one-to-one call or outside a call', () => {
    const { rerender } = mount(inCall('d1', 'anna'));
    settle();
    rerender({ c: null });
    settle();
    expect(refresh).not.toHaveBeenCalled();
  });
});
