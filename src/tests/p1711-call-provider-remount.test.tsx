/**
 * P1711 review round 15 (Opus H1, M1): the call provider as the app mounts it, inside the real ChatLayer. ChatProvider
 * re-keys its whole subtree when the signed-in person leaves (sign-out, or a session that is someone else's), so the
 * call provider is REMOUNTED there, never re-rendered with a new account. The bare-provider tests in
 * p1711-call-provider.test.tsx flip the account on one instance; these cover the path production takes.
 * Auth, home readiness and the call hook are stand-ins; an embedded path keeps the chat's own reads off.
 */
import { act, render } from '@testing-library/react';
import { useEffect } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  auth: {
    user: { id: 'A' } as { id: string } | null,
    session: { user: { id: 'A' } } as { user: { id: string } } | null,
    isLoading: false,
    sessionChecked: true,
  },
  state: { value: 'signed-in' as string },
  // P1711 D24: the call screen mounts in ChatLayer and opens on start, and it reads the engine's tiles.
  call: { status: 'in-call' as string, failure: null, tiles: [] as unknown[], place: { room: null, session: null, seat: 0 }, moving: null, join: vi.fn(), leave: vi.fn() },
  mounts: 0,
}));
vi.mock('@/auth', async (ia) => ({ ...(await ia<typeof import('@/auth')>()), useAuth: () => h.auth }));
// P1799: every start asks whether the call is being recorded; here it is not.
vi.mock('@/app/data/call-recordings', async (importActual) => ({
  ...(await importActual<typeof import('@/app/data/call-recordings')>()),
  getLiveRecording: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/app/data/chat-live-transcription', async (importActual) => ({
  ...(await importActual<typeof import('@/app/data/chat-live-transcription')>()),
  getChatLiveTranscription: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/app/routes/home-readiness', () => ({ useHomeReadiness: () => ({ state: h.state.value, retry: () => {} }) }));
vi.mock('@/lib/calls/use-call', async (ia) => ({ ...(await ia<typeof import('@/lib/calls/use-call')>()), useCall: () => ({ ...h.call }) }));

import { ChatLayer } from '@/app/contexts/chat-layer';
import { useRoomCall, type CallContextValue } from '@/app/contexts/call-context';

let ctx: CallContextValue | null = null;
function Probe() {
  ctx = useRoomCall();
  useEffect(() => { h.mounts += 1; }, []);
  return null;
}
const tree = () => (
  <MemoryRouter initialEntries={['/live/x']}>
    <ChatLayer><Probe /></ChatLayer>
  </MemoryRouter>
);

beforeEach(() => {
  h.auth.user = { id: 'A' };
  h.auth.session = { user: { id: 'A' } };
  h.call.status = 'in-call';
  h.call.join.mockReset();
  h.call.leave.mockReset();
  h.mounts = 0;
  ctx = null;
});

/** Starts a switch to c2 that waits on the old call's leave; returns the switch and a way to let the leave finish. */
async function pendingSwitch() {
  const leaving: Array<() => void> = [];
  h.call.leave.mockImplementation(() => new Promise<void>((resolve) => { leaving.push(resolve); }));
  let switching: Promise<void> | undefined;
  await act(async () => { switching = ctx?.start('c2'); await vi.waitFor(() => expect(leaving).toHaveLength(1)); }); // past P1799's recording read
  return async () => {
    await act(async () => { leaving.forEach((r) => r()); await switching; });
  };
}

describe('P1711 call provider inside the real ChatLayer', () => {
  it('another account in the same tab (profile not loaded yet): the provider remounts and a pending switch does not join', async () => {
    const view = render(tree());
    expect(h.mounts).toBe(1);
    const finishLeave = await pendingSwitch();
    h.auth.session = { user: { id: 'B' } }; // the session is B's; the cached profile is still A's
    view.rerender(tree());
    await finishLeave();
    expect(h.mounts).toBe(2);
    expect(h.call.join).not.toHaveBeenCalled();
    // Opus L1: the account is the session's, never the previous person's cached profile.
    expect(ctx?.account).toBe('B');
  });
  it('sign-out: the provider remounts and a pending switch does not join', async () => {
    const view = render(tree());
    const finishLeave = await pendingSwitch();
    h.auth.session = null;
    h.auth.user = null;
    h.state.value = 'signed-out';
    view.rerender(tree());
    await finishLeave();
    h.state.value = 'signed-in';
    expect(h.mounts).toBe(2);
    expect(h.call.join).not.toHaveBeenCalled();
  });
  it('control: the same session re-rendering keeps one provider, and a switch joins', async () => {
    const view = render(tree());
    view.rerender(tree());
    view.rerender(tree());
    expect(h.mounts).toBe(1);
    const finishLeave = await pendingSwitch();
    await finishLeave();
    // The join now carries a second argument, the mute chosen while ringing (P1711 review round 1, Codex 3); undefined from Join.
    expect(h.call.join).toHaveBeenCalledWith('c2', undefined);
  });
});
