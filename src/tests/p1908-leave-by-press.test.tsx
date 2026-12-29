/**
 * @file p1908-leave-by-press.test.tsx
 * @description P1908: only a pressed Leave tells the server that the host left. The "Are you still there?" countdown leaves the
 * call by itself, perhaps in a hidden tab, so it sends nothing (metered-services rule 3, eighth exception); the sweep sees it.
 * A headset's hang-up (P1949) is a press too.
 */
import { act, render } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ told: vi.fn(async () => true), leaveCall: vi.fn(async () => undefined), countdown: undefined as undefined | (() => Promise<unknown>), headset: undefined as undefined | (() => void) }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'u1' }, session: { user: { id: 'u1' } } }) }));
vi.mock('@/lib/calls/use-call', async (importActual) => ({
  ...(await importActual<typeof import('@/lib/calls/use-call')>()),
  useCall: () => ({ status: 'in-call', failure: null, tiles: [], place: { room: null, session: null, seat: 0 }, moving: null, moveTo: vi.fn(), takenOver: vi.fn(), join: vi.fn(), leave: h.leaveCall, endedByServer: vi.fn() }),
}));
vi.mock('@/app/contexts/use-breakouts', async (importActual) => {
  const actual = await importActual<typeof import('@/app/contexts/use-breakouts')>();
  return {
    ...actual,
    useBreakouts: (...a: Parameters<typeof actual.useBreakouts>) => ({ ...actual.useBreakouts(...a), open: true, seat: 3 }),
    useTellLeft: (leave: () => Promise<void>, _callId: unknown, b: Parameters<typeof actual.useTellLeft>[2]) => actual.useTellLeft(leave, { current: 'call1' }, b),
  };
});
vi.mock('@/app/data/call-breakouts', async (importActual) => ({ ...(await importActual<typeof import('@/app/data/call-breakouts')>()), tellServerLeft: h.told }));
vi.mock('@/app/components/calls/AloneCheckDialog', () => ({ AloneCheckDialog: ({ onLeave }: { onLeave: () => Promise<unknown> }) => { h.countdown = onLeave; return null; } }));
vi.mock('@/app/data/call-recordings', async (importActual) => ({ ...(await importActual<typeof import('@/app/data/call-recordings')>()), getLiveRecording: vi.fn().mockResolvedValue(null) }));
vi.mock('@/app/data/chat-live-transcription', async (importActual) => ({ ...(await importActual<typeof import('@/app/data/chat-live-transcription')>()), getChatLiveTranscription: vi.fn().mockResolvedValue(null) }));
vi.mock('@/lib/store-app-calls', async (importActual) => ({ ...(await importActual<typeof import('@/lib/store-app-calls')>()), onCallEndedBySystem: (cb: () => void) => { h.headset = cb; return () => {}; } }));
vi.mock('@/lib/visible-poll', async (importActual) => ({ ...(await importActual<typeof import('@/lib/visible-poll')>()), startVisiblePoll: () => () => {} }));
vi.mock('@/app/data/chat-calls', async (importActual) => ({
  ...(await importActual<typeof import('@/app/data/chat-calls')>()),
  getMyCalls: vi.fn().mockResolvedValue([]), getRunningCall: vi.fn().mockResolvedValue(null), getCall: vi.fn().mockResolvedValue(null),
}));

import { CallProvider } from '@/app/contexts/call-provider';
import { useRoomCall } from '@/app/contexts/call-context';

let press: undefined | (() => Promise<unknown>);
function Inside() { press = useRoomCall()?.leave; return null; }
beforeEach(() => { h.told.mockClear(); h.leaveCall.mockClear(); h.countdown = undefined; });

it('a countdown nobody answered leaves without telling the server; control: a pressed Leave tells it once', async () => {
  render(<CallProvider><Inside /></CallProvider>);
  await vi.waitFor(() => expect(h.countdown).toBeDefined()); // loaded right after the app opens (P1965)
  await act(async () => { await h.countdown?.(); });
  expect(h.leaveCall).toHaveBeenCalledTimes(1);
  expect(h.told).not.toHaveBeenCalled();
  await act(async () => { await press?.(); });
  expect(h.leaveCall).toHaveBeenCalledTimes(2);
  expect(h.told).toHaveBeenCalledExactlyOnceWith('call1', 3);
});

it("a headset's hang-up is a press: it leaves once and tells the server once", async () => {
  render(<CallProvider><Inside /></CallProvider>);
  await act(async () => { h.headset?.(); });
  expect(h.leaveCall).toHaveBeenCalledTimes(1);
  expect(h.told).toHaveBeenCalledExactlyOnceWith('call1', 3);
});
