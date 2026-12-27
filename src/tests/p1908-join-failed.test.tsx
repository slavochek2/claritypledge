/**
 * @file p1908-join-failed.test.tsx
 * @description P1908: a Join that did not get in is said on its own: the invitation waits for Got it, then asks again.
 */
import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useBreakouts } from '@/app/contexts/use-breakouts';
import { readBreakout } from '@/lib/calls/breakout';

it('after a failed Join the invitation waits for Got it, then asks again', async () => {
  const breakout = readBreakout({
    session: 's1', rev: 1, open: true, at: new Date().toISOString(), opened_at: new Date().toISOString(), host: 'h',
    rooms: [{ id: 'r1', name: 'Red', root: 'm1' }],
    people: { me: { assigned: 'r1', current: null, prompt: true, present: true, seat: 0 } },
  });
  const running = new Map([['c', { id: 'call1', breakout }]]) as unknown as Parameters<typeof useBreakouts>[1]['running'];
  const main = { room: null, session: null, seat: 0 };
  const call = { status: 'in-call', place: main, moving: null, moveTo: vi.fn(async () => main), takenOver: vi.fn() } as unknown as Parameters<typeof useBreakouts>[0];
  const [calls, at] = [{ running, putBreakout: vi.fn() }, { me: 'me', conversationId: 'c', callId: 'call1', roomGone: { current: vi.fn() } }];
  const { result } = renderHook(() => useBreakouts(call, calls, at as never));
  expect(result.current.asked).toBe(true);
  await act(async () => result.current.join('r1'));
  expect([result.current.failedRoom, result.current.asked, result.current.invitedTo?.name]).toEqual(['Red', false, 'Red']);
  act(() => result.current.closeFailed());
  expect([result.current.failedRoom, result.current.asked]).toEqual([null, true]);
});
