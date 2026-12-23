/**
 * @file p1892-hours-refused.test.tsx
 * @description P1892: transcription refused for the month's hours, from the server's error to the notice: createRoom, the
 * capture provider and HoursRefusedNotice are real; only the database calls are stand-ins.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  rpc: vi.fn(),
  auth: { user: { id: 'u1' }, sessionChecked: true },
  fetchMyPlan: vi.fn(),
}));
vi.mock('@/lib/supabase', () => {
  const channel = { on: () => channel, subscribe: () => channel, send: vi.fn() };
  const discard = { delete: () => discard, eq: () => discard, select: () => Promise.resolve({ data: [{ id: 'sess-1' }], error: null }) };
  return { supabase: { rpc: h.rpc, from: () => discard, channel: () => channel, removeChannel: vi.fn() } };
});
vi.mock('@/app/data/recording-session', () => ({ mintRecordingSession: vi.fn(async () => ({ id: 'sess-1' })) }));
vi.mock('@/auth', () => ({ useAuth: () => h.auth }));
vi.mock('@/app/data/plan-service', () => ({ fetchMyPlan: () => h.fetchMyPlan() }));

import { createRoom, HoursUsedError } from '@/app/data/transcribe-service';
import { RoomCaptureProvider, useRoomCapture } from '@/app/contexts/room-capture-context';
import { startFailureMessage } from '@/app/contexts/call-auto-transcribe';
import { useStartRoomCapture } from '@/app/components/session/use-start-room-capture';
import { HoursRefusedNotice } from '@/app/components/plans/HoursRefusedNotice';
import { setHoursRefused } from '@/app/components/plans/hours-refused';
import { CALL_SCREEN_ATTR } from '@/app/components/calls/call-screen-layer';

const refuse = (code: string) => h.rpc.mockResolvedValue({ data: null, error: { code, message: 'refused' } });
const NOTICE = 'hours-refused-notice';

beforeEach(() => {
  localStorage.clear();
  h.rpc.mockReset();
  h.fetchMyPlan.mockReset().mockResolvedValue({ plan: 'free', meeting_minutes_limit: 300, meeting_unlimited: false, mirror_unlimited: false });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  act(() => setHoursRefused(null));
  vi.restoreAllMocks();
});

describe('createRoom', () => {
  it.each([['CC006', 'own'], ['CC031', 'host']] as const)('%s is the hours used up (%s), asked once', async (code, who) => {
    refuse(code);
    const error = await createRoom('u1', 'Ada', true, {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HoursUsedError);
    expect((error as HoursUsedError).who).toBe(who);
    expect(h.rpc).toHaveBeenCalledTimes(1);
  });
  it('another refusal is an ordinary failure', async () => {
    refuse('42501');
    const error = await createRoom('u1', 'Ada', true, {}).catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(HoursUsedError);
    expect((error as Error).message).toBe('Could not start a room. Please try again.');
  });
});

let ctx: ReturnType<typeof useRoomCapture>;
let fromPage: ReturnType<typeof useStartRoomCapture>;
const onFailed = vi.fn();
function Harness() {
  ctx = useRoomCapture();
  fromPage = useStartRoomCapture('e1', 'Ada', onFailed);
  return null;
}
const app = () => render(
  <MemoryRouter><RoomCaptureProvider><Harness /><HoursRefusedNotice /></RoomCaptureProvider></MemoryRouter>,
);
const start = async () => {
  let result: Awaited<ReturnType<typeof ctx.startCapture>> | undefined;
  await act(async () => { result = await ctx.startCapture({ eventId: null, displayName: 'Ada' }); });
  return result!;
};

describe('a start the server refuses for the hours', () => {
  it('own: the notice with the limit and Usage; OK dismisses it', async () => {
    refuse('CC006');
    app();
    expect(screen.queryByTestId(NOTICE)).toBeNull();
    expect(await start()).toEqual({ started: false, reason: 'hours' });
    expect(screen.getByTestId(NOTICE).textContent).toContain("You've used this month's 5 hours of meetings.");
    expect(screen.getByRole('link', { name: 'See usage' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    expect(screen.queryByTestId(NOTICE)).toBeNull();
  });

  it("the host's: says so, with no link", async () => {
    refuse('CC031');
    app();
    expect(await start()).toEqual({ started: false, reason: 'hours' });
    expect(screen.getByTestId(NOTICE).textContent).toBe("The host has used this month's meeting hours.OK");
    expect(screen.queryByRole('link')).toBeNull();
  });

  it('following See usage closes the notice', async () => {
    refuse('CC006');
    app();
    await start();
    fireEvent.click(screen.getByRole('link', { name: 'See usage' }));
    expect(screen.queryByTestId(NOTICE)).toBeNull();
  });

  it('is drawn inside an open call screen, so it is not hidden behind it', async () => {
    const screenEl = document.createElement('div');
    screenEl.setAttribute(CALL_SCREEN_ATTR, '');
    document.body.appendChild(screenEl);
    try {
      refuse('CC031');
      app();
      await start();
      expect(screenEl.contains(screen.getByTestId(NOTICE))).toBe(true);
    } finally {
      act(() => setHoursRefused(null));
      screenEl.remove();
    }
  });

  it('the next start takes the notice away', async () => {
    refuse('CC006');
    app();
    await start();
    expect(screen.getByTestId(NOTICE)).toBeTruthy();
    refuse('42501');
    expect(await start()).toEqual({ started: false, reason: 'join' });
    expect(screen.queryByTestId(NOTICE)).toBeNull();
  });

  it('is never shown to the next person signed in here', async () => {
    refuse('CC006');
    const view = app();
    await start();
    expect(screen.getByTestId(NOTICE)).toBeTruthy();
    const before = h.auth;
    h.auth = { ...before, user: { id: 'u2' } };
    try {
      view.rerender(<MemoryRouter><HoursRefusedNotice /></MemoryRouter>);
      expect(screen.queryByTestId(NOTICE)).toBeNull();
    } finally { h.auth = before; }
  });

  it('the page that started it adds no "could not start" of its own; any other failure still does', async () => {
    refuse('CC006');
    app();
    onFailed.mockReset();
    await act(async () => { fromPage.start(); });
    expect(screen.getByTestId(NOTICE)).toBeTruthy();
    expect(onFailed).not.toHaveBeenCalled();
    refuse('42501');
    await act(async () => { fromPage.start(); });
    expect(onFailed).toHaveBeenCalledTimes(1);
  });

  it('the call says nothing of its own either', () => {
    expect(startFailureMessage(false, 'hours')).toBeNull();
    expect(startFailureMessage(true, 'hours')).toBeNull();
    expect(startFailureMessage(false, 'join')).toBe('Could not start transcribing. Please try again.');
  });
});
