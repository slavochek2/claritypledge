/**
 * @file p1929-archived-row-at-top.test.tsx
 * @description P1929: the Archived row is the first thing in the chat list, opens in place, and closing it
 * brings the list back to its top. (Its look and pinning are layout: e2e/p1929-archived-row-at-top.spec.ts.)
 */
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ chat: { chats: [] as unknown[], status: 'ready', userId: 'me' } }));
vi.mock('@/app/pages/chat/chat-state', () => ({ useChat: () => h.chat }));
vi.mock('@/app/pages/chat/use-clarify-chat', () => ({ useClarifyChat: () => vi.fn() }));
vi.mock('@/app/pages/chat/call/ChatListCallMark', () => ({ ChatListCallMark: () => null }));
vi.mock('@/app/pages/chat/ChatRowMenu', () => ({ ChatRowMenu: () => null }));
vi.mock('@/app/pages/chat/ChatListSearch', () => ({ ChatListSearch: () => <div data-testid="results" /> }));
vi.mock('@/app/pages/chat/NewMessageDialog', () => ({ NewMessageDialog: () => null }));
vi.mock('@/app/pages/chat/meeting/NewMeetingDialog', () => ({ NewMeetingDialog: () => null }));

import { ChatList } from '@/app/pages/chat/ChatList';

const dm = (id: string, name: string, extra: object = {}) => ({
  conversationId: id, kind: 'dm', title: null, unreadCount: 0, manualUnread: false, lastMessage: null, archived: false, isPartner: false,
  other: { id: `p-${id}`, name }, ...extra,
});
const mirror = (extra: object = {}) => ({ ...dm('m', ''), kind: 'mirror', title: 'Mira', other: null, ...extra });

const renderList = (chats: unknown[]) => {
  h.chat.chats = chats;
  return render(<MemoryRouter><ChatList activeId={null} /></MemoryRouter>);
};
const row = () => screen.getByRole('button', { name: /^Archived \(\d+\)$/ });
/** The names of the given elements in the order they stand on the page. */
const inOrder = (els: Record<string, HTMLElement>) =>
  Object.entries(els)
    .sort(([, a], [, b]) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    .map(([name]) => name);

beforeEach(() => {
  h.chat.status = 'ready';
});

describe('P1929 the Archived row', () => {
  it('stands above the first active chat, closed, with the total as plain text', () => {
    renderList([dm('a', 'Ada Active'), dm('z', 'Zed Archived', { archived: true }), dm('y', 'Yan Archived', { archived: true })]);
    expect(inOrder({ active: screen.getByText('Ada Active'), archived: row() })).toEqual(['archived', 'active']);
    expect(row()).toHaveAttribute('aria-expanded', 'false');
    expect(row()).toHaveAccessibleName('Archived (2)');
    expect(row()).toHaveTextContent(/^Archived2$/);
    expect(screen.queryByText('Zed Archived')).toBeNull();
  });

  it('opens the archived chats between the row and the active chats, and closes them', () => {
    renderList([dm('a', 'Ada Active'), dm('z', 'Zed Archived', { archived: true })]);
    fireEvent.click(row());
    expect(row()).toHaveAttribute('aria-expanded', 'true');
    const archived = within(screen.getByRole('list', { name: 'Archived chats' })).getByText('Zed Archived');
    expect(inOrder({ active: screen.getByText('Ada Active'), archived, row: row() })).toEqual(['row', 'archived', 'active']);
    fireEvent.click(row());
    expect(screen.queryByText('Zed Archived')).toBeNull();
    expect(screen.getByText('Ada Active')).toBeInTheDocument();
  });

  it('closing it part way down returns the list to its top; opening leaves the scroll alone', () => {
    renderList([dm('a', 'Ada Active'), dm('z', 'Zed Archived', { archived: true })]);
    const scroller = screen.getByTestId('chat-list-scroll');
    scroller.scrollTop = 40;
    fireEvent.click(row());
    expect(scroller.scrollTop).toBe(40);
    scroller.scrollTop = 900;
    fireEvent.click(row());
    expect(scroller.scrollTop).toBe(0);
  });

  it('is absent without archived chats, per tab, and while searching', () => {
    renderList([dm('a', 'Ada Active', { unreadCount: 1 }), dm('z', 'Zed Archived', { archived: true })]);
    expect(row()).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: /Unread/ }));
    expect(screen.queryByRole('button', { name: /^Archived/ })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: 'Inbox' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'z' } });
    expect(screen.queryByRole('button', { name: /^Archived/ })).toBeNull();
  });

  it('stays open, or closed, from tab to tab', () => {
    renderList([dm('a', 'Ada Active'), dm('z', 'Zed Archived', { archived: true, isPartner: true })]);
    fireEvent.click(row());
    fireEvent.click(screen.getByRole('tab', { name: 'Partners' }));
    expect(screen.getByText('Zed Archived')).toBeInTheDocument();
    fireEvent.click(row());
    fireEvent.click(screen.getByRole('tab', { name: 'Inbox' }));
    expect(row()).toHaveAttribute('aria-expanded', 'false');
  });

  it('with only archived chats: the row, then the archived chats once open, then the empty line', () => {
    renderList([dm('z', 'Zed Archived', { archived: true })]);
    expect(inOrder({ empty: screen.getByTestId('tab-empty'), row: row() })).toEqual(['row', 'empty']);
    fireEvent.click(row());
    expect(inOrder({ empty: screen.getByTestId('tab-empty'), row: row(), archived: screen.getByText('Zed Archived') })).toEqual(['row', 'archived', 'empty']);
  });

  it('with only an archived mirror: the row, then the empty Chats screen', () => {
    renderList([mirror({ archived: true })]);
    expect(inOrder({ empty: screen.getByTestId('chats-empty'), row: row() })).toEqual(['row', 'empty']);
  });
});
