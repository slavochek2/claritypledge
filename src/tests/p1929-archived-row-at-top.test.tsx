/**
 * @file p1929-archived-row-at-top.test.tsx
 * @description P1929: the Archived row is the first thing in the Inbox and opens the Archived page: its own address with no
 * chat open, or the list's own column beside an open chat. (Its look is layout: e2e/p1929-archived-row-at-top.spec.ts.)
 */
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { createMemoryRouter, RouterProvider, useLocation } from 'react-router-dom';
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
import { archivedChats } from '@/app/pages/chat/archived-chats';
import { ARCHIVED } from '@/app/pages/chat/chat-route';
import { backPlan, chatNav, chatPath, HOME, leavePlan, parseChatRoute, routeLevel } from '@/app/pages/chat/chat-view-model';
import type { ChatSummary } from '@/app/data/chat-mappers';

const dm = (id: string, name: string, extra: object = {}) => ({
  conversationId: id, kind: 'dm', title: null, unreadCount: 0, manualUnread: false, lastMessage: null, archived: false, isPartner: false,
  other: { id: `p-${id}`, name }, ...extra,
});
const mirror = (extra: object = {}) => ({ ...dm('m', ''), kind: 'mirror', title: 'Mira', other: null, ...extra });

/** The list on its real addresses: one mounted list for every /chats address, as ChatHomePage has it. */
const Page = () => <ChatList activeId={parseChatRoute(useLocation().pathname).conversationId} />;
const renderList = (chats: unknown[], at: string = HOME) => {
  h.chat.chats = chats;
  const router = createMemoryRouter([{ path: '/chats/*', element: <Page /> }], { initialEntries: [at] });
  render(<RouterProvider router={router} />);
  return router;
};
const back = () => screen.getByRole('button', { name: 'Back to chats' });
const heading = () => screen.queryByRole('heading', { name: 'Archived' });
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
  it('stands above the first active chat, with the total as plain text', () => {
    renderList([dm('a', 'Ada Active'), dm('z', 'Zed Archived', { archived: true }), dm('y', 'Yan Archived', { archived: true })]);
    expect(inOrder({ active: screen.getByText('Ada Active'), archived: row() })).toEqual(['archived', 'active']);
    expect(row()).toHaveAccessibleName('Archived (2)');
    expect(row()).toHaveTextContent(/^Archived2$/);
    expect(screen.queryByText('Zed Archived')).toBeNull();
  });

  it('is in the Inbox only, and absent while searching or without archived chats', () => {
    renderList([dm('a', 'Ada Active'), dm('z', 'Zed Archived', { archived: true, isPartner: true, unreadCount: 2 })]);
    for (const name of ['Unread', 'Partners', 'Channels']) {
      fireEvent.click(screen.getByRole('tab', { name: new RegExp(name) }));
      expect(screen.queryByRole('button', { name: /^Archived/ })).toBeNull();
    }
    fireEvent.click(screen.getByRole('tab', { name: 'Inbox' }));
    expect(row()).toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'z' } });
    expect(screen.queryByRole('button', { name: /^Archived/ })).toBeNull();
  });

  it('is absent when nothing is archived', () => {
    renderList([dm('a', 'Ada Active')]);
    expect(screen.queryByRole('button', { name: /^Archived/ })).toBeNull();
  });

  it('with only archived chats: the row, then the empty line', () => {
    renderList([dm('z', 'Zed Archived', { archived: true })]);
    expect(inOrder({ empty: screen.getByTestId('tab-empty'), row: row() })).toEqual(['row', 'empty']);
  });

  it('with only an archived mirror: the row, then the empty Chats screen', () => {
    renderList([mirror({ archived: true })]);
    expect(inOrder({ empty: screen.getByTestId('chats-empty'), row: row() })).toEqual(['row', 'empty']);
  });
});

describe('P1929 the Archived page', () => {
  const chats = [dm('a', 'Ada Active'), dm('z', 'Zed Archived', { archived: true }), dm('p', 'Pam Archived', { archived: true, isPartner: true })];

  it('opens at its own address with every archived chat and nothing of the list, and Back returns to the list', async () => {
    const router = renderList(chats);
    fireEvent.click(row());
    await waitFor(() => expect(router.state.location.pathname).toBe(ARCHIVED));
    expect(heading()).toBeInTheDocument();
    const list = within(screen.getByRole('list', { name: 'Archived chats' }));
    expect(list.getByText('Zed Archived')).toBeInTheDocument();
    expect(list.getByText('Pam Archived')).toBeInTheDocument();
    expect(screen.queryByText('Ada Active')).toBeNull();
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('tab')).toBeNull();
    expect(screen.getByText('These chats stay archived when new messages arrive.')).toBeInTheDocument();
    expect(back()).toHaveFocus();
    fireEvent.click(back());
    await waitFor(() => expect(router.state.location.pathname).toBe(HOME));
    expect(screen.getByText('Ada Active')).toBeInTheDocument();
    expect(heading()).toBeNull();
    expect(row()).toHaveFocus();
  });

  it('the phone\'s own Back walks the same way: archived chat, Archived, Chats', async () => {
    const router = renderList(chats);
    fireEvent.click(row());
    await waitFor(() => expect(router.state.location.pathname).toBe(ARCHIVED));
    fireEvent.click(screen.getByText('Zed Archived'));
    await waitFor(() => expect(router.state.location.pathname).toBe(chatPath('z')));
    await act(() => router.navigate(-1));
    expect(router.state.location.pathname).toBe(ARCHIVED);
    expect(heading()).toBeInTheDocument();
    await act(() => router.navigate(-1));
    expect(router.state.location.pathname).toBe(HOME);
    expect(heading()).toBeNull();
  });

  it('beside an open chat it opens and closes in the column, and the chat stays open', () => {
    const router = renderList(chats, chatPath('a'));
    fireEvent.click(row());
    expect(heading()).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(chatPath('a'));
    fireEvent.click(back());
    expect(heading()).toBeNull();
    expect(screen.getByText('Ada Active')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe(chatPath('a'));
  });

  it('stays in the column when a chat is opened from it', async () => {
    const router = renderList(chats, ARCHIVED);
    fireEvent.click(screen.getByText('Zed Archived'));
    await waitFor(() => expect(router.state.location.pathname).toBe(chatPath('z')));
    expect(heading()).toBeInTheDocument();
  });

  it('opened by its address, Back goes to the list; emptied, it says so', async () => {
    const router = renderList([dm('a', 'Ada Active')], ARCHIVED);
    expect(screen.getByText('No archived chats.')).toBeInTheDocument();
    expect(screen.queryByText(/stay archived/)).toBeNull();
    expect(back()).not.toHaveFocus();
    fireEvent.click(back());
    await waitFor(() => expect(router.state.location.pathname).toBe(HOME));
  });

  it('while the chats load it does not claim to be empty', () => {
    h.chat.status = 'loading';
    renderList([], ARCHIVED);
    expect(heading()).toBeInTheDocument();
    expect(screen.queryByText('No archived chats.')).toBeNull();
  });
});

describe('P1929 the Archived address', () => {
  it('is a list, never a conversation', () => {
    expect([ARCHIVED, `${ARCHIVED}/`].map(routeLevel)).toEqual(['list', 'list']);
    expect(parseChatRoute(ARCHIVED).conversationId).toBeNull();
  });
  it('is pushed on the list and popped back to it; cold, it is replaced by the list', () => {
    const plan = chatNav({ pathname: HOME, state: undefined }, ARCHIVED);
    expect(plan).toEqual({ mode: 'push', state: { below: ['list'] } });
    expect(backPlan(ARCHIVED, plan.state)).toEqual({ kind: 'pop', steps: 1 });
    expect(backPlan(ARCHIVED, undefined)).toEqual({ kind: 'replace', to: HOME, state: undefined });
  });
  it('leaving a chat opened from it (mark unread, archive) returns to it, from a thread too', () => {
    const chat = chatNav({ pathname: ARCHIVED, state: { below: ['list'] } }, chatPath('z'));
    expect(leavePlan(chatPath('z'), chat.state)).toEqual({ kind: 'pop', steps: 1 });
    const thread = chatNav({ pathname: chatPath('z'), state: chat.state }, chatPath('z', { rootId: 'r' }));
    expect(leavePlan(chatPath('z', { rootId: 'r' }), thread.state)).toEqual({ kind: 'pop', steps: 2 });
  });
  it('holds every archived chat, newest first, whatever tab it would be in', () => {
    const at = (iso: string) => ({ lastMessage: { createdAt: iso }, archived: true });
    const all = [dm('old', 'Old', at('2026-01-01T00:00:00Z')), dm('a', 'Active'), { ...dm('new', '', at('2026-02-01T00:00:00Z')), kind: 'group', org: { id: 'o', name: 'Org' } }];
    expect(archivedChats(all as unknown as ChatSummary[]).map((c) => c.conversationId)).toEqual(['new', 'old']);
  });
});
