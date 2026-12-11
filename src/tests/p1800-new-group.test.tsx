/**
 * @file p1800-new-group.test.tsx
 * @description P1800: the New group row, the picker (Create only once someone is chosen, chips, refused line), the
 * group menu for host and non-host, "In group" rows, and a circle_event system line.
 */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  search: vi.fn(),
  never: vi.fn(),
  members: vi.fn(),
  info: vi.fn(),
  create: vi.fn(),
  eventText: vi.fn(),
  go: vi.fn(() => 'pushed'),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('@/app/data/chat-service', () => ({ searchPeople: h.search }));
vi.mock('@/app/data/contact-code-service', async (orig) => ({ ...(await orig<object>()), findProfileByHandle: vi.fn(async () => null) }));
vi.mock('@/app/data/meeting-people-service', () => ({ getNeverAddedIds: h.never, getMeetingMemberIds: h.members, addMeetingPerson: vi.fn() }));
vi.mock('@/app/data/meeting-service', () => ({
  getMeetingInfo: h.info, leaveMeeting: vi.fn(), makeNewMeetingLink: vi.fn(), sendMeetingInvite: vi.fn(), meetingUrl: (c: string) => `https://x.test/m/${c}`,
}));
vi.mock('@/app/data/group-service', () => ({
  createGroup: h.create, addGroupPeople: vi.fn(), renameGroup: vi.fn(), removeFromGroup: vi.fn(), circleEventText: h.eventText,
  GroupLimitError: class extends Error {},
}));
vi.mock('@/app/data/chat-ui-helpers', () => ({ getChatAuthors: vi.fn(async () => []) }));
vi.mock('@/app/pages/chat/chat-state', () => ({ useChat: () => ({ chats: [{ conversationId: 'g1' }], refresh: vi.fn() }) }));
vi.mock('@/app/pages/chat/chat-hooks', () => ({ useChatNavigate: () => h.go, requestComposerFocus: vi.fn(), useLeaveChat: () => vi.fn() }));
vi.mock('@/auth', () => ({ useAuth: () => ({ session: null }) }));
vi.mock('sonner', () => ({ toast: h.toast }));

import { NewGroupDialog } from '@/app/pages/chat/group/NewGroupDialog';
import { AddGroupPeopleDialog } from '@/app/pages/chat/group/AddGroupPeopleDialog';
import { CircleEventLine } from '@/app/pages/chat/group/CircleEventLine';
import { NewMessageTopRows } from '@/app/pages/chat/new-message-rows';
import { ConversationHeader, type HeaderActions } from '@/app/pages/chat/ConversationHeader';
import type { ChatSummary } from '@/app/data/chat-service';

const person = (id: string, name: string) => ({ id, name, slug: null, avatarUrl: null, avatarColor: null, shared: 'Clarity Night', dmConversationId: null });
const ANA = person('p-ana', 'Ana Test');
const BEN = person('p-ben', 'Ben Test');

beforeEach(() => {
  vi.clearAllMocks();
  h.search.mockResolvedValue([ANA, BEN]);
  h.never.mockResolvedValue([]);
  h.members.mockResolvedValue(['p-ben']);
  h.info.mockResolvedValue({ code: 'C', isHost: true, members: 2, cap: 30 });
  h.create.mockResolvedValue({ conversationId: 'g1', refused: [] });
});

const toPeople = async () => {
  render(<MemoryRouter><NewGroupDialog onClose={vi.fn()} /></MemoryRouter>);
  await userEvent.type(screen.getByLabelText('Group name (optional)'), 'Trip');
  await userEvent.click(screen.getByRole('button', { name: 'Next' }));
};

describe('P1800 New group', () => {
  it('has a New group row above My code', async () => {
    const onNewGroup = vi.fn();
    render(<MemoryRouter><NewMessageTopRows onMyCode={vi.fn()} onInvite={vi.fn()} onNewGroup={onNewGroup} /></MemoryRouter>);
    const rows = screen.getAllByRole('button').map((b) => b.textContent);
    expect(rows.indexOf('New group')).toBeLessThan(rows.indexOf('My code'));
    await userEvent.click(screen.getByRole('button', { name: 'New group' }));
    expect(onNewGroup).toHaveBeenCalled();
  });

  it('Create is absent until someone is chosen; chips add and remove', async () => {
    await toPeople();
    await screen.findByRole('checkbox', { name: 'Ana Test' });
    expect(screen.queryByRole('button', { name: 'Create' })).toBeNull();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Ana Test' }));
    expect(screen.getAllByTestId('group-chip')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Create' })).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Remove Ana Test from the list' }));
    expect(screen.queryByTestId('group-chip')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create' })).toBeNull();
  });

  it('Create sends the name and chosen people in order', async () => {
    await toPeople();
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Ben Test' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Ana Test' }));
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(h.create).toHaveBeenCalledWith('Trip', [{ id: 'p-ben', handle: null }, { id: 'p-ana', handle: null }]));
  });

  it("names refused people in one line and keeps the picker when nothing was created", async () => {
    h.create.mockResolvedValue({ conversationId: null, refused: [{ id: 'p-ana', reason: 'not_allowed' }] });
    await toPeople();
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Ana Test' }));
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    const notes = await screen.findAllByTestId('group-note');
    expect(notes[0]).toHaveTextContent("Ana Test can't be added");
    expect(screen.getAllByTestId('group-chip')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Create' })).toBeTruthy();
  });

  it('an error keeps the chosen people and offers a retry', async () => {
    h.create.mockRejectedValue(new Error('x'));
    await toPeople();
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Ana Test' }));
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect(await screen.findByTestId('group-note')).toHaveTextContent("Couldn't create the group");
    expect(screen.getByRole('button', { name: 'Create' })).not.toBeDisabled();
  });
});

describe('P1800 Add people in a group', () => {
  it('current members show In group and cannot be chosen', async () => {
    render(<MemoryRouter><AddGroupPeopleDialog conversationId="g1" onClose={vi.fn()} /></MemoryRouter>);
    const box = await screen.findByRole('checkbox', { name: 'Ben Test' });
    await waitFor(() => expect(box).toBeDisabled());
    expect(box.closest('label')).toHaveTextContent('In group');
  });
});

const actions = { onBack() {}, onArchive() {}, onMarkUnread() {}, onBlock() {}, onUnblock() {}, onRename() {} } as HeaderActions;
const circle = { conversationId: 'g1', kind: 'circle', title: 'Trip', other: null, org: null, event: null, archived: false } as unknown as ChatSummary;
const openMenu = async () => {
  render(<MemoryRouter><ConversationHeader chat={circle} blocked={false} actions={actions} /></MemoryRouter>);
  await userEvent.click(screen.getByRole('button', { name: 'More' }));
};

describe('P1800 group menu', () => {
  it('the host sees Rename and Add people besides Invite link, Members, Leave group', async () => {
    await openMenu();
    expect(await screen.findByText('Rename')).toBeTruthy();
    for (const t of ['Add people', 'Invite link', 'Members', 'Leave group']) expect(screen.getByText(t)).toBeTruthy();
  });

  it('a non-host sees only Invite link, Members, Leave group', async () => {
    h.info.mockResolvedValue({ code: 'C', isHost: false, members: 2, cap: 30 });
    await openMenu();
    await screen.findByText('Members');
    await waitFor(() => expect(h.info).toHaveBeenCalled());
    expect(screen.queryByText('Rename')).toBeNull();
    expect(screen.queryByText('Add people')).toBeNull();
    expect(screen.getByText('Invite link')).toBeTruthy();
    expect(screen.getByText('Leave group')).toBeTruthy();
  });
});

describe('P1800 system line', () => {
  it('renders the sentence as a centred line, not a message bubble', async () => {
    h.eventText.mockResolvedValue('Ana added Ben');
    render(<ul><CircleEventLine id="m1" body='{"e":"added"}' /></ul>);
    const line = await screen.findByTestId('circle-event-line');
    expect(line).toHaveTextContent('Ana added Ben');
    expect(screen.queryByTestId('message')).toBeNull();
    expect(line.className).toContain('justify-center');
  });
});
