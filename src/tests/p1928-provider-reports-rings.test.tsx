/**
 * @file p1928-provider-reports-rings.test.tsx
 * @description P1928: the real call provider says "a call is shown" while one rings in either direction or is opening, not
 * only once it connects, so the Android app's update screen never covers Accept. The narrower "in a call" stays false then.
 */
import { act, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ status: 'idle', failure: null as object | null, direct: {} as Record<string, unknown>, opening: null as string | null, left: null as object | null, reading: Promise.resolve(null) as Promise<unknown> }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'u1' }, session: { user: { id: 'u1' } } }) }));
vi.mock('@/lib/calls/use-call', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/calls/use-call')>()),
  useCall: () => ({ status: h.status, failure: h.failure, tiles: [], place: { room: null, session: null, seat: 0 }, moving: null, moveTo: vi.fn(), takenOver: vi.fn(), join: vi.fn(), leave: vi.fn(), endedByServer: vi.fn() }),
}));
vi.mock('@/app/contexts/use-direct-wiring', async (importActual) => {
  const actual = await importActual<typeof import('@/app/contexts/use-direct-wiring')>();
  return {
    ...actual,
    useCallSignals: () => {},
    useDirectWiring: (...a: Parameters<typeof actual.useDirectWiring>) => {
      const real = actual.useDirectWiring(...a);
      return { ...real, direct: { ...real.direct, ...h.direct }, opening: h.opening };
    },
  };
});
vi.mock('@/app/contexts/use-after-leave', async (importActual) => {
  const actual = await importActual<typeof import('@/app/contexts/use-after-leave')>();
  return { ...actual, useAfterLeave: (...a: Parameters<typeof actual.useAfterLeave>) => ({ ...actual.useAfterLeave(...a), left: h.left }) };
});
vi.mock('@/app/data/call-recordings', async (importActual) => ({
  ...(await importActual<typeof import('@/app/data/call-recordings')>()),
  getLiveRecording: () => h.reading,
}));
vi.mock('@/app/data/chat-live-transcription', async (importActual) => ({
  ...(await importActual<typeof import('@/app/data/chat-live-transcription')>()),
  getChatLiveTranscription: vi.fn().mockResolvedValue(null),
}));
vi.mock('@/lib/visible-poll', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/visible-poll')>()),
  startVisiblePoll: () => () => {},
}));
vi.mock('@/app/data/chat-calls', async (importActual) => ({
  ...(await importActual<typeof import('@/app/data/chat-calls')>()),
  getMyCalls: vi.fn().mockResolvedValue([]), getRunningCall: vi.fn().mockResolvedValue(null), getCall: vi.fn().mockResolvedValue(null),
}));

import { CallProvider } from '@/app/contexts/call-provider';
import { useRoomCall } from '@/app/contexts/call-context';
import { useCallPresent, useCallShown } from '@/app/contexts/call-presence';

let seen = { shown: false, inCall: false };
function Probe() {
  const [shown, inCall] = [useCallShown(), useCallPresent()];
  seen = { shown, inCall };
  return null;
}
let openScreen: ((open: boolean) => void) | undefined;
let join: ((id: string) => Promise<void>) | undefined;
function Inside() { const c = useRoomCall(); [openScreen, join] = [c?.setScreenOpen, c?.start]; return null; }
// The probe sits outside the provider, as the update screen does in App.tsx.
const tree = () => <><Probe /><CallProvider><Inside /></CallProvider></>;
const show = async (view: ReturnType<typeof render>) => { await act(async () => { view.rerender(tree()); await Promise.resolve(); }); };

beforeEach(() => { h.status = 'idle'; h.failure = null; h.direct = {}; h.opening = null; h.left = null; });

describe('what the call provider reports', () => {
  it('a group call being joined, from the recording check to its question, until Leave', async () => {
    let answer: (v: unknown) => void = () => {};
    h.reading = new Promise((r) => { answer = r; });
    const view = render(tree());
    await show(view);
    act(() => { void join?.('x'); });
    expect(seen.shown).toBe(true); // while it asks whether the call is recorded
    await act(async () => { answer({ id: 'r' }); await new Promise((r) => setTimeout(r, 0)); });
    expect(seen.shown).toBe(true); // while "This call is being recorded" waits for Join or Leave
    const leave = await screen.findByRole('button', { name: /leave/i });
    expect(seen.shown).toBe(true);
    await act(async () => { leave.click(); await new Promise((r) => setTimeout(r, 0)); });
    expect(seen.shown).toBe(false);
    h.reading = Promise.resolve(null);
  });

  it.each([
    ['a call rings here', () => { h.direct = { incoming: { callId: 'c', callerName: 'Ann', answering: false } }; }, false],
    ['my own call rings there', () => { h.direct = { outgoing: { callId: 'c', conversationId: 'x' } }; }, false],
    ['an answered call is being opened', () => { h.opening = 'x'; }, false],
    ['I left and can rejoin', () => { h.left = { conversationId: 'x' }; }, false],
    ['the call screen is still open, with its end message', () => { act(() => openScreen?.(true)); }, false],
    ['a minimised call dropped, and the bar shows its end message', () => { h.status = 'failed'; h.failure = { kind: 'lost' }; }, false],
    ['the call is connected', () => { h.status = 'in-call'; }, true],
  ])('%s', async (_name, set, inCall) => {
    const view = render(tree());
    await show(view);
    expect(seen).toEqual({ shown: false, inCall: false });
    set();
    await show(view);
    expect(seen).toEqual({ shown: true, inCall });
    h.status = 'idle'; h.failure = null; h.direct = {}; h.opening = null; h.left = null; act(() => openScreen?.(false));
    await show(view);
    expect(seen).toEqual({ shown: false, inCall: false });
    view.unmount();
  });
  it('a provider that goes away during a ring takes the report with it', async () => {
    h.direct = { incoming: { callId: 'c', callerName: 'Ann', answering: false } };
    const view = render(tree());
    await show(view);
    expect(seen.shown).toBe(true);
    await act(async () => { view.rerender(<Probe />); });
    expect(seen.shown).toBe(false);
  });
});
