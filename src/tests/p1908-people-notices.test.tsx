/** P1908: going to a breakout room and coming back is neither "left" nor "joined"; really leaving still is. */
import type { ReactNode } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { CallContext } from '@/app/contexts/call-context';
import { PEOPLE_SETTLE_MS, usePeopleNotices } from '@/app/components/calls/room/use-people-notices';
import { clearCallNotices, useCallNotices } from '@/app/components/calls/room/call-notices';
import { CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { readBreakout, type Breakout } from '@/lib/calls/breakout';
import type { CallTile } from '@/lib/calls/call-config';
import { fakeBreakouts, fakeCtx } from './helpers/p1711-call-fakes';

const tile = (identity: string, name: string, isLocal = false) => ({ identity, name, isLocal }) as CallTile;
const [me, ada, bo] = [tile('me', 'Me Tester', true), tile('ada', 'Ada Tester'), tile('bo', 'Bo Tester')];
const T = '2026-12-27T10:00:00Z';
const copyOf = (boAt: string | null, present = true) => readBreakout({
  session: 's1', rev: 1, open: true, at: T, opened_at: T, host: 'me', timer_ends_at: null, close_at: null, host_gone_at: null,
  rooms: [{ id: 'r1', name: 'Red', root: 'm1' }], people: { bo: { assigned: 'r1', current: boAt, present, prompt: false, seat: 2 } },
});

beforeEach(() => { vi.useFakeTimers(); clearCallNotices(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

function call() {
  let copy: Breakout | null = null;
  const wrapper = ({ children }: { children: ReactNode }) => <CallContext.Provider value={fakeCtx({ breakouts: fakeBreakouts({ copy }) })}>{children}</CallContext.Provider>;
  const said = renderHook(() => useCallNotices());
  const view = renderHook(({ t }) => usePeopleNotices(t, true), { initialProps: { t: [me, ada, bo] }, wrapper });
  const settle = () => act(() => { vi.advanceTimersByTime(PEOPLE_SETTLE_MS); });
  settle();
  return (tiles: CallTile[], next: Breakout | null) => {
    clearCallNotices();
    copy = next;
    view.rerender({ t: tiles });
    settle();
    return said.result.current.map((n) => n.text);
  };
}

it('says nothing when someone goes to a room and comes back', () => {
  const now = call();
  expect(now([me, ada], copyOf('r1'))).toEqual([]);
  expect(now([me, ada, bo], copyOf(null))).toEqual([]);
});

it('says who left the call while rooms are open, and who is new', () => {
  const now = call();
  expect(now([me, ada], copyOf(null, false))).toEqual([CALL_SCREEN_COPY.leftCall(['Bo'])]);
  expect(now([me, ada, tile('cy', 'Cy Tester')], copyOf(null, false))).toEqual([CALL_SCREEN_COPY.joinedCall(['Cy'])]);
});

it('someone who really left is announced when they return, though rooms were used before', () => {
  const now = call();
  expect(now([me, ada], copyOf(null, false))).toEqual([CALL_SCREEN_COPY.leftCall(['Bo'])]);
  expect(now([me, ada, bo], copyOf(null))).toEqual([CALL_SCREEN_COPY.joinedCall(['Bo'])]);
});

it('control: without rooms it is as before', () => {
  const now = call();
  expect(now([me, ada], null)).toEqual([CALL_SCREEN_COPY.leftCall(['Bo'])]);
  expect(now([me, ada, bo], null)).toEqual([CALL_SCREEN_COPY.joinedCall(['Bo'])]);
});
