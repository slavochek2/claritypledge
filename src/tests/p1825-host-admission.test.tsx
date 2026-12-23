/**
 * @file p1825-host-admission.test.tsx
 * @description P1825 §3-§6: what the host sees while guests wait: the chip, the "wants to join" popup (with its chime and its
 * 8 s rule), the People panel's "Waiting to be admitted" section, the meeting call's one-row top bar and the minimised pill.
 * The call context is a fake (helpers/p1711-call-fakes); the waiting list is the real shared store over a mocked service.
 */
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { CallContextValue } from '@/app/contexts/call-context';

const h = vi.hoisted(() => ({
  ctx: { value: null as unknown },
  desktop: { value: true },
  svc: { getMeetingInfo: vi.fn(), getWaiting: vi.fn(), letIn: vi.fn(), letInAll: vi.fn(), declineAsk: vi.fn(), getGuestIds: vi.fn(async () => []) },
  knock: vi.fn(),
}));
vi.mock('@/app/data/meeting-service', () => ({ ...h.svc, meetingUrl: (c: string) => `https://x.test/m/${c}`, sendMeetingInvite: vi.fn(), makeNewMeetingLink: vi.fn() }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));
vi.mock('@/app/hooks/use-media-query', async (importActual) => ({
  ...(await importActual<typeof import('@/app/hooks/use-media-query')>()),
  useMediaQuery: () => h.desktop.value,
}));
vi.mock('@/lib/calls/call-sounds', async (importActual) => ({ ...(await importActual<typeof import('@/lib/calls/call-sounds')>()), playKnockTone: h.knock }));
vi.mock('@/lib/calls/call-notify', () => ({ notifyPermission: () => 'granted', askNotifications: vi.fn() }));
vi.mock('@/app/data/chat-ui-helpers', () => ({ getChatAuthors: async () => [] }));
vi.mock('@/auth', () => ({ useAuth: () => ({ session: null }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/app/pages/chat/ConversationPane', () => ({ ConversationPane: () => <div data-testid="conversation-stand-in" /> }));
vi.mock('@/app/pages/chat/ChatTranscribe', () => ({ ChatTranscribeAction: () => null }));

import { CallBar } from '@/app/components/calls/CallBar';
import { CallScreen } from '@/app/components/calls/CallScreen';
import { consumePeopleOpen, peekPeopleOpen, requestPeopleOpen } from '@/app/components/calls/call-people-intent';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { refreshWaiting, resetMeetingWaitingStore } from '@/app/pages/chat/meeting/meeting-waiting-store';
import { setHostCall } from '@/app/pages/chat/meeting/use-host-waiting';
import { POPUP_MS } from '@/app/pages/chat/meeting/use-waiting-popup';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

const waiter = (id: string, name: string | null) => ({ profileId: id, name, avatarUrl: null, avatarColor: null, hasPledged: false, requestedAt: '2026-12-11T10:00:00Z' });
const DANA = waiter('p1', 'Dana');
const ELI = waiter('p2', 'Eli');
const FAY = waiter('p3', 'Fay');
const remote = { identity: 'o', name: 'Alex', isLocal: false, isSpeaking: false, micMuted: false, video: null };
const circle = { conversationId: 'c1', kind: 'circle', title: 'Meeting', unreadCount: 0, other: null } as unknown as ChatSummary;
const group = { conversationId: 'c1', kind: 'group', org: { name: 'Book club' }, unreadCount: 0 } as unknown as ChatSummary;
const dm = { conversationId: 'c1', kind: 'dm', other: { name: 'Alex' }, unreadCount: 0 } as unknown as ChatSummary;
const goToChat = vi.fn();
const chatTree = (chat: ChatSummary, ui: React.ReactNode) => (
  <ChatContext.Provider value={{ chats: [chat], goToChat, refresh: vi.fn() } as unknown as ChatContextValue}>
    <MemoryRouter initialEntries={['/feed']}>{ui}</MemoryRouter>
  </ChatContext.Provider>
);
const connected = (over: Partial<CallContextValue> = {}) =>
  fakeCtx({ conversationId: 'c1', screenOpen: true, call: fakeCall({ status: 'in-call', tiles: [remote] as never }), ...over });

/** The host of meeting c1 with these people waiting: the shared store, read once (the watcher's job in the app). */
async function seedHost(people: ReturnType<typeof waiter>[]) {
  h.svc.getWaiting.mockResolvedValue(people);
  setHostCall('c1');
  await act(async () => { await refreshWaiting('c1'); });
}
async function showScreen(chat: ChatSummary, ctx: CallContextValue = connected()) {
  h.ctx.value = ctx;
  render(chatTree(chat, <CallScreen />));
  await act(async () => {});
}

beforeEach(() => {
  vi.clearAllMocks();
  h.ctx.value = null;
  h.desktop.value = true;
  h.svc.getMeetingInfo.mockResolvedValue({ code: 'CODE', isHost: true, members: 2, cap: 8 });
  h.svc.getWaiting.mockResolvedValue([]);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  setHostCall(null);
  resetMeetingWaitingStore();
  consumePeopleOpen();
});

describe('P1825 chip', () => {
  it('says "1 guest waiting" and "{n} guests waiting" to the host, and presses open the People panel', async () => {
    await seedHost([DANA]);
    await showScreen(circle);
    expect(screen.getByRole('button', { name: '1 guest waiting' })).toBeTruthy();
    cleanup();
    await seedHost([DANA, ELI]);
    await showScreen(circle);
    const chip = screen.getByRole('button', { name: '2 guests waiting' });
    expect(chip.className).toContain('border-blue-400'); // blue outlined, never green
    fireEvent.click(chip);
    expect(await screen.findByTestId('call-people-panel')).toBeTruthy();
  });

  it('is hidden at 0 waiting', async () => {
    await seedHost([]);
    await showScreen(circle);
    expect(screen.queryByTestId('meeting-waiting-chip')).toBeNull();
  });

  it('is hidden for a member who is not the host', async () => {
    h.svc.getWaiting.mockResolvedValue([DANA]); // the list exists on the server; the watcher never reads or publishes it for a non-host
    await showScreen(circle);
    expect(screen.queryByTestId('meeting-waiting-chip')).toBeNull();
    expect(screen.queryByTestId('meeting-waiting-popup')).toBeNull();
  });
});

describe('P1825 top row', () => {
  // The call's time shows once the call has a start (P1857 D14: on a desktop it stands first in the title).
  const timed = () => connected({ running: new Map([['c1', { startedAt: '2026-12-11T10:00:00.000Z' }]]) as never });
  // P1857 D1 and D14: every kind of call has the one top bar (call-top-row); its minimise and people controls are no longer in columns.
  it('a meeting call renders the one-row bar with the minimise, name, time, people and the host\'s (i)', async () => {
    await showScreen(circle, timed());
    const row = screen.getByTestId('call-top-row');
    for (const id of ['call-minimise', 'call-people', 'call-screen-name', 'call-screen-status']) {
      expect(row.contains(screen.getByTestId(id)), id).toBe(true);
    }
    expect(row.contains(await screen.findByTestId('meeting-details-button'))).toBe(true);
  });

  it.each([['a group call', group], ['a one-on-one call', dm]])('%s has the same one row, name and people included', async (_n, chat) => {
    await showScreen(chat, timed());
    const row = screen.getByTestId('call-top-row');
    for (const id of ['call-minimise', 'call-screen-name', 'call-screen-status', 'call-people']) {
      expect(row.contains(screen.getByTestId(id)), id).toBe(true);
    }
    expect(screen.queryByTestId('call-name-block')).toBeNull();
  });
});

describe('P1825 popup', () => {
  it.each([
    [[DANA], 'Dana wants to join this call', true],
    [[DANA, ELI], 'Dana and 1 other want to join', false],
    [[DANA, ELI, FAY], 'Dana and 2 others want to join', false],
  ])('says the right words for %#', async (people, text, hasAdmit) => {
    await seedHost(people);
    await showScreen(circle);
    const popup = await screen.findByTestId('meeting-waiting-popup');
    expect(within(popup).getByText(text)).toBeTruthy();
    expect(!!within(popup).queryByRole('button', { name: 'Admit' })).toBe(hasAdmit);
    expect(within(popup).getByRole('button', { name: 'View' })).toBeTruthy();
    expect(within(popup).getByRole('button', { name: 'Close' })).toBeTruthy();
    expect(h.knock).toHaveBeenCalledTimes(1); // one chime per popup
  });

  it('a nameless guest reads "Someone wants to join this call"', async () => {
    await seedHost([waiter('p9', null)]);
    await showScreen(circle);
    expect(await screen.findByText('Someone wants to join this call')).toBeTruthy();
  });

  it('Admit lets the person in and closes the popup', async () => {
    h.svc.letIn.mockResolvedValue('ok');
    await seedHost([DANA]);
    await showScreen(circle);
    fireEvent.click(await screen.findByRole('button', { name: 'Admit' }));
    await waitFor(() => expect(screen.queryByTestId('meeting-waiting-popup')).toBeNull());
    expect(h.svc.letIn).toHaveBeenCalledWith('c1', 'p1');
  });

  it('a refused Admit keeps the popup with the line and the 8 second timer stops', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    h.svc.letIn.mockResolvedValue('full');
    await seedHost([DANA]);
    await showScreen(circle);
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Admit' })); });
    // P1892: groups have no size limit; an old server's 'full' reads as a failed update.
    expect(within(screen.getByTestId('meeting-waiting-popup')).getByText("Couldn't update the list. Please try again.")).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(POPUP_MS + 2000); });
    expect(screen.getByTestId('meeting-waiting-popup')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Admit' }).hasAttribute('disabled')).toBe(false); // Admit works again
  });

  it('an Admit still in flight past 8 seconds keeps the popup, and its refusal line then shows', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let answer: (r: string) => void = () => undefined;
    h.svc.letIn.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    await seedHost([DANA]);
    await showScreen(circle);
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Admit' })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(POPUP_MS + 2000); });
    expect(screen.getByTestId('meeting-waiting-popup')).toBeTruthy(); // the timer waits for the answer
    await act(async () => { answer('full'); });
    expect(within(screen.getByTestId('meeting-waiting-popup')).getByText("Couldn't update the list. Please try again.")).toBeTruthy();
  });

  /** Dana's Admit is in flight; Eli knocks and his popup replaces Dana's. Returns the way to answer Dana's Admit. */
  async function eliReplacesDanaMidAdmit() {
    let answer: (r: string) => void = () => undefined;
    h.svc.letIn.mockImplementation(() => new Promise((resolve) => { answer = resolve; }));
    await seedHost([DANA]);
    await showScreen(circle);
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Admit' })); });
    h.svc.getWaiting.mockResolvedValue([DANA, ELI]);
    await act(async () => { await refreshWaiting('c1'); });
    expect(within(screen.getByTestId('meeting-waiting-popup')).getByText('Eli wants to join this call')).toBeTruthy();
    return answer;
  }

  it('a slow Admit for Dana that is refused does not put its line on Eli\'s newer popup', async () => {
    const answer = await eliReplacesDanaMidAdmit();
    await act(async () => { answer('full'); });
    const popup = screen.getByTestId('meeting-waiting-popup');
    expect(within(popup).getByText('Eli wants to join this call')).toBeTruthy();
    expect(within(popup).queryByText('This meeting is full')).toBeNull();
  });

  it('a slow Admit for Dana that succeeds does not close Eli\'s newer popup', async () => {
    const answer = await eliReplacesDanaMidAdmit();
    await act(async () => { answer('ok'); });
    expect(within(screen.getByTestId('meeting-waiting-popup')).getByText('Eli wants to join this call')).toBeTruthy();
  });

  it('a slow Admit for Dana does not pause the 8 second timer of Eli\'s newer popup', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await eliReplacesDanaMidAdmit();
    await act(async () => { await vi.advanceTimersByTimeAsync(POPUP_MS + 100); });
    expect(screen.queryByTestId('meeting-waiting-popup')).toBeNull();
  });

  it('Dana\'s Admit settling mid-way never restarts Eli\'s newer popup timer', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const answer = await eliReplacesDanaMidAdmit(); // Eli's popup appears at T
    await act(async () => { await vi.advanceTimersByTimeAsync(7000); });
    expect(screen.queryByTestId('meeting-waiting-popup')).not.toBeNull();
    await act(async () => { answer('full'); }); // Dana's Admit settles at T+7 s
    await act(async () => { await vi.advanceTimersByTimeAsync(1500); }); // T+8.5 s
    expect(screen.queryByTestId('meeting-waiting-popup')).toBeNull();
  });

  it('Eli leaving the list while Dana\'s Admit is pending closes Eli\'s popup', async () => {
    await eliReplacesDanaMidAdmit();
    h.svc.getWaiting.mockResolvedValue([DANA]);
    await act(async () => { await refreshWaiting('c1'); });
    expect(screen.queryByTestId('meeting-waiting-popup')).toBeNull();
  });

  it('closes when everyone in it has left the list (no 8 second wait), but not while it carries a refusal line', async () => {
    await seedHost([DANA]);
    await showScreen(circle);
    expect(screen.getByTestId('meeting-waiting-popup')).toBeTruthy();
    h.svc.getWaiting.mockResolvedValue([]); // Dana cancelled
    await act(async () => { await refreshWaiting('c1'); });
    expect(screen.queryByTestId('meeting-waiting-popup')).toBeNull();
  });

  it('Dana leaving while Eli knocks in the same read: Eli\'s popup shows and is not closed by Dana\'s pruning', async () => {
    await seedHost([DANA]);
    await showScreen(circle);
    expect(screen.getByText('Dana wants to join this call')).toBeTruthy();
    h.svc.getWaiting.mockResolvedValue([ELI]);
    await act(async () => { await refreshWaiting('c1'); });
    expect(within(screen.getByTestId('meeting-waiting-popup')).getByText('Eli wants to join this call')).toBeTruthy();
  });

  it('when one of two leaves, the popup shrinks to the one still waiting, with Admit, and keeps its original 8 second deadline', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await seedHost([DANA, ELI]);
    await showScreen(circle);
    expect(screen.getByText('Dana and 1 other want to join')).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    h.svc.getWaiting.mockResolvedValue([ELI]); // Dana left
    await act(async () => { await refreshWaiting('c1'); });
    const popup = screen.getByTestId('meeting-waiting-popup');
    expect(within(popup).getByText('Eli wants to join this call')).toBeTruthy();
    expect(within(popup).getByRole('button', { name: 'Admit' })).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(3100); }); // 8.1 s from the first show
    expect(screen.queryByTestId('meeting-waiting-popup')).toBeNull();
  });

  it('a knock read while People is open in a hidden tab still pops up once People is closed and the tab is back', async () => {
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    requestPeopleOpen();
    await seedHost([]);
    await showScreen(circle);
    expect(screen.getByTestId('call-people-panel')).toBeTruthy();
    h.svc.getWaiting.mockResolvedValue([DANA]);
    await act(async () => { await refreshWaiting('c1'); }); // a guest knocks; nobody can see it
    fireEvent.click(screen.getByTestId('call-people-close'));
    await act(async () => {});
    expect(screen.queryByTestId('meeting-waiting-popup')).toBeNull();
    state.mockReturnValue('visible');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(await screen.findByTestId('meeting-waiting-popup')).toBeTruthy();
    state.mockRestore();
  });

  it('a popup with a refusal line stays after its person has left the list', async () => {
    h.svc.letIn.mockResolvedValue('blocked'); // the server declined the ask: Dana is no longer waiting
    await seedHost([DANA]);
    await showScreen(circle);
    fireEvent.click(await screen.findByRole('button', { name: 'Admit' }));
    expect(await within(screen.getByTestId('meeting-waiting-popup')).findByText("Dana can't join")).toBeTruthy();
    h.svc.getWaiting.mockResolvedValue([]);
    await act(async () => { await refreshWaiting('c1'); });
    expect(within(screen.getByTestId('meeting-waiting-popup')).getByText("Dana can't join")).toBeTruthy();
  });

  it('blocked says "{name} can\'t join" and also stays', async () => {
    h.svc.letIn.mockResolvedValue('blocked');
    await seedHost([DANA]);
    await showScreen(circle);
    fireEvent.click(await screen.findByRole('button', { name: 'Admit' }));
    expect(await within(screen.getByTestId('meeting-waiting-popup')).findByText("Dana can't join")).toBeTruthy();
  });

  it('closes by itself after 8 seconds', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await seedHost([DANA]);
    await showScreen(circle);
    expect(screen.getByTestId('meeting-waiting-popup')).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(POPUP_MS + 100); });
    expect(screen.queryByTestId('meeting-waiting-popup')).toBeNull();
  });

  it('View opens the People panel and closes the popup', async () => {
    await seedHost([DANA]);
    await showScreen(circle);
    fireEvent.click(await screen.findByRole('button', { name: 'View' }));
    expect(await screen.findByTestId('call-people-panel')).toBeTruthy();
    expect(screen.queryByTestId('meeting-waiting-popup')).toBeNull();
  });

  it('no popup and no chime while People is open, and those people never pop up later', async () => {
    requestPeopleOpen();
    await seedHost([DANA]);
    await showScreen(circle);
    expect(screen.getByTestId('call-people-panel')).toBeTruthy();
    expect(screen.queryByTestId('meeting-waiting-popup')).toBeNull();
    expect(h.knock).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('call-people-close'));
    await act(async () => {});
    expect(screen.queryByTestId('meeting-waiting-popup')).toBeNull();
  });

  it('no chime in a hidden tab, and the one popup appears on return', async () => {
    const state = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    await seedHost([DANA]);
    await showScreen(circle);
    expect(screen.queryByTestId('meeting-waiting-popup')).toBeNull();
    expect(h.knock).not.toHaveBeenCalled();
    state.mockReturnValue('visible');
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(await screen.findByTestId('meeting-waiting-popup')).toBeTruthy();
    state.mockRestore();
  });
});

describe('P1825 People panel', () => {
  const openPeople = async (people: ReturnType<typeof waiter>[]) => {
    requestPeopleOpen();
    await seedHost(people);
    await showScreen(circle);
    return screen.getByTestId('call-people-panel');
  };

  it('puts "Waiting to be admitted" above the search and "In the meeting" below, with counts', async () => {
    const panel = await openPeople([DANA, ELI]);
    expect(within(panel).getByRole('heading', { name: 'People' })).toBeTruthy(); // no count while the section shows
    const waiting = within(panel).getByRole('heading', { name: 'Waiting to be admitted (2)' });
    const search = within(panel).getByTestId('call-people-search');
    const inMeeting = within(panel).getByRole('heading', { name: 'In the meeting (1)' });
    expect(waiting.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(search.compareDocumentPosition(inMeeting) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.type(search, 'zzz'); // the search never filters the waiting section
    expect(within(panel).getAllByTestId('call-waiting-row')).toHaveLength(2);
  });

  it('each waiter has Admit and a menu holding Deny; Admit all only at two or more', async () => {
    h.svc.letIn.mockResolvedValue('ok');
    h.svc.declineAsk.mockResolvedValue(undefined);
    const panel = await openPeople([DANA, ELI]);
    expect(within(panel).getByRole('button', { name: 'Admit all' })).toBeTruthy();
    expect(within(panel).queryByRole('button', { name: 'Deny' })).toBeNull(); // Deny lives in the menu
    await userEvent.click(within(panel).getByRole('button', { name: 'More options for Dana' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Deny' }));
    await waitFor(() => expect(h.svc.declineAsk).toHaveBeenCalledWith('c1', 'p1'));
    await userEvent.click(await within(panel).findByRole('button', { name: 'Admit' }));
    await waitFor(() => expect(h.svc.letIn).toHaveBeenCalledWith('c1', 'p2'));
  });

  it('Admit all is disabled while one row\'s Admit is in flight', async () => {
    h.svc.letIn.mockReturnValue(new Promise(() => undefined));
    const panel = await openPeople([DANA, ELI]);
    const all = within(panel).getByRole('button', { name: 'Admit all' });
    expect(all.hasAttribute('disabled')).toBe(false);
    await act(async () => { fireEvent.click(within(panel).getAllByRole('button', { name: 'Admit' })[0]!); });
    expect(all.hasAttribute('disabled')).toBe(true);
  });

  it('Admit all sends one batch for everyone waiting', async () => {
    h.svc.letInAll.mockResolvedValue([{ profile: 'p1', result: 'ok' }, { profile: 'p2', result: 'ok' }]);
    const panel = await openPeople([DANA, ELI]);
    await userEvent.click(within(panel).getByRole('button', { name: 'Admit all' }));
    await waitFor(() => expect(h.svc.letInAll).toHaveBeenCalledWith('c1', ['p1', 'p2']));
    expect(h.svc.letIn).not.toHaveBeenCalled();
  });

  it('one waiter has no Admit all', async () => {
    const panel = await openPeople([DANA]);
    expect(within(panel).queryByRole('button', { name: 'Admit all' })).toBeNull();
  });

  it('a refusal stays as a line in the section even when nobody is left waiting', async () => {
    h.svc.letIn.mockResolvedValue('blocked');
    const panel = await openPeople([DANA]);
    await userEvent.click(within(panel).getByRole('button', { name: 'Admit' }));
    expect(await within(panel).findByText("Dana can't join")).toBeTruthy();
    expect(within(panel).getByRole('heading', { name: 'Waiting to be admitted (0)' })).toBeTruthy();
  });

  it('is exactly as today with nobody waiting', async () => {
    const panel = await openPeople([]);
    expect(within(panel).getByRole('heading', { name: 'People (1)' })).toBeTruthy();
    expect(within(panel).queryByTestId('call-waiting-section')).toBeNull();
    expect(within(panel).queryByText(/In the meeting/)).toBeNull();
  });

  it('shows nothing of this to a member who is not the host', async () => {
    requestPeopleOpen();
    h.svc.getWaiting.mockResolvedValue([DANA]);
    await showScreen(circle);
    const panel = screen.getByTestId('call-people-panel');
    expect(within(panel).queryByTestId('call-waiting-section')).toBeNull();
  });
});

describe('P1825 minimised pill', () => {
  const pill = async (people: ReturnType<typeof waiter>[], ctx = connected({ screenOpen: false })) => {
    await seedHost(people);
    h.ctx.value = ctx;
    render(chatTree(circle, <CallBar />));
    return ctx;
  };

  it('shows " · 2 waiting" to the host and pressing it opens the call on People', async () => {
    const ctx = await pill([DANA, ELI]);
    expect(screen.getByTestId('call-bar-waiting').textContent).toBe(' · 2 waiting');
    fireEvent.click(screen.getByTestId('call-bar-return'));
    expect(ctx.setScreenOpen).toHaveBeenCalledWith(true);
    expect(peekPeopleOpen()).toBe(true);
  });

  it('with nobody waiting it opens the call as today', async () => {
    const ctx = await pill([]);
    expect(screen.queryByTestId('call-bar-waiting')).toBeNull();
    fireEvent.click(screen.getByTestId('call-bar-return'));
    expect(ctx.setScreenOpen).toHaveBeenCalledWith(true);
    expect(peekPeopleOpen()).toBe(false);
  });
});
