/**
 * P1830: each marked screen is really wired to the detector. Every button is measured below the visible
 * area, so a screen reports if, and only if, its marker reaches the page and its watch is active. Dropping the
 * marker, the hook or its `active` condition fails the matching case.
 */
import { act, cleanup, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { UseCall } from '@/lib/calls/use-call';
import { fakeCall, fakeCtx, fakeDirect } from './helpers/p1711-call-fakes';

const track = vi.hoisted(() => vi.fn());
vi.mock('@/lib/mixpanel', () => ({ analytics: { track, stopSessionRecording: vi.fn() } }));
const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('@/auth', () => ({ useAuth: () => auth.value }));
vi.mock('@/lib/supabase', () => ({ supabase: {} }));
const svc = vi.hoisted(() => ({ peekMeeting: vi.fn(), askToJoin: vi.fn(), cancelAsk: vi.fn() }));
vi.mock('@/app/data/meeting-service', async (orig) => ({ ...(await orig<object>()), ...svc }));
const ctx = vi.hoisted(() => ({ value: null as unknown }));
vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => ctx.value as CallContextValue | null }));
vi.mock('@/app/data/chat-calls', async (orig) => ({ ...(await orig<object>()), callOffered: () => Promise.resolve(true) }));
vi.mock('@/lib/device/is-ios', () => ({ isIOSDevice: () => false }));
const chatState = vi.hoisted(() => ({ subscribe: () => () => {} }));
vi.mock('@/app/pages/chat/chat-state', async (orig) => ({ ...(await orig<object>()), useChat: () => chatState }));
vi.mock('@/app/components/layout/focus-header', () => ({ FocusHeader: () => null }));
vi.mock('@/app/pages/meeting/GuestWaitingScreen', () => ({ GuestWaitingScreen: () => <button type="button">Cancel</button> }));

import { MeetingLinkPage } from '@/app/pages/meeting/MeetingLinkPage';
import { IncomingCall } from '@/app/components/calls/IncomingCall';
import { CallControls } from '@/app/components/calls/CallControls';
import { CallControl } from '@/app/pages/chat/call/CallControl';
import { resetOfferReads } from '@/app/pages/chat/call/call-offer-reads';
import type { ChatSummary } from '@/app/data/chat-service';
import { useLiveViewState } from '@/app/pages/use-live-practice-action-watch';
import { CONFIRM_MS, OFFSCREEN_EVENT, POLL_MS, resetOffscreenReportsForTest } from '@/lib/offscreen-action-detector';

const CODE = 'A'.repeat(22);

beforeEach(() => {
  vi.useFakeTimers();
  track.mockClear();
  resetOffscreenReportsForTest();
  resetOfferReads();
  ctx.value = null;
  auth.value = { user: { id: 'u1' }, isLoading: false, sessionChecked: true };
  Object.defineProperty(window, 'visualViewport', {
    configurable: true,
    value: { width: 384, height: 643, offsetTop: 0, offsetLeft: 0, addEventListener: vi.fn(), removeEventListener: vi.fn() },
  });
  // 651-699 px: the measured S22 case, under a 643 px visible area.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({ top: 651, bottom: 699, left: 16, right: 368, width: 352, height: 48, x: 16, y: 651, toJSON: () => ({}) } as DOMRect);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

// Two steps: React applies a resolved read when the first `act` ends, and only then does the watch start.
const settle = async () => {
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  await act(async () => { await vi.advanceTimersByTimeAsync(CONFIRM_MS + 3 * POLL_MS); });
};
const reports = () => track.mock.calls.filter((c) => c[0] === OFFSCREEN_EVENT).map((c) => [c[1].screen, c[1].action, c[1].route]);

function meeting(state?: string) {
  if (state) svc.peekMeeting.mockResolvedValue({ state, conversationId: null, host: { name: 'Ada', avatarUrl: null, avatarColor: null, hasPledged: false } });
  else auth.value = { user: null, isLoading: false, sessionChecked: true };
  render(<MemoryRouter initialEntries={[`/m/${CODE}`]}><Routes><Route path="/m/:code" element={<MeetingLinkPage />} /></Routes></MemoryRouter>);
}

describe('P1830 screens wired to the offscreen detector', () => {
  it.each(['meeting-continue-google', 'meeting-continue-email', 'meeting-continue-guest'])('meeting link, signed out: %s', async (action) => {
    // Only this button is outside; the other one sits inside the visible area.
    vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
      const top = this.getAttribute('data-primary-action') === action ? 651 : 300;
      return { top, bottom: top + 48, left: 16, right: 368, width: 352, height: 48, x: 16, y: top, toJSON: () => ({}) } as DOMRect;
    });
    meeting();
    await settle();
    expect(reports()).toEqual([['meeting-link-signed-out', action, '/m/:code']]);
    expect(JSON.stringify(track.mock.calls)).not.toContain(CODE);
  });

  it('meeting link, may ask: Ask to join', async () => {
    meeting('can_ask');
    await settle();
    expect(reports()).toEqual([['meeting-link', 'ask-to-join', '/m/:code']]);
    expect(JSON.stringify(track.mock.calls)).not.toContain(CODE);
  });

  it('meeting link, waiting: nothing is watched', async () => {
    meeting('waiting');
    await settle();
    expect(screen.getByText('Cancel')).toBeTruthy();
    expect(reports()).toEqual([]);
  });

  it('incoming call: Accept', async () => {
    ctx.value = fakeCtx({ direct: fakeDirect({ incoming: { callId: 'call1', conversationId: 'c1', video: false, callerName: 'Alex', callerAvatarUrl: null, noticeOnly: false, answering: false, micBlocked: false } }) });
    render(<IncomingCall />);
    await settle();
    expect(reports()).toEqual([['call-incoming', 'accept-call', 'call-overlay']]);
  });

  it('in a call: Leave', async () => {
    render(<CallControls model={{ mode: 'connected', direct: false } as never} ctx={fakeCtx({ call: fakeCall({ status: 'in-call' } as Partial<UseCall>) })} chatOpen={false} chatDot={false} transcribe={null} onChat={vi.fn()} onEnd={vi.fn()} />);
    await settle();
    expect(reports()).toEqual([['call-in-call', 'leave', 'call-overlay']]);
  });

  it.each([
    ['the Call button', {}, [['chat-call-control', 'call-control', '/chats/*']]],
    ['Return to call is not watched', { conversationId: 'c1', call: fakeCall({ status: 'in-call' } as Partial<UseCall>) }, []],
  ])('chat header: %s', async (_name, over, expected) => {
    ctx.value = fakeCtx(over);
    render(<CallControl chat={{ conversationId: 'c1', kind: 'dm', other: { name: 'Alex' } } as ChatSummary} />);
    await settle();
    expect(reports()).toEqual(expected);
  });

  it('/live: start and waiting report under their own names; the live view is not watched', async () => {
    const button = document.createElement('button');
    button.setAttribute('data-primary-action', 'new-session');
    document.body.appendChild(button);
    const { result } = renderHook(() => useLiveViewState(false));
    await settle();
    expect(reports()).toEqual([['live-practice-start', 'new-session', '/live']]);
    act(() => result.current[1]('live'));
    await settle();
    expect(reports()).toHaveLength(1);
    act(() => result.current[1]('waiting'));
    await settle();
    expect(reports().map((r) => r[0])).toEqual(['live-practice-start', 'live-practice-waiting']);
    button.remove();
  });
});
