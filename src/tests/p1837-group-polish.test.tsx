/**
 * @file p1837-group-polish.test.tsx
 * @description P1837: the polish after New group: the invite sheet once after Create, Leave naming the group, the
 * daily-limit wording and invite link, progress and double-tap guards, no group size limit (P1892) and the
 * already-in note, the member count and creator label, and the group icon and focus ring.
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
  add: vi.fn(),
  rename: vi.fn(),
  remove: vi.fn(),
  creator: vi.fn(),
  handle: vi.fn(),
  conv: vi.fn(),
  leave: vi.fn(),
  authors: vi.fn(),
  go: vi.fn(() => 'pushed'),
  focus: vi.fn(),
  chats: { value: [] as unknown[] },
  toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }),
}));
vi.mock('@/app/data/chat-service', () => ({ searchPeople: h.search, getConversation: h.conv }));
vi.mock('@/app/data/contact-code-service', async (orig) => ({ ...(await orig<object>()), findProfileByHandle: h.handle }));
vi.mock('@/app/data/meeting-people-service', () => ({ getNeverAddedIds: h.never, getMeetingMemberIds: h.members, addMeetingPerson: vi.fn() }));
vi.mock('@/app/data/meeting-service', () => ({
  getMeetingInfo: h.info, leaveMeeting: h.leave, makeNewMeetingLink: vi.fn(), sendMeetingInvite: vi.fn(), meetingUrl: (c: string) => `https://x.test/m/${c}`,
}));
vi.mock('@/app/data/group-service', () => ({
  createGroup: h.create, addGroupPeople: h.add, renameGroup: h.rename, removeFromGroup: h.remove, getGroupCreator: h.creator,
  circleEventTexts: vi.fn(),
  GroupLimitError: class extends Error {},
}));
vi.mock('@/app/data/chat-ui-helpers', () => ({ getChatAuthors: h.authors }));
vi.mock('@/app/pages/chat/chat-state', () => ({ useChat: () => ({ chats: h.chats.value, refresh: vi.fn() }) }));
vi.mock('@/app/pages/chat/chat-hooks', () => ({ useChatNavigate: () => h.go, requestComposerFocus: h.focus, useLeaveChat: () => vi.fn() }));
vi.mock('@/auth', () => ({ useAuth: () => ({ session: { user: { id: 'p-me' } } }) }));
vi.mock('sonner', () => ({ toast: h.toast }));

import { NewGroupDialog } from '@/app/pages/chat/group/NewGroupDialog';
import { AddGroupPeopleDialog } from '@/app/pages/chat/group/AddGroupPeopleDialog';
import { MembersDialog } from '@/app/pages/chat/group/MembersDialog';
import { RenameDialog } from '@/app/pages/chat/group/RenameDialog';
import { offerInvite, takeInviteOffer } from '@/app/pages/chat/group/invite-offer';
import { ChannelMark } from '@/app/pages/chat/chat-kit';
import { ConversationHeader, type HeaderActions } from '@/app/pages/chat/ConversationHeader';
import type { ChatSummary } from '@/app/data/chat-service';

const person = (id: string, name: string) => ({ id, name, slug: null, avatarUrl: null, avatarColor: null, shared: 'Clarity Night', dmConversationId: null });
const ANA = person('p-ana', 'Ana Test');
const BEN = person('p-ben', 'Ben Test');
const author = (id: string, name: string) => ({ id, name, slug: null, avatarUrl: null, avatarColor: null });

beforeEach(() => {
  vi.clearAllMocks();
  h.chats.value = [{ conversationId: 'g1', kind: 'group', other: null }];
  h.search.mockResolvedValue([ANA, BEN]);
  h.never.mockResolvedValue([]);
  h.members.mockResolvedValue(['p-ben']);
  h.info.mockResolvedValue({ code: 'C', isHost: true, members: 2, cap: 30 });
  h.create.mockResolvedValue({ conversationId: 'g1', refused: [] });
  h.handle.mockResolvedValue(null);
  h.conv.mockResolvedValue({ id: 'g1', title: 'Trip' });
  h.creator.mockResolvedValue(null);
  h.authors.mockResolvedValue([]);
  h.add.mockResolvedValue([]);
  h.rename.mockResolvedValue(undefined);
  h.remove.mockResolvedValue(undefined);
});

const actions = { onBack() {}, onArchive() {}, onMarkUnread() {}, onBlock() {}, onUnblock() {}, onRename() {} } as HeaderActions;
const circle = (title: string | null, id = 'g1') => ({ conversationId: id, kind: 'circle', title, other: null, org: null, event: null, archived: false }) as unknown as ChatSummary;
const header = (chat: ChatSummary) => render(<MemoryRouter><ConversationHeader chat={chat} blocked={false} actions={actions} /></MemoryRouter>);

const toPeople = async (onClose = vi.fn()) => {
  render(<MemoryRouter><NewGroupDialog onClose={onClose} /></MemoryRouter>);
  await userEvent.type(screen.getByLabelText('Group name (optional)'), 'Trip');
  await userEvent.click(screen.getByRole('button', { name: 'Next' }));
};
const pick = async (...names: string[]) => {
  for (const n of names) await userEvent.click(await screen.findByRole('checkbox', { name: n }));
};
const openAdd = async () => {
  h.members.mockResolvedValue([]);
  render(<MemoryRouter><AddGroupPeopleDialog conversationId="g1" onClose={h.focus} /></MemoryRouter>);
  const ana = await screen.findByRole('checkbox', { name: 'Ana Test' });
  await waitFor(() => expect(ana).not.toBeDisabled());
};

describe('P1837 1: the invite sheet after Create', () => {
  it('is offered once, then consumed', () => {
    offerInvite('x1');
    expect(takeInviteOffer('x1')).toBe(true);
    expect(takeInviteOffer('x1')).toBe(false);
    expect(takeInviteOffer('never')).toBe(false);
  });

  it('Create offers the sheet and does not focus the composer', async () => {
    await toPeople();
    await pick('Ana Test');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(h.go).toHaveBeenCalled());
    expect(h.focus).not.toHaveBeenCalled();
    expect(takeInviteOffer('g1')).toBe(true);
  });

  it('the new chat header opens the invite link dialog once', async () => {
    offerInvite('g1');
    const first = header(circle('Trip'));
    expect(await screen.findByTestId('meeting-link')).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('meeting-link')).toBeNull());
    first.unmount();
    header(circle('Trip'));
    await screen.findByRole('button', { name: 'More' });
    expect(screen.queryByTestId('meeting-link')).toBeNull();
  });
});

describe('P1837 2: Leave names the group', () => {
  const openLeave = async (title: string | null) => {
    header(circle(title));
    await userEvent.click(screen.getByRole('button', { name: 'More' }));
    await userEvent.click(await screen.findByText('Leave group'));
  };
  it('puts the group name in the title', async () => {
    await openLeave('  Trip  ');
    expect(await screen.findByText('Leave "Trip"?')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Leave group' }).length).toBeGreaterThan(0);
  });
  it('an unnamed group reads "Leave this group?"', async () => {
    await openLeave(null);
    expect(await screen.findByText('Leave this group?')).toBeTruthy();
  });
});

describe('P1837 3: the daily limit', () => {
  it('New group: a partial success says how many were added, then still offers the sheet', async () => {
    h.create.mockResolvedValue({ conversationId: 'g1', refused: [{ id: 'p-ben', reason: 'too_many' }] });
    await toPeople();
    await pick('Ana Test', 'Ben Test');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalled());
    expect(h.toast.error).toHaveBeenCalledWith("Added 1 person. Today's limit of new chats held the rest back. Send them the invite link.");
    expect(takeInviteOffer('g1')).toBe(true);
  });

  it('New group: a limit hold plus a personal refusal names both', async () => {
    h.create.mockResolvedValue({ conversationId: 'g1', refused: [{ id: 'p-ben', reason: 'too_many' }, { id: 'p-ana', reason: 'not_allowed' }] });
    await toPeople();
    await pick('Ana Test', 'Ben Test');
    await userEvent.click(screen.getByRole('button', { name: 'Create' }));
    await waitFor(() => expect(h.toast.error).toHaveBeenCalled());
    expect(h.toast.error.mock.calls[0][0]).toMatch(/^You've reached today's limit of new chats\..*Ana Test can't be added$/); // nobody added: never "Added 0 people"
    expect(h.toast.error.mock.calls[0][0]).not.toMatch(/Added 0/);
  });

  it('Add people: says how many were added and offers the invite link in place of the picker', async () => {
    h.add.mockResolvedValue([{ id: 'p-ben', reason: 'too_many' }]);
    await openAdd();
    await pick('Ana Test', 'Ben Test');
    await userEvent.click(screen.getByRole('button', { name: 'Add people' }));
    expect(await screen.findByTestId('group-note')).toHaveTextContent("Added 1 person. Today's limit of new chats held the rest back");
    await userEvent.click(screen.getByRole('button', { name: 'Invite link' }));
    expect(await screen.findByTestId('meeting-link')).toBeTruthy();
    expect(screen.queryByTestId('add-group-people')).toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(await screen.findByTestId('add-group-people')).toBeTruthy();
  });
});

describe('P1837 4: progress and double tap', () => {
  const members = async () => {
    h.authors.mockResolvedValue([author('p-ben', 'Ben Test')]);
    h.members.mockResolvedValue(['p-ben']);
    render(<MemoryRouter><MembersDialog conversationId="g1" onClose={vi.fn()} /></MemoryRouter>);
    await userEvent.click(await screen.findByRole('button', { name: 'Remove Ben Test' }));
  };

  it('a second Remove click during the request calls it once and shows a spinner', async () => {
    let done: () => void = () => {};
    h.remove.mockReturnValue(new Promise<void>((r) => { done = r; }));
    await members();
    const confirm = await screen.findByRole('button', { name: 'Remove' });
    await userEvent.click(confirm);
    await userEvent.click(confirm);
    expect(h.remove).toHaveBeenCalledTimes(1);
    expect(confirm).toHaveAttribute('aria-busy', 'true');
    expect(confirm.querySelector('.animate-spin')).not.toBeNull();
    const row = screen.getByRole('button', { name: 'Remove Ben Test', hidden: true });
    expect(row).toBeDisabled();
    expect(row).toHaveAttribute('aria-busy', 'true');
    expect(row.querySelector('.animate-spin')).not.toBeNull();
    await act(async () => done());
  });

  it('Rename Save shows a spinner and is busy while the request runs', async () => {
    let done: () => void = () => {};
    h.rename.mockReturnValue(new Promise<void>((r) => { done = r; }));
    render(<RenameDialog conversationId="g1" onClose={vi.fn()} />);
    const input = screen.getByLabelText('Group name (optional)');
    await waitFor(() => expect(input).toHaveValue('Trip'));
    await userEvent.type(input, ' 2{Enter}');
    const save = await screen.findByRole('button', { name: 'Save' });
    await waitFor(() => expect(save).toHaveAttribute('aria-busy', 'true'));
    expect(save.querySelector('.animate-spin')).not.toBeNull();
    expect(save).toBeDisabled();
    await act(async () => done());
  });
});

// P1892: a group has no size limit (was 30); only the number picked in one go is limited, to 20.
describe('P1837 5: no group size limit', () => {
  const thirtyOne = Array.from({ length: 31 }, (_, i) => `p-m${i}`);

  it('a group of 31 can still add people, with no full note', async () => {
    h.info.mockResolvedValue({ code: 'C', isHost: true, members: 31, cap: 2 }); // even a small cap from the server is not read
    h.members.mockResolvedValue(thirtyOne);
    render(<MemoryRouter><AddGroupPeopleDialog conversationId="g1" onClose={h.focus} /></MemoryRouter>);
    const ana = await screen.findByRole('checkbox', { name: 'Ana Test' });
    await waitFor(() => expect(ana).not.toBeDisabled());
    expect(screen.queryByTestId('group-note')).toBeNull();
    await userEvent.click(ana);
    await userEvent.click(screen.getByRole('button', { name: 'Add people' }));
    await waitFor(() => expect(h.add).toHaveBeenCalledWith('g1', [{ id: 'p-ana', handle: null }]));
    await waitFor(() => expect(h.focus).toHaveBeenCalled());
  });

  it('Add people stops at 20 picked at once, even in a group of 31', async () => {
    const names = Array.from({ length: 21 }, (_, i) => `Person ${String(i + 1).padStart(2, '0')}`);
    h.search.mockResolvedValue(names.map((n, i) => person(`p-${i}`, n)));
    h.members.mockResolvedValue(thirtyOne);
    render(<MemoryRouter><AddGroupPeopleDialog conversationId="g1" onClose={vi.fn()} /></MemoryRouter>);
    const first = await screen.findByRole('checkbox', { name: names[0] });
    await waitFor(() => expect(first).not.toBeDisabled());
    await pick(...names.slice(0, 20));
    expect(screen.getAllByTestId('group-chip')).toHaveLength(20);
    expect(screen.getByRole('checkbox', { name: names[20] })).toBeDisabled();
    expect(screen.queryByTestId('group-note')).toBeNull();
  });
});

describe('P1837 6: everyone already in', () => {
  it('toasts a short note and closes', async () => {
    h.add.mockResolvedValue([{ id: 'p-ana', reason: 'member' }]);
    await openAdd();
    await pick('Ana Test');
    await userEvent.click(screen.getByRole('button', { name: 'Add people' }));
    await waitFor(() => expect(h.focus).toHaveBeenCalled());
    expect(h.toast).toHaveBeenCalledWith('Everyone you picked is already in the group.');
    expect(h.toast.error).not.toHaveBeenCalled();
  });
});

describe('P1837 7: the member list', () => {
  // P1857 round 11, D125: the title says how many are in, not the cap ("of 100000").
  it('says how many members in the title, without the cap, and marks the creator as Admin', async () => {
    h.authors.mockResolvedValue([author('p-me', 'Me Myself'), author('p-ben', 'Ben Test')]);
    h.creator.mockResolvedValue('p-me');
    render(<MemoryRouter><MembersDialog conversationId="g1" onClose={vi.fn()} /></MemoryRouter>);
    expect(await screen.findByText('Members · 2')).toBeTruthy();
    const rows = await screen.findAllByTestId('group-member');
    await waitFor(() => expect(rows[0]).toHaveTextContent('Admin'));
    expect(rows[1]).not.toHaveTextContent('Admin');
  });

  it('a failed creator read shows no label and no error', async () => {
    h.authors.mockResolvedValue([author('p-ben', 'Ben Test')]);
    h.creator.mockRejectedValue(new Error('x'));
    render(<MemoryRouter><MembersDialog conversationId="g1" onClose={vi.fn()} /></MemoryRouter>);
    await screen.findByText('Ben Test');
    expect(screen.queryByText('Admin')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  });
});

describe('P1837 8: visuals', () => {
  it('the group mark is the people icon, not the video camera', () => {
    const { container } = render(<ChannelMark kind="circle" />);
    expect(container.querySelector('.lucide-users')).not.toBeNull();
    expect(container.querySelector('.lucide-video')).toBeNull();
  });

  it('the group mark shows in the header at every width', () => {
    header(circle('Trip'));
    const mark = document.querySelector('header .lucide-users')?.parentElement;
    expect(mark).not.toBeNull();
    expect(mark?.className).not.toContain('hidden');
  });

  it('a chip shows a long name in full and names it in a tooltip', async () => {
    const long = 'Ana-Maria Wolfeschlegelsteinhausenbergerdorff';
    h.search.mockResolvedValue([person('p-long', long)]);
    await toPeople();
    await pick(long);
    const chip = screen.getByTestId('group-chip');
    const name = chip.querySelector('span');
    expect(name).toHaveAttribute('title', long);
    expect(name?.className).not.toContain('truncate');
    expect(name?.className).toContain('break-words');
  });

  it('the person checkbox has a visible focus ring', async () => {
    await toPeople();
    const box = await screen.findByRole('checkbox', { name: 'Ana Test' });
    expect(box.className).toContain('focus-visible:ring-2');
    expect(box.className).toContain('focus-visible:ring-blue-700');
  });
});

describe('P1837 browser-check fixes', () => {
  it('Rename: a second read of the name landing late does not overwrite what was typed', async () => {
    let late: (c: unknown) => void = () => {};
    h.conv.mockResolvedValueOnce({ id: 'g1', title: 'Trip' }).mockReturnValueOnce(new Promise((r) => { late = r; }));
    render(<StrictMode><RenameDialog conversationId="g1" onClose={vi.fn()} /></StrictMode>);
    const input = screen.getByLabelText('Group name (optional)');
    await waitFor(() => expect(input).toHaveValue('Trip'));
    expect(h.conv).toHaveBeenCalledTimes(2);
    await userEvent.type(input, ' 2');
    await act(async () => late({ id: 'g1', title: 'Trip' }));
    expect(input).toHaveValue('Trip 2');
  });

  it('moving to another group with Rename open starts over with that group\'s name', async () => {
    const page = (id: string, title: string) => <MemoryRouter><ConversationHeader chat={circle(title, id)} blocked={false} actions={actions} /></MemoryRouter>;
    const { rerender } = render(page('g1', 'Trip'));
    await userEvent.click(screen.getByRole('button', { name: 'More' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    await waitFor(() => expect(screen.getByLabelText('Group name (optional)')).toHaveValue('Trip'));
    h.conv.mockResolvedValue({ id: 'g2', title: 'Choir' });
    rerender(page('g2', 'Choir'));
    await waitFor(() => expect(screen.getByLabelText('Group name (optional)')).toHaveValue('Choir'));
  });
});
