/**
 * @file p1820-add-people.test.tsx
 * @description P1820 §5: Add people (suggestions with checkboxes, In meeting, Invite {email}, Add with per-person
 * refusals), the People panel's Add people for the host only, and the ready card coming back after a call ends.
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  add: vi.fn(),
  members: vi.fn(),
  never: vi.fn(),
  search: vi.fn(),
  invite: vi.fn(),
  info: vi.fn(),
  status: 'in-call' as string,
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock('@/app/data/meeting-people-service', () => ({ addMeetingPerson: h.add, getMeetingMemberIds: h.members, getNeverAddedIds: h.never }));
vi.mock('@/app/data/chat-service', () => ({ searchPeople: h.search }));
vi.mock('@/app/data/contact-code-service', async (orig) => ({ ...(await orig<object>()), findProfileByHandle: vi.fn(async () => null) }));
vi.mock('@/app/data/meeting-service', () => ({
  sendMeetingInvite: h.invite,
  getMeetingInfo: h.info,
  makeNewMeetingLink: vi.fn(),
  meetingUrl: (c: string) => `https://x.test/m/${c}`,
}));
vi.mock('@/app/contexts/call-context', () => ({
  useRoomCall: () => ({ call: { status: h.status } }),
  callBusy: (s: string) => ['joining', 'in-call', 'reconnecting', 'leaving'].includes(s),
}));
vi.mock('@/auth', () => ({ useAuth: () => ({ session: null }) }));
vi.mock('sonner', () => ({ toast: h.toast }));
vi.mock('@/app/pages/chat/meeting/MeetingWaitingBar', () => ({ MeetingWaitingBar: () => null }));

import { AddPeopleDialog } from '@/app/pages/chat/meeting/AddPeopleDialog';
import { MeetingCallExtras, MeetingPeopleAction } from '@/app/pages/chat/meeting/MeetingCallExtras';
import { dismissMeetingReady, resetMeetingReady } from '@/app/pages/chat/meeting/meeting-ready-store';

const person = (id: string, name: string) => ({ id, name, slug: null, avatarUrl: null, avatarColor: null, shared: 'Clarity Night', dmConversationId: null });
const ANA = person('p-ana', 'Ana Test');
const BEN = person('p-ben', 'Ben Test');
const CAI = person('p-cai', 'Cai Test');

beforeEach(() => {
  vi.clearAllMocks();
  h.status = 'in-call';
  h.search.mockResolvedValue([ANA, BEN, CAI]);
  h.members.mockResolvedValue(['p-cai']);
  h.never.mockResolvedValue([]);
  h.add.mockResolvedValue('ok');
  h.invite.mockResolvedValue('sent');
  h.info.mockResolvedValue({ code: 'CODE', isHost: true, members: 2, cap: 8 });
  resetMeetingReady('c1');
});

const open = () => {
  const onClose = vi.fn();
  render(<AddPeopleDialog conversationId="c1" onClose={onClose} />);
  return onClose;
};

describe('P1820 Add people dialog', () => {
  it("has Google's title, Invite tab and field, and lists suggestions with checkboxes", async () => {
    open();
    const dialog = await screen.findByTestId('add-people');
    expect(dialog).toHaveTextContent('Add people');
    expect(dialog).toHaveTextContent('Invite');
    expect(screen.getByPlaceholderText('Enter name or email')).toBeTruthy();
    expect(await screen.findByRole('checkbox', { name: 'Ana Test' })).not.toBeChecked();
    expect(screen.getAllByTestId('add-people-person')).toHaveLength(3);
  });

  // P1857 round 2, D37: the one tab is a heading, not a button: Meet's underline, no blue background.
  it('the Invite tab keeps its underline and has no background', async () => {
    open();
    const tab = await screen.findByTestId('add-people-invite-tab');
    expect(tab).toHaveTextContent('Invite');
    expect(tab.className).toContain('border-b-2');
    expect(tab.className).not.toMatch(/\bbg-/);
  });

  it('a person already in the meeting shows In meeting and cannot be chosen', async () => {
    open();
    const box = await screen.findByRole('checkbox', { name: 'Cai Test' });
    await waitFor(() => expect(box).toBeDisabled());
    expect(box.closest('label')).toHaveTextContent('In meeting');
  });

  it('Add appears only once someone is chosen', async () => {
    open();
    await screen.findByRole('checkbox', { name: 'Ana Test' });
    expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Ana Test' }));
    expect(screen.getByRole('button', { name: 'Add' })).toBeTruthy();
  });

  it('adds the chosen people in the order chosen, says who was added, and closes when all went through', async () => {
    const onClose = open();
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Ben Test' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Ana Test' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(h.add.mock.calls).toEqual([['c1', 'p-ben'], ['c1', 'p-ana']]);
    // P1820 /finish round 1 (Opus F5): an add is confirmed, not silent.
    expect(h.toast.success).toHaveBeenCalledWith('Ben Test added');
    expect(h.toast.success).toHaveBeenCalledWith('Ana Test added');
  });

  it('the admin, whom the server always refuses, is never offered', async () => {
    h.never.mockResolvedValue(['p-ben']);
    open();
    await screen.findByRole('checkbox', { name: 'Ana Test' });
    await waitFor(() => expect(screen.queryByRole('checkbox', { name: 'Ben Test' })).toBeNull());
  });

  it('while suggestions load, rows wait as skeletons, not a Loading text', async () => {
    h.search.mockReturnValue(new Promise(() => {}));
    open();
    expect(await screen.findByTestId('add-people-loading')).toBeTruthy();
    expect(screen.queryByText('Loading…')).toBeNull();
  });

  it('two refused people with the same name each get their own line', async () => {
    h.search.mockResolvedValue([person('p-x1', 'Sam Test'), person('p-x2', 'Sam Test')]);
    h.add.mockResolvedValue('full');
    open();
    const boxes = await screen.findAllByRole('checkbox', { name: 'Sam Test' });
    for (const b of boxes) await userEvent.click(b);
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(screen.getAllByText("Sam Test can't be added")).toHaveLength(2));
  });

  it.each(['blocked', 'left', 'full', 'too_many', 'not_allowed'])('a %s refusal reads "{name} can\'t be added"; the others go through', async (result) => {
    h.add.mockImplementation(async (_c: string, id: string) => (id === 'p-ana' ? result : 'ok'));
    const onClose = open();
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Ana Test' }));
    await userEvent.click(screen.getByRole('checkbox', { name: 'Ben Test' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText("Ana Test can't be added")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    // Ben went through: now In meeting; Ana stays chosen for another try.
    expect(screen.getByRole('checkbox', { name: 'Ben Test' })).toBeDisabled();
    expect(screen.getByRole('checkbox', { name: 'Ana Test' })).toBeChecked();
  });

  // P1820 /finish round 1 (Opus F6): a request that failed on the way is not a refusal; it says to try again.
  it('a server error on one person says to try again, never a silent drop', async () => {
    h.add.mockRejectedValue(new Error('down'));
    open();
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Ana Test' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText("Couldn't add Ana Test. Please try again.")).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: 'Ana Test' })).toBeChecked();
  });

  it('a typed email shows Invite {email}; choosing it and Add sends the P1748 invite and closes', async () => {
    const onClose = open();
    await userEvent.type(screen.getByPlaceholderText('Enter name or email'), 'Guest@Example.com');
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Invite guest@example.com' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(h.invite).toHaveBeenCalledWith('c1', 'guest@example.com');
    expect(h.toast.success).toHaveBeenCalledWith('Invite sent to guest@example.com');
  });

  // P1820 /finish round 1 (Gemini 3): choosing the typed email clears the field so the suggestions come back.
  it('choosing the typed email clears the field; the email stays chosen and the suggestions come back', async () => {
    open();
    const field = screen.getByPlaceholderText('Enter name or email') as HTMLInputElement;
    await userEvent.type(field, 'guest@example.com');
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Invite guest@example.com' }));
    expect(field.value).toBe('');
    expect(screen.getByRole('checkbox', { name: 'Invite guest@example.com' })).toBeChecked();
    expect(await screen.findByRole('checkbox', { name: 'Ana Test' })).toBeTruthy();
  });

  // P1820 /finish round 2 (Gemini 3): Enter chooses the typed email.
  it('Enter in the field chooses the typed email and clears the field', async () => {
    open();
    const field = screen.getByPlaceholderText('Enter name or email') as HTMLInputElement;
    await userEvent.type(field, 'guest@example.com{Enter}');
    expect(field.value).toBe('');
    expect(screen.getByRole('checkbox', { name: 'Invite guest@example.com' })).toBeChecked();
  });

  it('a failed email invite shows its P1748 message and keeps the dialog open', async () => {
    h.invite.mockResolvedValue('failed');
    const onClose = open();
    await userEvent.type(screen.getByPlaceholderText('Enter name or email'), 'guest@example.com');
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Invite guest@example.com' }));
    await userEvent.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByText("guest@example.com: Couldn't send the invite. Please try again.")).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('no match and not an email says how to invite someone new', async () => {
    h.search.mockResolvedValue([]);
    open();
    expect(await screen.findByText('No one found. Type an email to invite someone new.')).toBeTruthy();
  });
});

describe('P1820 People panel and ready card in the call', () => {
  it('Add people shows in the People panel for the host and opens the dialog', async () => {
    render(<MeetingPeopleAction conversationId="c1" chat={{ kind: 'circle' }} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Add people' }));
    expect(await screen.findByTestId('add-people')).toBeTruthy();
  });

  it('a member who is not the host gets no Add people', async () => {
    h.info.mockResolvedValue({ code: 'CODE', isHost: false, members: 2, cap: 8 });
    render(<MeetingPeopleAction conversationId="c1" chat={{ kind: 'circle' }} />);
    await waitFor(() => expect(h.info).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: 'Add people' })).toBeNull();
  });

  it('no Add people in a call that is not a meeting', () => {
    render(<MeetingPeopleAction conversationId="c1" chat={{ kind: 'dm' }} />);
    expect(screen.queryByRole('button', { name: 'Add people' })).toBeNull();
    expect(h.info).not.toHaveBeenCalled();
  });

  it('a closed ready card comes back in the next call, but not after a minimise', async () => {
    const first = render(<MeetingCallExtras conversationId="c1" chat={{ kind: 'circle' }} active />);
    expect(await screen.findByTestId('meeting-ready-card')).toBeTruthy();
    act(() => dismissMeetingReady('c1'));
    expect(screen.queryByTestId('meeting-ready-card')).toBeNull();
    first.unmount(); // minimised: the call goes on
    const { rerender } = render(<MeetingCallExtras conversationId="c1" chat={{ kind: 'circle' }} active />);
    await waitFor(() => expect(h.info).toHaveBeenCalled());
    expect(screen.queryByTestId('meeting-ready-card')).toBeNull();
    h.status = 'idle'; // the call ended
    rerender(<MeetingCallExtras conversationId="c1" chat={{ kind: 'circle' }} active={false} />);
    h.status = 'in-call'; // the next call
    rerender(<MeetingCallExtras conversationId="c1" chat={{ kind: 'circle' }} active />);
    expect(await screen.findByTestId('meeting-ready-card')).toBeTruthy();
  });
});
