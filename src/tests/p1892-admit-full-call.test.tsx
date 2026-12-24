/**
 * @file p1892-admit-full-call.test.tsx
 * @description P1892 D5: Admit while the call has no free place. The person joins the group as always and the host is told
 * the call is full: in the waiting list (the real shared store over a mocked service) and in the call's popup.
 */
import { act, cleanup, fireEvent, render, renderHook, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { CallContextValue } from '@/app/contexts/call-context';

const h = vi.hoisted(() => ({
  ctx: { value: null as unknown },
  svc: { getMeetingInfo: vi.fn(), getWaiting: vi.fn(), letIn: vi.fn(), letInAll: vi.fn(), declineAsk: vi.fn(), getGuestIds: vi.fn(async () => []) },
}));
vi.mock('@/app/data/meeting-service', () => ({ ...h.svc, meetingUrl: (c: string) => `https://x.test/m/${c}`, sendMeetingInvite: vi.fn(), makeNewMeetingLink: vi.fn() }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));
vi.mock('@/app/hooks/use-media-query', async (importActual) => ({
  ...(await importActual<typeof import('@/app/hooks/use-media-query')>()),
  useMediaQuery: () => true,
}));
vi.mock('@/lib/calls/call-sounds', async (importActual) => ({ ...(await importActual<typeof import('@/lib/calls/call-sounds')>()), playKnockTone: vi.fn() }));
vi.mock('@/lib/calls/call-notify', () => ({ notifyPermission: () => 'granted', askNotifications: vi.fn() }));
vi.mock('@/app/data/chat-ui-helpers', () => ({ getChatAuthors: async () => [] }));
vi.mock('@/auth', () => ({ useAuth: () => ({ session: null }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/app/pages/chat/ConversationPane', () => ({ ConversationPane: () => <div /> }));
vi.mock('@/app/pages/chat/ChatTranscribe', () => ({ ChatTranscribeAction: () => null }));

import { CallScreen } from '@/app/components/calls/CallScreen';
import { consumePeopleOpen } from '@/app/components/calls/call-people-intent';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { callIsFull, refreshWaiting, resetMeetingWaitingStore, useMeetingWaiting } from '@/app/pages/chat/meeting/meeting-waiting-store';
import { MeetingWaitingBar } from '@/app/pages/chat/meeting/MeetingWaitingBar';
import { setHostCall } from '@/app/pages/chat/meeting/use-host-waiting';
import { POPUP_MS } from '@/app/pages/chat/meeting/use-waiting-popup';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

const waiter = (id: string, name: string | null) => ({ profileId: id, name, avatarUrl: null, avatarColor: null, hasPledged: false, requestedAt: '2026-12-11T10:00:00Z' });
const DANA = waiter('p1', 'Dana');
const ELI = waiter('p2', 'Eli');
const tiles = (n: number) => Array.from({ length: n }, (_, i) => ({ identity: `t${i}`, name: `P${i}`, isLocal: i === 0, isSpeaking: false, micMuted: false, video: null }));
const inCall = (n: number, over: Partial<CallContextValue> = {}) =>
  fakeCtx({ conversationId: 'c1', screenOpen: true, call: fakeCall({ status: 'in-call', tiles: tiles(n) as never }), ...over });
const running = (n: number) => new Map([['c1', { people: n }]]) as never;
const LINE = 'Dana is in the chat. The call is full.';
const ALL_LINE = 'They are in the chat. The call is full.';

beforeEach(() => {
  vi.clearAllMocks();
  h.ctx.value = null;
  h.svc.getMeetingInfo.mockResolvedValue({ code: 'CODE', isHost: true, members: 2, cap: 8 });
  h.svc.getWaiting.mockResolvedValue([DANA, ELI]);
  h.svc.letIn.mockResolvedValue('ok');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setHostCall(null);
  resetMeetingWaitingStore();
  consumePeopleOpen();
});

describe('callIsFull', () => {
  it('in the call: 14 people are full, 13 are not, whatever the server last counted', () => {
    expect(callIsFull(inCall(14), 'c1')).toBe(true);
    expect(callIsFull(inCall(13), 'c1')).toBe(false);
    expect(callIsFull(inCall(13, { running: running(14) }), 'c1')).toBe(false);
  });
  it('not in the call: the running call\'s count', () => {
    expect(callIsFull(fakeCtx({ running: running(14) }), 'c1')).toBe(true);
    expect(callIsFull(fakeCtx({ running: running(13) }), 'c1')).toBe(false);
    expect(callIsFull(inCall(14, { conversationId: 'c2' }), 'c1')).toBe(false); // in another chat's call
    expect(callIsFull(inCall(14, { conversationId: 'c2', running: running(14) }), 'c1')).toBe(true);
  });
  it('no call, no chat: not full', () => {
    expect(callIsFull(fakeCtx(), 'c1')).toBe(false);
    expect(callIsFull(null, 'c1')).toBe(false);
    expect(callIsFull(inCall(14), null)).toBe(false);
  });
});

async function waitingList(people: number) {
  h.ctx.value = fakeCtx({ running: running(people) });
  const hook = renderHook(() => useMeetingWaiting('c1', false));
  await act(async () => { await refreshWaiting('c1'); });
  return hook.result;
}

describe('the waiting list', () => {
  it('Admit into a full call still admits, and says the person is in the chat', async () => {
    const list = await waitingList(14);
    h.svc.getWaiting.mockResolvedValue([ELI]);
    await act(async () => { await list.current.admit(DANA); });
    expect(h.svc.letIn).toHaveBeenCalledWith('c1', 'p1');
    expect(list.current.people.map((p) => p.profileId)).toEqual(['p2']);
    expect(list.current.notices).toEqual([LINE]);
  });

  it('a nameless guest is "Someone"', async () => {
    const list = await waitingList(14);
    await act(async () => { await list.current.admit(waiter('p1', null)); });
    expect(list.current.notices).toEqual(['Someone is in the chat. The call is full.']);
  });

  it('with a place free, Admit says nothing', async () => {
    const list = await waitingList(13);
    await act(async () => { await list.current.admit(DANA); });
    expect(list.current.notices).toEqual([]);
  });

  it('Admit all says it once for everyone', async () => {
    const list = await waitingList(14);
    h.svc.letInAll.mockResolvedValue([{ profile: 'p1', result: 'ok' }, { profile: 'p2', result: 'ok' }]);
    h.svc.getWaiting.mockResolvedValue([]);
    await act(async () => { await list.current.admitAll(); });
    expect(list.current.notices).toEqual([ALL_LINE]);
  });

  it('Admit all with one refused says both; with nobody admitted it does not claim anyone is in the chat', async () => {
    const list = await waitingList(14);
    h.svc.letInAll.mockResolvedValue([{ profile: 'p1', result: 'ok' }, { profile: 'p2', result: 'blocked' }]);
    h.svc.getWaiting.mockResolvedValue([DANA, ELI]);
    await act(async () => { await list.current.admitAll(); });
    expect(list.current.notices).toEqual([ALL_LINE, "Eli can't join"]);
    await act(async () => { await refreshWaiting('c1'); });
    h.svc.letInAll.mockResolvedValue([{ profile: 'p1', result: 'blocked' }, { profile: 'p2', result: 'blocked' }]);
    await act(async () => { await list.current.admitAll(); });
    expect(list.current.notices).toEqual(["Dana can't join", "Eli can't join"]);
  });
});

async function popup(people: number) {
  h.svc.getWaiting.mockResolvedValue([DANA]);
  setHostCall('c1');
  await act(async () => { await refreshWaiting('c1'); });
  h.ctx.value = inCall(people);
  const circle = { conversationId: 'c1', kind: 'circle', title: 'Meeting', unreadCount: 0, other: null } as unknown as ChatSummary;
  render(
    <ChatContext.Provider value={{ chats: [circle], goToChat: vi.fn(), refresh: vi.fn() } as unknown as ChatContextValue}>
      <MemoryRouter initialEntries={['/feed']}><CallScreen /></MemoryRouter>
    </ChatContext.Provider>,
  );
  await act(async () => {});
  h.svc.getWaiting.mockResolvedValue([]);
  await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Admit' })); });
}

describe('the popup in the call', () => {
  it('into a full call: it stays with the line, past its 8 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await popup(14);
    expect(h.svc.letIn).toHaveBeenCalledWith('c1', 'p1');
    const line = within(screen.getByTestId('meeting-waiting-popup')).getByText(LINE);
    expect(line.className).not.toContain('red'); // the press worked: not drawn as a failure
    await act(async () => { await vi.advanceTimersByTimeAsync(POPUP_MS + 2000); });
    expect(within(screen.getByTestId('meeting-waiting-popup')).getByText(LINE)).toBeTruthy();
  });

  it('with a place free: it closes', async () => {
    await popup(13);
    expect(screen.queryByTestId('meeting-waiting-popup')).toBeNull();
    expect(screen.queryByText(LINE)).toBeNull();
  });
});

describe("the chat's waiting bar, the host not in the call", () => {
  const letIn = async (answer: string) => {
    h.svc.getWaiting.mockResolvedValue([DANA]);
    h.svc.letIn.mockResolvedValue(answer);
    h.ctx.value = fakeCtx({ running: running(14) });
    render(<MemoryRouter><ChatContext.Provider value={{ refresh: vi.fn() } as unknown as ChatContextValue}><MeetingWaitingBar conversationId="c1" /></ChatContext.Provider></MemoryRouter>);
    fireEvent.click(await screen.findByText('1 waiting · Let in'));
    fireEvent.click(screen.getByRole('button', { name: 'Let in' }));
    return screen.findByTestId('waiting-notice');
  };
  it('says the call is full as information, not in red', async () => {
    const line = await letIn('ok');
    expect(line.textContent).toBe(LINE);
    expect(line.className).not.toContain('text-red-700');
  });
  it('a refusal stays red', async () => {
    const line = await letIn('blocked');
    expect(line.textContent).toBe("Dana can't join");
    expect(line.className).toContain('text-red-700');
  });
});
