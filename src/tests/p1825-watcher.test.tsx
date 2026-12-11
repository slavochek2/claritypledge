/**
 * @file p1825-watcher.test.tsx
 * @description P1825 §3/§5: the always-mounted waiting watcher (who is read, and when) and the floating window's waiting chip.
 * The call context is a fake; the waiting list and the host re-check are the real code over a mocked meeting service.
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { CallContextValue } from '@/app/contexts/call-context';

const h = vi.hoisted(() => ({
  ctx: { value: null as unknown },
  svc: { getMeetingInfo: vi.fn(), getWaiting: vi.fn(), letIn: vi.fn(), letInAll: vi.fn(), declineAsk: vi.fn() },
}));
vi.mock('@/app/data/meeting-service', () => ({ ...h.svc, meetingUrl: (c: string) => `https://x.test/m/${c}`, sendMeetingInvite: vi.fn(), makeNewMeetingLink: vi.fn() }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));

import { openFloatingWindow, setFloatingWindowOpen } from '@/app/components/calls/floating-window-store';
import { consumePeopleOpen, peekPeopleOpen, requestPeopleOpen, subscribePeopleOpen } from '@/app/components/calls/call-people-intent';
import { FloatingCallView } from '@/app/components/calls/CallFloatingWindow';
import { CallFloatingWindowHost } from '@/app/components/calls/CallFloatingWindowHost';
import { WaitingChip } from '@/app/components/calls/WaitingChip';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { MeetingWaitingWatcher } from '@/app/pages/chat/meeting/MeetingWaitingWatcher';
import { WAITING_POLL_MS, resetMeetingWaitingStore, takeUnannounced } from '@/app/pages/chat/meeting/meeting-waiting-store';
import { HOST_RECHECK_MS, setHostCall, useHostWaiting } from '@/app/pages/chat/meeting/use-host-waiting';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

const DANA = { profileId: 'p1', name: 'Dana', avatarUrl: null, avatarColor: null, hasPledged: false, requestedAt: '2026-12-11T10:00:00Z' };
const circle = { conversationId: 'c1', kind: 'circle', title: 'Meeting', unreadCount: 0, other: null } as unknown as ChatSummary;
const group = { conversationId: 'c1', kind: 'group', org: { name: 'Book club' }, unreadCount: 0 } as unknown as ChatSummary;

const live = (status: 'in-call' | 'reconnecting' | 'connecting' = 'in-call', setScreenOpen = vi.fn()) =>
  fakeCtx({ conversationId: 'c1', setScreenOpen, call: fakeCall({ status: status as never, tiles: [] }) });

/** What a host sees: the chip fed by the shared list, exactly as the call's own chip reads it. */
function Probe() {
  const { count, isHost } = useHostWaiting();
  return <div data-testid="probe" data-host={String(isHost)}><WaitingChip count={count} onClick={() => {}} /></div>;
}
const tree = (chat: ChatSummary, extra: React.ReactNode = null) => (
  <ChatContext.Provider value={{ chats: [chat], goToChat: vi.fn(), refresh: vi.fn() } as unknown as ChatContextValue}>
    <MeetingWaitingWatcher />
    <Probe />
    {extra}
  </ChatContext.Provider>
);
const setVisibility = (state: DocumentVisibilityState) => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
};
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const mount = async (ui: React.ReactNode) => {
  render(ui);
  await act(async () => {});
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  h.ctx.value = live();
  h.svc.getMeetingInfo.mockResolvedValue({ code: 'CODE', isHost: true, members: 2, cap: 8 });
  h.svc.getWaiting.mockResolvedValue([]);
  setVisibility('visible');
});
afterEach(() => {
  cleanup();
  setFloatingWindowOpen(false);
  vi.useRealTimers();
  setVisibility('visible');
  setHostCall(null);
  resetMeetingWaitingStore();
  consumePeopleOpen();
});

describe('P1825 watcher polling', () => {
  it('the host of a live meeting call with the tab visible reads the waiting list, then again every poll', async () => {
    await mount(tree(circle));
    expect(h.svc.getWaiting).toHaveBeenCalledTimes(1);
    expect(h.svc.getWaiting).toHaveBeenCalledWith('c1');
    await advance(WAITING_POLL_MS);
    expect(h.svc.getWaiting).toHaveBeenCalledTimes(2);
  });

  it('a hidden tab with no floating window stops reading', async () => {
    await mount(tree(circle));
    setVisibility('hidden');
    const before = h.svc.getWaiting.mock.calls.length;
    await advance(WAITING_POLL_MS * 2);
    expect(h.svc.getWaiting.mock.calls.length).toBe(before);
  });

  it('a hidden tab with the floating window open keeps reading every poll', async () => {
    await mount(tree(circle));
    setVisibility('hidden');
    act(() => setFloatingWindowOpen(true));
    const before = h.svc.getWaiting.mock.calls.length;
    await advance(WAITING_POLL_MS * 2);
    expect(h.svc.getWaiting.mock.calls.length).toBeGreaterThanOrEqual(before + 2);
  });

  it('a call that goes live in a hidden tab with no floating window reads no meeting info until the tab is shown', async () => {
    h.ctx.value = live('connecting');
    const view = render(tree(circle));
    await act(async () => {});
    setVisibility('hidden');
    h.ctx.value = live('in-call');
    view.rerender(tree(circle));
    await advance(WAITING_POLL_MS);
    expect(h.svc.getMeetingInfo).not.toHaveBeenCalled();
    expect(h.svc.getWaiting).not.toHaveBeenCalled();
    setVisibility('visible');
    await act(async () => {});
    expect(h.svc.getMeetingInfo).toHaveBeenCalledWith('c1');
    expect(h.svc.getWaiting).toHaveBeenCalledWith('c1');
  });

  it.each([
    ['not the host', () => h.svc.getMeetingInfo.mockResolvedValue({ code: 'CODE', isHost: false, members: 2, cap: 8 }), circle],
    ['not a meeting chat', () => {}, group],
    ['the call is not live', () => { h.ctx.value = live('connecting'); }, circle],
  ])('%s: the waiting list is never read and no chip shows', async (_n, setup, chat) => {
    setup();
    h.svc.getWaiting.mockResolvedValue([DANA]);
    await mount(tree(chat as ChatSummary));
    await advance(WAITING_POLL_MS * 2);
    expect(h.svc.getWaiting).not.toHaveBeenCalled();
    expect(screen.getByTestId('probe').getAttribute('data-host')).toBe('false');
    expect(screen.queryByTestId('meeting-waiting-chip')).toBeNull();
  });

  it('a member who becomes host (the host left) sees the waiting person without a reload', async () => {
    h.svc.getMeetingInfo.mockResolvedValue({ code: 'CODE', isHost: false, members: 2, cap: 8 });
    h.svc.getWaiting.mockResolvedValue([DANA]);
    await mount(tree(circle));
    expect(h.svc.getWaiting).not.toHaveBeenCalled();
    expect(screen.queryByTestId('meeting-waiting-chip')).toBeNull();
    h.svc.getMeetingInfo.mockResolvedValue({ code: 'CODE', isHost: true, members: 2, cap: 8 });
    await advance(HOST_RECHECK_MS);
    expect(h.svc.getWaiting).toHaveBeenCalledWith('c1');
    expect(screen.getByRole('button', { name: '1 guest waiting' })).toBeTruthy();
  });
});

describe('P1825 when the hosted call ends', () => {
  const endCall = async (view: ReturnType<typeof render>) => {
    h.ctx.value = live('connecting');
    view.rerender(tree(circle));
    await act(async () => {});
  };

  it('the meeting\'s list and announced people are forgotten, so a stale knock never pops up in the next call', async () => {
    h.svc.getWaiting.mockResolvedValue([DANA]);
    const view = render(tree(circle));
    await act(async () => {});
    expect(screen.getByRole('button', { name: '1 guest waiting' })).toBeTruthy();
    await endCall(view);
    expect(takeUnannounced('c1')).toEqual([]); // the entry is gone, not merely hidden
  });

  it('a pause for a hidden tab keeps the list, so a knock read while away still gets its popup on return', async () => {
    h.svc.getWaiting.mockResolvedValue([DANA]);
    await mount(tree(circle));
    setVisibility('hidden');
    await advance(WAITING_POLL_MS);
    expect(takeUnannounced('c1').map((p) => p.profileId)).toEqual(['p1']);
  });

  it('a People-open request no call screen took does not survive into a later call', async () => {
    const view = render(tree(circle));
    await act(async () => {});
    requestPeopleOpen();
    await endCall(view);
    expect(peekPeopleOpen()).toBe(false);
  });

  it('a People-open request survives a hidden-tab pause', async () => {
    await mount(tree(circle));
    requestPeopleOpen();
    setVisibility('hidden');
    await advance(WAITING_POLL_MS);
    expect(peekPeopleOpen()).toBe(true);
  });
});

describe('P1825 floating window chip', () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'mediaSession');
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).documentPictureInPicture;
    if (original) Object.defineProperty(navigator, 'mediaSession', original);
    else delete (navigator as unknown as Record<string, unknown>).mediaSession;
  });

  it('shows "1 guest waiting" to the host and pressing it calls onOpenPeople', () => {
    const onOpenPeople = vi.fn();
    render(<FloatingCallView call={fakeCall({ status: 'in-call', tiles: [] })} onEnd={vi.fn()} shown={null} waiting={1} onOpenPeople={onOpenPeople} />);
    const chip = screen.getByRole('button', { name: '1 guest waiting' });
    expect(chip.textContent).toContain('1 guest waiting');
    fireEvent.click(chip);
    expect(onOpenPeople).toHaveBeenCalledTimes(1);
  });

  it('in the real window (host mounted), the chip press leaves a People-open request and shows the call screen', async () => {
    const setScreenOpen = vi.fn();
    h.ctx.value = live('in-call', setScreenOpen);
    h.svc.getWaiting.mockResolvedValue([DANA]);
    const win = { document: document.implementation.createHTMLDocument('pip'), focus: vi.fn(), close: vi.fn(), addEventListener: vi.fn() };
    (window as unknown as Record<string, unknown>).documentPictureInPicture = { window: null, requestWindow: vi.fn().mockResolvedValue(win) };
    Object.defineProperty(navigator, 'mediaSession', { value: { setActionHandler: vi.fn() }, configurable: true });
    vi.useRealTimers(); // the lazy window and its open are real async work
    await mount(tree(circle, <CallFloatingWindowHost />));
    await waitFor(() => expect(screen.getByTestId('meeting-waiting-chip')).toBeTruthy());
    await waitFor(() => expect(h.svc.getWaiting).toHaveBeenCalled());
    await act(async () => { openFloatingWindow(); });
    let chip: Element | null = null;
    await waitFor(() => {
      chip = win.document.body.querySelector('[data-testid="meeting-waiting-chip"]');
      expect(chip).not.toBeNull();
    });
    expect((chip as unknown as Element).textContent).toContain('1 guest waiting');
    const seen = vi.fn();
    const off = subscribePeopleOpen(seen);
    act(() => (chip as unknown as HTMLElement).click()); // the window's document has no view, so fireEvent cannot target it
    off();
    expect(peekPeopleOpen()).toBe(true);
    expect(seen).toHaveBeenCalled();
    expect(setScreenOpen).toHaveBeenCalledWith(true);
  });
});
