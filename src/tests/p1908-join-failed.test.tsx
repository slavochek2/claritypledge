/**
 * @file p1908-join-failed.test.tsx
 * @description P1908: a Join that did not get in is said on its own: the invitation waits for Got it, then asks again. A room the
 * server refused is told apart from one that could not be reached.
 */
import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { useBreakouts } from '@/app/contexts/use-breakouts';
import { readBreakout } from '@/lib/calls/breakout';

const main: { room: string | null; session: string | null; seat: number } = { room: null, session: null, seat: 0 };
function joinAnswered(answer: { room: string | null; session: string | null; seat: number; refused?: boolean } | null, at0 = main) {
  const breakout = readBreakout({
    session: 's1', rev: 1, open: true, at: new Date().toISOString(), opened_at: new Date().toISOString(), host: 'h',
    rooms: [{ id: 'r1', name: 'Red', root: 'm1' }],
    people: { me: { assigned: 'r1', current: null, prompt: true, present: true, seat: 0 } },
  });
  const running = new Map([['c', { id: 'call1', breakout }]]) as unknown as Parameters<typeof useBreakouts>[1]['running'];
  const call = { status: 'in-call', place: at0, moving: null, moveTo: vi.fn(async () => answer), takenOver: vi.fn() } as unknown as Parameters<typeof useBreakouts>[0];
  const [calls, at] = [{ running, putBreakout: vi.fn() }, { me: 'me', conversationId: 'c', callId: 'call1', roomGone: { current: vi.fn() } }];
  const hook = renderHook((p: { place: typeof main; calls: typeof calls }) => useBreakouts({ ...call, place: p.place }, p.calls, at as never), { initialProps: { place: at0, calls } });
  const closed = breakout && { ...breakout, rev: 2, open: false };
  return {
    get current() { return hook.result.current; },
    nowIn: (place: typeof main) => hook.rerender({ place, calls }),
    roomsClose: () => hook.rerender({ place: at0, calls: { ...calls, running: new Map([['c', { id: 'call1', breakout: closed }]]) as unknown as typeof running } }),
  };
}

it('in that room after all, moved by the host: nothing is said to have failed, also after they leave it', async () => {
  const result = joinAnswered({ room: null, session: null, seat: 0, refused: true });
  await act(async () => result.current.join('r1'));
  expect(result.current.failedJoin).not.toBeNull();
  result.nowIn({ room: 'r1', session: 's1', seat: 1 });
  expect(result.current.failedJoin).toBeNull();
  result.nowIn(main);
  expect(result.current.failedJoin).toBeNull();
});

it('after a failed Join the invitation waits for Got it, then asks again', async () => {
  const result = joinAnswered({ room: null, session: null, seat: 0 });
  expect(result.current.asked).toBe(true);
  await act(async () => result.current.join('r1'));
  expect([result.current.failedJoin, result.current.asked, result.current.invitedTo?.name]).toEqual([{ roomId: 'r1', name: 'Red', refused: false }, false, 'Red']);
  act(() => result.current.closeFailed());
  expect([result.current.failedJoin, result.current.asked]).toEqual([null, true]);
});

it('a Join the server refused says so; one that got in, or was overtaken, says nothing', async () => {
  const refused = joinAnswered({ room: null, session: null, seat: 0, refused: true });
  await act(async () => refused.current.join('r1'));
  expect(refused.current.failedJoin).toEqual({ roomId: 'r1', name: 'Red', refused: true });
  for (const answer of [{ room: 'r1', session: 's1', seat: 1 }, null]) {
    const result = joinAnswered(answer);
    await act(async () => result.current.join('r1'));
    expect(result.current.failedJoin).toBeNull();
  }
});

it('the rooms closed: a Join that failed while they were open is no longer said', async () => {
  const result = joinAnswered({ room: null, session: null, seat: 0, refused: true });
  await act(async () => result.current.join('r1'));
  expect([result.current.open, result.current.failedJoin?.name]).toEqual([true, 'Red']);
  result.roomsClose();
  expect([result.current.open, result.current.failedJoin]).toEqual([false, null]);
});
