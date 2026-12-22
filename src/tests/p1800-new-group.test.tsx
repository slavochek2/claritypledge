/**
 * @file p1800-new-group.test.tsx
 * @description P1800: the New group row, the picker (Create only once someone is chosen, chips, refused line), the
 * group menu for host and non-host, "In group" rows, and a circle_event system line.
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  search: vi.fn(),
  never: vi.fn(),
  members: vi.fn(),
  info: vi.fn(),
  create: vi.fn(),
  eventTexts: vi.fn(),
  handle: vi.fn(),
  conv: vi.fn(),
  go: vi.fn(() => 'pushed'),
  chats: { value: [] as unknown[] },
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('@/app/data/chat-service', () => ({ searchPeople: h.search, getConversation: h.conv }));
vi.mock('@/app/data/contact-code-service', async (orig) => ({ ...(await orig<object>()), findProfileByHandle: h.handle }));
vi.mock('@/app/data/meeting-people-service', () => ({ getNeverAddedIds: h.never, getMeetingMemberIds: h.members, addMeetingPerson: vi.fn() }));
vi.mock('@/app/data/meeting-service', () => ({
  getMeetingInfo: h.info, leaveMeeting: vi.fn(), makeNewMeetingLink: vi.fn(), sendMeetingInvite: vi.fn(), meetingUrl: (c: string) => `https://x.test/m/${c}`,
}));
vi.mock('@/app/data/group-service', () => ({
  createGroup: h.create, addGroupPeople: vi.fn(), renameGroup: vi.fn(), removeFromGroup: vi.fn(), circleEventTexts: h.eventTexts,
  GroupLimitError: class extends Error {},
}));
vi.mock('@/app/data/chat-ui-helpers', () => ({ getChatAuthors: vi.fn(async () => []) }));
vi.mock('@/app/pages/chat/chat-state', () => ({ useChat: () => ({ chats: h.chats.value, refresh: vi.fn() }) }));
vi.mock('@/app/pages/chat/chat-hooks', () => ({ useChatNavigate: () => h.go, requestComposerFocus: vi.fn(), useLeaveChat: () => vi.fn() }));
vi.mock('@/auth', () => ({ useAuth: () => ({ session: null }) }));
vi.mock('sonner', () => ({ toast: h.toast }));

import { takeInviteOffer } from '@/app/pages/chat/group/invite-offer';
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
  takeInviteOffer('g1'); // P1837: Create leaves a one-shot invite offer; drain it so it cannot open a sheet in a later test
  h.chats.value = [{ conversationId: 'g1', kind: 'group', other: null }];
  h.search.mockResolvedValue([ANA, BEN]);
  h.never.mockResolvedValue([]);
  h.members.mockResolvedValue(['p-ben']);
  h.info.mockResolvedValue({ code: 'C', isHost: true, members: 2, cap: 30 });
  h.create.mockResolvedValue({ conversationId: 'g1', refused: [] });
  h.handle.mockResolvedValue(null);
  h.conv.mockResolvedValue({ id: 'g1', title: 'Trip' });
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

  it("shows one message, unchecks the refused and keeps the picker when nothing was created", async () => {
    h.create.mockResolvedValue({ conversationId: null, refused: [{ id: 'p-ana', reason: 'not_allowed' }] });
    await toPeople();
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Ana Test' }));
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    const notes = await screen.findAllByTestId('group-note');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toHaveTextContent("Nobody could be added, so the group wasn't created");
    expect(screen.queryByTestId('group-chip')).toBeNull();
    expect(screen.getByRole('checkbox', { name: 'Ana Test' })).not.toBeChecked();
  });

  it('a daily-limit refusal shows the limit line and keeps the people chosen', async () => {
    h.create.mockResolvedValue({ conversationId: null, refused: [{ id: 'p-ana', reason: 'too_many' }] });
    await toPeople();
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Ana Test' }));
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    expect(await screen.findByTestId('group-note')).toHaveTextContent("You've reached today's limit of new chats");
    expect(screen.getByRole('checkbox', { name: 'Ana Test' })).toBeChecked();
  });

  it('nothing created, one refused personally and one held by the limit: both are explained, only the limited one stays', async () => {
    h.create.mockResolvedValue({ conversationId: null, refused: [{ id: 'p-ana', reason: 'not_allowed' }, { id: 'p-ben', reason: 'too_many' }] });
    await toPeople();
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Ana Test' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Ben Test' }));
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    const notes = await screen.findAllByTestId('group-note');
    expect(notes.map((n) => n.textContent).join(' ')).toMatch(/today's limit/);
    expect(notes.map((n) => n.textContent).join(' ')).toMatch(/Ana Test/);
    expect(screen.queryByRole('button', { name: 'Remove Ana Test from the list' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove Ben Test from the list' })).toBeTruthy();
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

describe('P1800 picker lists DM contacts', () => {
  const dm = (id: string | null, name: string) => ({ conversationId: `dm-${name}`, kind: 'dm', canSend: true, other: { id, name, slug: null, avatarUrl: null, avatarColor: null } });
  beforeEach(() => {
    h.chats.value = [dm('p-cy', 'Cy Contact'), dm('p-ana', 'Ana Test'), dm(null, 'Erased Person')];
  });

  it('lists a DM contact with no search hit, selectable, and keeps them while typing part of their name', async () => {
    await toPeople();
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Cy Contact' }));
    expect(screen.getAllByTestId('group-chip')).toHaveLength(1);
    await userEvent.type(screen.getByRole('searchbox'), 'cy c');
    expect(await screen.findByRole('checkbox', { name: 'Cy Contact' })).toBeTruthy();
  });

  it('shows a contact that is also a search hit once', async () => {
    await toPeople();
    await screen.findByRole('checkbox', { name: 'Cy Contact' });
    expect(screen.getAllByRole('checkbox', { name: 'Ana Test' })).toHaveLength(1);
  });

  it('does not list a DM that is blocked either way (canSend false)', async () => {
    h.chats.value = [{ ...dm('p-bo', 'Blocked Bo'), canSend: false }, { ...dm('p-cy', 'Cy Contact'), canSend: true }];
    await toPeople();
    await screen.findByRole('checkbox', { name: 'Cy Contact' });
    expect(screen.queryByText('Blocked Bo')).toBeNull();
  });

  it('does not list an erased DM', async () => {
    await toPeople();
    await screen.findByRole('checkbox', { name: 'Cy Contact' });
    expect(screen.queryByText('Erased Person')).toBeNull();
  });
});

describe('P1800 Add people in a group', () => {
  it('current members show In group and cannot be chosen', async () => {
    render(<MemoryRouter><AddGroupPeopleDialog conversationId="g1" onClose={vi.fn()} /></MemoryRouter>);
    const box = await screen.findByRole('checkbox', { name: 'Ben Test' });
    await waitFor(() => expect(box).toBeDisabled());
    expect(box.closest('label')).toHaveTextContent('In group');
  });

  it('a failed load shows Retry; retrying enables picking', async () => {
    h.members.mockRejectedValueOnce(new Error('x'));
    render(<MemoryRouter><AddGroupPeopleDialog conversationId="g1" onClose={vi.fn()} /></MemoryRouter>);
    const ana = await screen.findByRole('checkbox', { name: 'Ana Test' });
    expect(ana).toBeDisabled();
    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(ana).not.toBeDisabled());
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
    render(<ul><CircleEventLine id="m1" text="Ana added Ben" /></ul>);
    const line = await screen.findByTestId('circle-event-line');
    expect(line).toHaveTextContent('Ana added Ben');
    expect(screen.queryByTestId('message')).toBeNull();
    expect(line.className).toContain('justify-center');
  });
});

describe('P1800 review round 1', () => {
  // P1892: groups have no size limit, so there are no free places to wait for; one Create picks at most 20 people.
  it('New group waits for no places read and never lets more than 20 be chosen', async () => {
    const names = Array.from({ length: 21 }, (_, i) => `Person ${String(i + 1).padStart(2, '0')}`);
    h.search.mockResolvedValue(names.map((n, i) => person(`p-${i}`, n)));
    await toPeople();
    const first = await screen.findByRole('checkbox', { name: names[0] });
    await waitFor(() => expect(first).not.toBeDisabled());
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    for (const n of names.slice(0, 20)) await userEvent.click(screen.getByRole('checkbox', { name: n }));
    expect(screen.getAllByTestId('group-chip')).toHaveLength(20);
    expect(screen.getByRole('checkbox', { name: names[20] })).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: `Remove ${names[0]} from the list` }));
    expect(screen.getByRole('checkbox', { name: names[20] })).not.toBeDisabled();
  });

  it('Rename opens with the explicit title and saving it unchanged calls nothing', async () => {
    const { RenameDialog } = await import('@/app/pages/chat/group/RenameDialog');
    const { renameGroup } = await import('@/app/data/group-service');
    const onClose = vi.fn();
    render(<RenameDialog conversationId="g1" onClose={onClose} />);
    const input = screen.getByLabelText('Group name (optional)');
    await waitFor(() => expect(input).toHaveValue('Trip'));
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(renameGroup).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it('Enter in the Rename field saves', async () => {
    const { RenameDialog } = await import('@/app/pages/chat/group/RenameDialog');
    const { renameGroup } = await import('@/app/data/group-service');
    render(<RenameDialog conversationId="g1" onClose={vi.fn()} />);
    const input = screen.getByLabelText('Group name (optional)');
    await waitFor(() => expect(input).toHaveValue('Trip'));
    await userEvent.type(input, ' 2{Enter}');
    await waitFor(() => expect(renameGroup).toHaveBeenCalledWith('g1', 'Trip 2'));
  });

  describe('Remove asks first', () => {
    const open = async () => {
      h.info.mockResolvedValue({ code: 'C', isHost: true, members: 2, cap: 30 });
      h.members.mockResolvedValue(['p-ben']);
      const helpers = await import('@/app/data/chat-ui-helpers');
      vi.mocked(helpers.getChatAuthors).mockResolvedValue([{ id: 'p-ben', name: 'Ben Test', slug: null, avatarUrl: null, avatarColor: null }] as never);
      const { MembersDialog } = await import('@/app/pages/chat/group/MembersDialog');
      render(<MembersDialog conversationId="g1" onClose={vi.fn()} />);
      await userEvent.click(await screen.findByRole('button', { name: 'Remove Ben Test' }));
    };
    it('opens a confirm and does not remove yet; confirming removes', async () => {
      const { removeFromGroup } = await import('@/app/data/group-service');
      await open();
      expect(removeFromGroup).not.toHaveBeenCalled();
      await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));
      await waitFor(() => expect(removeFromGroup).toHaveBeenCalledWith('g1', 'p-ben'));
    });
    it('cancelling does not remove', async () => {
      const { removeFromGroup } = await import('@/app/data/group-service');
      await open();
      await userEvent.click(await screen.findByRole('button', { name: /cancel/i }));
      expect(removeFromGroup).not.toHaveBeenCalled();
    });
  });

  it('Members shows skeleton rows while loading', async () => {
    h.members.mockReturnValue(new Promise(() => {}));
    const { MembersDialog } = await import('@/app/pages/chat/group/MembersDialog');
    render(<MembersDialog conversationId="g1" onClose={vi.fn()} />);
    expect(await screen.findByRole('status', { name: 'Loading members' })).toBeTruthy();
  });
});

describe('P1800 review round 3', () => {
  it('Add people: a daily-limit refusal shows the limit line and keeps the people chosen', async () => {
    const { addGroupPeople } = await import('@/app/data/group-service');
    vi.mocked(addGroupPeople).mockResolvedValue([{ id: 'p-ana', reason: 'too_many' }] as never);
    render(<MemoryRouter><AddGroupPeopleDialog conversationId="g1" onClose={vi.fn()} /></MemoryRouter>);
    const ana = await screen.findByRole('checkbox', { name: 'Ana Test' });
    await waitFor(() => expect(ana).not.toBeDisabled());
    await userEvent.click(ana);
    await userEvent.click(screen.getByRole('button', { name: 'Add people' }));
    expect(await screen.findByTestId('group-note')).toHaveTextContent("You've reached today's limit of new chats");
    expect(screen.getByRole('checkbox', { name: 'Ana Test' })).toBeChecked();
  });

  it('Add people: one joins and one hits the daily limit: the joiner leaves the list, the limited one stays chosen', async () => {
    const { addGroupPeople } = await import('@/app/data/group-service');
    vi.mocked(addGroupPeople).mockResolvedValue([{ id: 'p-ben', reason: 'too_many' }] as never);
    h.members.mockResolvedValue([]);
    render(<MemoryRouter><AddGroupPeopleDialog conversationId="g1" onClose={vi.fn()} /></MemoryRouter>);
    const ana = await screen.findByRole('checkbox', { name: 'Ana Test' });
    await waitFor(() => expect(ana).not.toBeDisabled());
    await userEvent.click(ana);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Ben Test' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add people' }));
    // P1837: someone was added, so the line says how many and offers the invite link.
    expect(await screen.findByTestId('group-note')).toHaveTextContent("Added 1 person. Today's limit of new chats held the rest back");
    expect(screen.getByRole('button', { name: 'Invite link' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove Ana Test from the list' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove Ben Test from the list' })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Ana Test' })).toBeDisabled();
  });

  // P1892: there is no 'full' refusal any more; the rule that a refused person leaves the list still holds.
  it('Add people: a refused person leaves the list (no repeat submit)', async () => {
    const { addGroupPeople } = await import('@/app/data/group-service');
    vi.mocked(addGroupPeople).mockResolvedValue([{ id: 'p-ben', reason: 'not_allowed' }] as never);
    h.members.mockResolvedValue([]);
    render(<MemoryRouter><AddGroupPeopleDialog conversationId="g1" onClose={vi.fn()} /></MemoryRouter>);
    const ben = await screen.findByRole('checkbox', { name: 'Ben Test' });
    await waitFor(() => expect(ben).not.toBeDisabled());
    await userEvent.click(ben);
    await userEvent.click(screen.getByRole('button', { name: 'Add people' }));
    expect(await screen.findByTestId('group-note')).toHaveTextContent("Ben Test can't be added");
    expect(screen.queryByRole('button', { name: 'Remove Ben Test from the list' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add people' })).toBeNull();
  });

  it('Add people: someone who joined meanwhile shows In group, not a refusal', async () => {
    const { addGroupPeople } = await import('@/app/data/group-service');
    vi.mocked(addGroupPeople).mockResolvedValue([{ id: 'p-ben', reason: 'member' }, { id: 'p-ana', reason: 'not_allowed' }] as never);
    h.members.mockResolvedValue([]);
    render(<MemoryRouter><AddGroupPeopleDialog conversationId="g1" onClose={vi.fn()} /></MemoryRouter>);
    const ben = await screen.findByRole('checkbox', { name: 'Ben Test' });
    await waitFor(() => expect(ben).not.toBeDisabled());
    await userEvent.click(ben);
    await userEvent.click(screen.getByRole('checkbox', { name: 'Ana Test' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add people' }));
    const note = await screen.findByTestId('group-note');
    expect(note).toHaveTextContent('Ana Test');
    expect(note).not.toHaveTextContent('Ben Test');
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Ben Test' })).toBeDisabled());
  });

  it('Add people: an old load failing after Retry does not show the failure', async () => {
    // P1892: the member list is now the only read (the cap read is gone), so StrictMode's double mount makes the
    // overlapping loads: the first stays pending, the second fails and offers Retry, and the retry is still running
    // when the first one fails late.
    let failOld: (e: Error) => void = () => {};
    let finishRetry: (ids: string[]) => void = () => {};
    h.members
      .mockReturnValueOnce(new Promise((_, rej) => { failOld = rej; }))
      .mockRejectedValueOnce(new Error('x'))
      .mockReturnValueOnce(new Promise((r) => { finishRetry = r; }));
    render(<StrictMode><MemoryRouter><AddGroupPeopleDialog conversationId="g1" onClose={vi.fn()} /></MemoryRouter></StrictMode>);
    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull());
    expect(h.members).toHaveBeenCalledTimes(3);
    await act(async () => { failOld(new Error('late')); });
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    await act(async () => { finishRetry(['p-ben']); });
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'Ana Test' })).not.toBeDisabled());
  });

  it('Rename: a failed title read shows Retry, which reads it again', async () => {
    h.conv.mockRejectedValueOnce(new Error('x'));
    const { RenameDialog } = await import('@/app/pages/chat/group/RenameDialog');
    render(<RenameDialog conversationId="g1" onClose={vi.fn()} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(screen.getByLabelText('Group name (optional)')).toHaveValue('Trip'));
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it('Members: the dialog cannot be closed while a removal is in flight', async () => {
    const helpers = await import('@/app/data/chat-ui-helpers');
    vi.mocked(helpers.getChatAuthors).mockResolvedValue([{ id: 'p-ben', name: 'Ben Test', slug: null, avatarUrl: null, avatarColor: null }] as never);
    const { removeFromGroup } = await import('@/app/data/group-service');
    vi.mocked(removeFromGroup).mockReturnValue(new Promise(() => {}) as never);
    const { MembersDialog } = await import('@/app/pages/chat/group/MembersDialog');
    const onClose = vi.fn();
    render(<MemoryRouter><MembersDialog conversationId="g1" onClose={onClose} /></MemoryRouter>);
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Ben Test' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(removeFromGroup).toHaveBeenCalled());
    await userEvent.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('Picker: a failed @handle lookup shows Retry', async () => {
    h.handle.mockRejectedValue(new Error('x'));
    await toPeople();
    await userEvent.type(screen.getByLabelText('Search people'), '@zed');
    expect(await screen.findByRole('button', { name: 'Retry' }, { timeout: 4000 })).toBeTruthy();
    expect(screen.queryByTestId('group-empty')).toBeNull();
  });

  it('Picker: two people with the same name show their @handle', async () => {
    h.search.mockResolvedValue([{ ...person('p-s1', 'Sam Test'), slug: 'sam1' }, { ...person('p-s2', 'Sam Test'), slug: 'sam2' }, ANA]);
    await toPeople();
    const rows = await screen.findAllByTestId('group-person');
    expect(rows[0]).toHaveTextContent('@sam1');
    expect(rows[1]).toHaveTextContent('@sam2');
    expect(rows[2]).not.toHaveTextContent('@');
  });
});
