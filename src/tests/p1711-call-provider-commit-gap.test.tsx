/**
 * P1711 review round 16 (Opus M1): the provider's unmount guard ran in a PASSIVE cleanup. React runs those after the
 * commit; an auth change is not a discrete update, so microtasks run in between. A switch whose old call finished leaving
 * in that gap still joined, with the next person's sign-in. act() flushes passive effects at once, so the round-15
 * remount tests could not see it: these render without act. Control: no account change, and the same switch joins.
 */
import { useEffect, useLayoutEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  auth: {
    user: { id: 'A' } as { id: string } | null,
    session: { user: { id: 'A' } } as { user: { id: string } } | null,
    isLoading: false,
    sessionChecked: true,
  },
  // P1711 D24: the call screen mounts in ChatLayer and opens on start, and it reads the engine's tiles.
  call: { status: 'in-call' as string, failure: null, tiles: [] as unknown[], place: { room: null, session: null, seat: 0 }, moving: null, join: vi.fn(), leave: vi.fn() },
  log: [] as string[],
  onLayoutCleanup: null as null | (() => void),
}));
vi.mock('@/auth', async (ia) => ({ ...(await ia<typeof import('@/auth')>()), useAuth: () => h.auth }));
// P1799: every start asks whether the call is being recorded; here it is not.
vi.mock('@/app/data/call-recordings', async (importActual) => ({
  ...(await importActual<typeof import('@/app/data/call-recordings')>()),
  getLiveRecording: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/app/routes/home-readiness', () => ({ useHomeReadiness: () => ({ state: 'signed-in', retry: () => {} }) }));
vi.mock('@/lib/calls/use-call', async (ia) => ({ ...(await ia<typeof import('@/lib/calls/use-call')>()), useCall: () => ({ ...h.call }) }));

import { ChatLayer } from '@/app/contexts/chat-layer';
import { useRoomCall, type CallContextValue } from '@/app/contexts/call-context';

let ctx: CallContextValue | null = null;
/** Logs the commit (layout cleanup) and the later passive cleanup, and lets the test finish the leave inside the commit. */
function Probe() {
  ctx = useRoomCall();
  useLayoutEffect(() => () => {
    h.log.push('commit');
    h.onLayoutCleanup?.();
  }, []);
  useEffect(() => () => { h.log.push('passive'); }, []);
  return null;
}
const tree = () => (
  <MemoryRouter initialEntries={['/live/x']}>
    <ChatLayer><Probe /></ChatLayer>
  </MemoryRouter>
);
const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));
const actEnv = globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean };
let root: Root;
let prevActEnv: boolean | undefined;

beforeEach(async () => {
  prevActEnv = actEnv.IS_REACT_ACT_ENVIRONMENT;
  actEnv.IS_REACT_ACT_ENVIRONMENT = false;
  h.auth.user = { id: 'A' };
  h.auth.session = { user: { id: 'A' } };
  h.call.join.mockReset();
  h.call.join.mockImplementation((id: string) => { h.log.push(`join ${id}`); });
  h.call.leave.mockReset();
  h.log.length = 0;
  h.onLayoutCleanup = null;
  ctx = null;
  root = createRoot(document.createElement('div'));
  root.render(tree());
  await tick(50);
});
afterEach(async () => {
  root.unmount();
  await tick(0);
  actEnv.IS_REACT_ACT_ENVIRONMENT = prevActEnv;
});

/** Starts a switch to c2 that waits on the old call's leave; returns it and the leave's resolver. */
async function pendingSwitch() {
  let finish!: () => void;
  h.call.leave.mockImplementation(() => new Promise<void>((r) => {
    finish = () => { h.log.push('left'); r(); };
  }));
  const switching = ctx?.start('c2');
  await tick(10);
  return { switching, finish };
}

describe('P1711 call provider: a leave finishing inside the remount commit', () => {
  it('another account signs in: the leave finishes during the commit, and nothing joins', async () => {
    const { switching, finish } = await pendingSwitch();
    h.onLayoutCleanup = finish;
    h.auth.session = { user: { id: 'B' } };
    root.render(tree()); // a default-lane update, as an auth event is
    await switching;
    await tick(50);
    expect(h.log).toEqual(['commit', 'left', 'passive']); // the leave did finish inside the gap
    expect(h.call.join).not.toHaveBeenCalled();
  });
  it('control: the same person, the leave finishes, and the switch joins', async () => {
    const { switching, finish } = await pendingSwitch();
    finish();
    await switching;
    await tick(10);
    // The join now carries a second argument, the mute chosen while ringing (P1711 review round 1, Codex 3); undefined from Join.
    expect(h.call.join).toHaveBeenCalledWith('c2', undefined);
  });
});
