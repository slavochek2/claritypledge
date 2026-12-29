/**
 * @file p1852-meeting-first.test.tsx
 * @description P1852: the Chats header (search, +, Meeting), the empty screen's New meeting opening the same dialog,
 * which of the two is filled, and "Schedule in calendar": one meeting, three calendar links without a time, one Copy link.
 */
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  createMeeting: vi.fn(),
  refresh: vi.fn(),
  start: vi.fn(),
  chat: { chats: [] as unknown[], status: 'ready', userId: 'me' },
  user: { name: 'Ada Example' } as { name: string } | null,
}));
vi.mock('@/app/data/meeting-service', () => ({ createMeeting: h.createMeeting, meetingUrl: (c: string) => `https://x.test/m/${c}` }));
vi.mock('@/app/contexts/call-context', () => ({ useRoomCall: () => ({ start: h.start }) }));
vi.mock('@/app/pages/chat/chat-state', () => ({ useChat: () => ({ ...h.chat, refresh: h.refresh }) }));
vi.mock('@/app/pages/chat/chat-hooks', async (orig) => ({ ...(await orig<object>()), useChatNavigate: () => vi.fn() }));
vi.mock('@/app/pages/chat/use-clarify-chat', () => ({ useClarifyChat: () => vi.fn() }));
vi.mock('@/app/pages/chat/call/ChatListCallMark', () => ({ ChatListCallMark: () => null }));
vi.mock('@/app/pages/chat/ChatRowMenu', () => ({ ChatRowMenu: () => null }));
vi.mock('@/app/pages/chat/ChatListSearch', () => ({ ChatListSearch: () => <div data-testid="results" /> }));
vi.mock('@/app/pages/chat/NewMessageDialog', () => ({ NewMessageDialog: () => <div data-testid="new-message" /> }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: h.user, session: null }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { ChatList } from '@/app/pages/chat/ChatList';
import { getGoogleCalendarUrl, getOffice365Url, getOutlookUrl } from '@/app/prototypes/events/utils';

const summary = (id: string, kind: string) => ({
  conversationId: id, kind, title: null, unreadCount: 0, manualUnread: false, lastMessage: null, archived: false, pinned: false,
  other: kind === 'dm' ? { id: 'p2', name: 'Test Person' } : null,
});
const MIRROR = summary('m', 'mirror');
const DM = summary('d', 'dm');

const renderList = (chats: unknown[], status = 'ready') => {
  h.chat.chats = chats;
  h.chat.status = status;
  return render(<MemoryRouter><ChatList activeId={null} /></MemoryRouter>);
};
const headerButton = () => screen.getByRole('button', { name: 'Meeting' });
const filled = (el: HTMLElement) => /(^|\s)bg-blue-600(\s|$)/.test(el.className);

beforeEach(() => {
  vi.clearAllMocks();
  h.user = { name: 'Ada Example' };
  h.createMeeting.mockResolvedValue({ conversationId: 'c1', code: 'CODE' });
  h.refresh.mockResolvedValue(undefined);
});

describe('P1852 the Chats header', () => {
  it('shows search, then +, then a labelled Meeting button; My code is gone', () => {
    renderList([MIRROR, DM]);
    const search = screen.getByRole('searchbox');
    const plus = screen.getByRole('button', { name: 'New message' });
    expect(search.compareDocumentPosition(plus) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(plus.compareDocumentPosition(headerButton()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(headerButton()).toHaveTextContent('Meeting');
    expect(screen.queryByRole('button', { name: 'My code' })).toBeNull();
  });

  it('is filled with chats, outlined on the empty screen, and filled again wherever the empty screen is not shown', () => {
    const withChats = renderList([MIRROR, DM]);
    expect(filled(headerButton())).toBe(true);
    withChats.unmount();

    const loading = renderList([], 'loading');
    expect(filled(headerButton())).toBe(true);
    loading.unmount();

    renderList([MIRROR]);
    expect(screen.getByTestId('chats-empty')).toBeInTheDocument();
    expect(filled(headerButton())).toBe(false);
    expect(screen.getByRole('button', { name: 'New meeting' })).toHaveAttribute('data-variant', 'primary');
    fireEvent.click(screen.getByRole('tab', { name: 'Partners' }));
    expect(filled(headerButton())).toBe(true);
    fireEvent.click(screen.getByRole('tab', { name: 'Inbox' }));
    expect(filled(headerButton())).toBe(false);
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'a' } });
    expect(filled(headerButton())).toBe(true);
  });

  it('the header and the empty screen open the same one dialog', async () => {
    renderList([MIRROR]);
    for (const name of ['Meeting', 'New meeting']) {
      await userEvent.click(screen.getByRole('button', { name }));
      expect(await screen.findAllByTestId('new-meeting-choice')).toHaveLength(1);
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.queryByTestId('new-meeting-choice')).toBeNull());
    }
  });
});

describe('P1852 focus when a meeting dialog closes', () => {
  it('goes back to whichever button opened it', async () => {
    renderList([MIRROR]);
    for (const name of ['Meeting', 'New meeting']) {
      await userEvent.click(screen.getByRole('button', { name }));
      await screen.findByTestId('new-meeting-choice');
      await userEvent.keyboard('{Escape}');
      await waitFor(() => expect(screen.getByRole('button', { name })).toHaveFocus());
    }
  });

  it('goes to the header button when the new chat has replaced the empty screen', async () => {
    const view = renderList([MIRROR]);
    await userEvent.click(screen.getByRole('button', { name: 'New meeting' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Schedule in calendar' }));
    await screen.findByTestId('meeting-joining-info');
    h.chat.chats = [MIRROR, DM];
    view.rerender(<MemoryRouter><ChatList activeId={null} /></MemoryRouter>);
    expect(screen.queryByTestId('chats-empty')).toBeNull();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(headerButton()).toHaveFocus());
  });
});

describe('P1852 Schedule in calendar', () => {
  const schedule = async (typed = '') => {
    renderList([MIRROR]);
    await userEvent.click(headerButton());
    const dialog = await screen.findByTestId('new-meeting-choice');
    if (typed) await userEvent.type(within(dialog).getByRole('textbox', { name: 'Meeting name (optional)' }), typed);
    const rows = within(dialog).getAllByRole('button').map((b) => b.textContent?.trim()).filter((t) => t && t !== 'Close');
    expect(rows).toEqual(['Create a meeting for later', 'Start an instant meeting', 'Schedule in calendar']);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Schedule in calendar' }));
    return screen.findByTestId('meeting-joining-info');
  };

  it('creates one meeting, starts no call, and offers three calendars and one Copy link', async () => {
    const info = await schedule();
    expect(h.createMeeting).toHaveBeenCalledTimes(1);
    expect(h.start).not.toHaveBeenCalled();
    expect(within(info).getAllByRole('link').map((a) => a.textContent?.trim())).toEqual(['Google Calendar', 'Outlook.com', 'Microsoft 365']);
    expect(within(info).getAllByRole('button', { name: 'Copy link' })).toHaveLength(1);
    for (const a of within(info).getAllByRole('link')) {
      const p = new URL(a.getAttribute('href')!).searchParams;
      expect(a).toHaveAttribute('target', '_blank');
      expect(p.get('text') ?? p.get('subject')).toBe("Ada Example's meeting");
      expect(p.get('location')).toBe('https://x.test/m/CODE');
      expect(p.get('details') ?? p.get('body')).toContain('https://x.test/m/CODE');
      for (const time of ['dates', 'startdt', 'enddt']) expect(p.has(time)).toBe(false);
      a.addEventListener('click', (e) => e.preventDefault());
      await userEvent.click(a);
    }
    expect(h.createMeeting).toHaveBeenCalledTimes(1); // every action on the screen reuses the one meeting
  });

  it('P1947: a typed name is the title in all three calendars, and the meeting is made with it', async () => {
    const info = await schedule('  Product demo ');
    expect(h.createMeeting).toHaveBeenCalledWith('  Product demo '); // the service trims it
    for (const a of within(info).getAllByRole('link')) {
      const p = new URL(a.getAttribute('href')!).searchParams;
      expect(p.get('text') ?? p.get('subject')).toBe('Product demo');
    }
  });

  it('keeps the calendars on screen when the new chat removes the empty state behind them', async () => {
    h.refresh.mockImplementation(async () => void (h.chat.chats = [MIRROR, summary('c1', 'circle')]));
    const info = await schedule();
    expect(info).toBeInTheDocument();
    expect(within(info).getAllByRole('link')).toHaveLength(3);
  });

  it('"for later" shows no calendars', async () => {
    renderList([MIRROR]);
    await userEvent.click(headerButton());
    await userEvent.click(await screen.findByRole('button', { name: 'Create a meeting for later' }));
    expect(within(await screen.findByTestId('meeting-joining-info')).queryAllByRole('link')).toHaveLength(0);
  });

  it('without a profile name the title is plain "Meeting"', async () => {
    h.user = null;
    const info = await schedule();
    expect(new URL(within(info).getByRole('link', { name: 'Google Calendar' }).getAttribute('href')!).searchParams.get('text')).toBe('Meeting');
  });
});

describe('P1852 calendar links: the events keep their time', () => {
  it('an event with dates still carries them', () => {
    const event = { id: 'e', slug: 's', title: 'T', description: 'D', location: 'L', startDate: new Date('2030-01-02T03:00:00Z'), endDate: new Date('2030-01-02T04:00:00Z') };
    expect(new URL(getGoogleCalendarUrl(event)).searchParams.get('dates')).toBe('20300102T030000Z/20300102T040000Z');
    for (const url of [getOutlookUrl(event), getOffice365Url(event)]) {
      expect(url).not.toContain('+'); // spaces as %20, which every Outlook reads as a space
      const p = new URL(url).searchParams;
      expect([p.get('startdt'), p.get('enddt')]).toEqual(['2030-01-02T03:00:00.000Z', '2030-01-02T04:00:00.000Z']);
      expect(p.get('location')).toBe('L');
    }
  });
});
