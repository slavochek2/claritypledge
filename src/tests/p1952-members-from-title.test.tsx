/**
 * @file p1952-members-from-title.test.tsx
 * @description P1952: a group or meeting chat's title opens Members, shows the member count, and the host adds
 * people from that list.
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  members: vi.fn(),
  info: vi.fn(),
  add: vi.fn(),
  authors: vi.fn(),
  search: vi.fn(),
  letInAll: vi.fn(),
}));
vi.mock('@/app/data/chat-service', () => ({ searchPeople: h.search, getConversation: vi.fn() }));
vi.mock('@/app/data/contact-code-service', async (orig) => ({ ...(await orig<object>()), findProfileByHandle: vi.fn() }));
vi.mock('@/app/data/meeting-people-service', () => ({ getNeverAddedIds: vi.fn(async () => []), getMeetingMemberIds: h.members, addMeetingPerson: vi.fn() }));
vi.mock('@/app/data/meeting-service', () => ({
  getMeetingInfo: h.info, letInAll: h.letInAll, leaveMeeting: vi.fn(), makeNewMeetingLink: vi.fn(), sendMeetingInvite: vi.fn(), meetingUrl: (c: string) => `https://x.test/m/${c}`,
}));
vi.mock('@/app/data/group-service', () => ({
  addGroupPeople: h.add, removeFromGroup: vi.fn(), getGroupCreator: vi.fn(async () => null), renameGroup: vi.fn(), createGroup: vi.fn(), circleEventTexts: vi.fn(),
  GroupLimitError: class extends Error {},
}));
vi.mock('@/app/data/chat-ui-helpers', () => ({ getChatAuthors: h.authors }));
vi.mock('@/app/pages/chat/chat-state', () => ({ useChat: () => ({ chats: [], refresh: vi.fn() }) }));
vi.mock('@/app/pages/chat/chat-hooks', () => ({ useChatNavigate: () => vi.fn(), requestComposerFocus: vi.fn(), useLeaveChat: () => vi.fn() }));
vi.mock('@/auth', () => ({ useAuth: () => ({ session: { user: { id: 'p-me' } } }) }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));

import { ConversationHeader, type HeaderActions } from '@/app/pages/chat/ConversationHeader';
import { admitEveryone, resetMeetingWaitingStore } from '@/app/pages/chat/meeting/meeting-waiting-store';
import { meetingInfoChanged } from '@/app/pages/chat/meeting/use-meeting-info';
import { MEMBERSHIP_SETTLE_MS, useMembershipLines } from '@/app/pages/chat/group/use-membership-lines';
import type { ChatMessage, ChatSummary } from '@/app/data/chat-service';

const author = (id: string, name: string) => ({ id, name, slug: null, avatarUrl: null, avatarColor: null });
const actions = { onBack() {}, onArchive() {}, onMarkUnread() {}, onBlock() {}, onUnblock() {}, onRename() {} } as HeaderActions;
const circle = (title: string | null, id = 'g1') => ({ conversationId: id, kind: 'circle', title, other: null, org: null, event: null, archived: false }) as unknown as ChatSummary;
const ui = (chat: ChatSummary) => <MemoryRouter><ConversationHeader chat={chat} blocked={false} actions={actions} /></MemoryRouter>;
const info = (members: number, isHost = true) => ({ code: 'C', isHost, members, cap: 100000 });
const titleButton = () => screen.getByTestId('group-title');

beforeEach(() => {
  vi.clearAllMocks();
  h.info.mockResolvedValue(info(2));
  h.members.mockResolvedValue(['p-me', 'p-ben']);
  h.authors.mockResolvedValue([author('p-me', 'Me Test'), author('p-ben', 'Ben Test')]);
  h.search.mockResolvedValue([]);
  h.add.mockResolvedValue([]);
});

describe('P1952: the group title', () => {
  it('is one button, named with the group and its count, that opens Members and gets focus back', async () => {
    render(ui(circle('Trip')));
    await screen.findByText('2 members');
    expect(screen.getByRole('button', { name: /Trip\s*2 members/ })).toBe(titleButton());
    titleButton().focus();
    await userEvent.keyboard('{Enter}');
    expect(await screen.findByTestId('group-members')).toBeInTheDocument();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('group-members')).toBeNull());
    await waitFor(() => expect(titleButton()).toHaveFocus());
    await userEvent.keyboard(' ');
    expect(await screen.findByTestId('group-members')).toBeInTheDocument();
  });

  it('says "1 member" for one', async () => {
    h.info.mockResolvedValue(info(1));
    render(ui(circle('Trip')));
    expect(await screen.findByText('1 member')).toBeInTheDocument();
  });

  it('shows no number when the read fails, and still opens Members', async () => {
    h.info.mockRejectedValue(new Error('no'));
    render(ui(circle('Trip')));
    await waitFor(() => expect(h.info).toHaveBeenCalled());
    expect(screen.queryByText(/member/)).toBeNull();
    await userEvent.click(titleButton());
    expect(await screen.findByTestId('group-members')).toBeInTheDocument();
  });

  it('drops the number when a later read fails, and follows a later change', async () => {
    render(ui(circle('Trip')));
    await screen.findByText('2 members');
    h.info.mockResolvedValue(info(3));
    act(() => meetingInfoChanged('g1'));
    expect(await screen.findByText('3 members')).toBeInTheDocument();
    h.info.mockRejectedValue(new Error('no'));
    act(() => meetingInfoChanged('g1'));
    await waitFor(() => expect(screen.queryByText(/members/)).toBeNull());
  });

  it('never carries one group’s count or list to another', async () => {
    const view = render(ui(circle('Trip', 'g1')));
    await screen.findByText('2 members');
    await userEvent.click(titleButton());
    await screen.findByTestId('group-members');
    h.info.mockReturnValue(new Promise(() => {}));
    h.members.mockReturnValue(new Promise(() => {}));
    view.rerender(ui(circle('Other', 'g2')));
    expect(screen.queryByText('2 members')).toBeNull();
    expect(screen.queryByText('Ben Test')).toBeNull();
  });
});

describe('P1952: Add people in the Members list', () => {
  it('the host opens the Add people box and closing it returns to the list, read again', async () => {
    render(ui(circle('Trip')));
    await userEvent.click(titleButton());
    await screen.findByText('Ben Test');
    h.authors.mockResolvedValue([author('p-me', 'Me Test'), author('p-ben', 'Ben Test'), author('p-ana', 'Ana Test')]);
    await userEvent.click(await screen.findByRole('button', { name: 'Add people' }));
    expect(await screen.findByTestId('add-group-people')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(await screen.findByText('Ana Test')).toBeInTheDocument();
    expect(screen.getByTestId('group-members')).toBeInTheDocument();
    // Keyboard focus is back inside the list, not dropped on the page.
    await waitFor(() => expect(screen.getByTestId('group-members').contains(document.activeElement)).toBe(true));
  });

  it('opened from the menu, closing the list does not send focus to the title', async () => {
    render(ui(circle('Trip')));
    await userEvent.click(screen.getByRole('button', { name: 'More' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Members' }));
    await screen.findByTestId('group-members');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('group-members')).toBeNull());
    await act(() => new Promise((r) => setTimeout(r, 50)));
    expect(titleButton()).not.toHaveFocus();
  });

  it('anyone else sees no Add people', async () => {
    h.info.mockResolvedValue(info(2, false));
    render(ui(circle('Trip')));
    await userEvent.click(titleButton());
    await screen.findByText('Ben Test');
    expect(screen.queryByRole('button', { name: 'Add people' })).toBeNull();
  });
});

describe('P1952: the count follows the host letting someone in', () => {
  it('reads again after an admit', async () => {
    resetMeetingWaitingStore();
    render(ui(circle('Trip')));
    await screen.findByText('2 members');
    h.info.mockResolvedValue(info(3));
    h.letInAll.mockResolvedValue([{ profile: 'p-ana', result: 'ok' }]);
    await act(() => admitEveryone('g1'));
    expect(await screen.findByText('3 members')).toBeInTheDocument();
  });
});

describe('P1952: the count follows the chat’s own lines', () => {
  const line = (id: string, e: string, at: string) => ({ id, systemKind: 'circle_event', body: JSON.stringify({ e }), createdAt: at }) as unknown as ChatMessage;
  function Probe({ messages, ready = true }: { messages: ChatMessage[]; ready?: boolean }) {
    useMembershipLines({ conversationId: 'g1', kind: 'circle' }, false, { status: ready ? 'ready' : 'loading', server: messages });
    return null;
  }
  const wait = () => act(() => new Promise((r) => setTimeout(r, MEMBERSHIP_SETTLE_MS + 50)));

  it('reads once for a batch of new lines; not for old lines, older pages or a rename', async () => {
    const old = line('1', 'added', '2026-01-02T00:00:00Z');
    const view = render(<><Probe messages={[old]} /><MemoryRouter><ConversationHeader chat={circle('Trip')} blocked={false} actions={actions} /></MemoryRouter></>);
    await screen.findByText('2 members');
    await wait();
    expect(h.info).toHaveBeenCalledTimes(1);
    const rerender = (messages: ChatMessage[]) => view.rerender(<><Probe messages={messages} /><MemoryRouter><ConversationHeader chat={circle('Trip')} blocked={false} actions={actions} /></MemoryRouter></>);
    rerender([line('0', 'left', '2026-01-01T00:00:00Z'), old, line('2', 'renamed', '2026-01-03T00:00:00Z')]);
    await wait();
    expect(h.info).toHaveBeenCalledTimes(1);
    h.info.mockResolvedValue(info(4));
    rerender([old, line('3', 'added', '2026-01-04T00:00:00Z'), line('4', 'left', '2026-01-04T00:00:01Z')]);
    expect(await screen.findByText('4 members')).toBeInTheDocument();
    await wait();
    expect(h.info).toHaveBeenCalledTimes(2);
  });

  it('counts a line written just before the newest message but delivered after the load', async () => {
    const msg = (id: string, at: string) => ({ id, systemKind: null, body: 'hi', createdAt: at }) as unknown as ChatMessage;
    const loaded = [msg('a', '2026-01-01T00:00:00Z'), msg('b', '2026-01-05T00:00:00.200Z')];
    const tree = (messages: ChatMessage[]) => <><Probe messages={messages} /><MemoryRouter><ConversationHeader chat={circle('Trip')} blocked={false} actions={actions} /></MemoryRouter></>;
    const view = render(tree(loaded));
    await screen.findByText('2 members');
    h.info.mockResolvedValue(info(3));
    view.rerender(tree([loaded[0] as ChatMessage, line('c', 'added', '2026-01-05T00:00:00.100Z'), loaded[1] as ChatMessage]));
    expect(await screen.findByText('3 members')).toBeInTheDocument();
  });
});
