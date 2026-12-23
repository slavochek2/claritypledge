/**
 * @file p1748-meeting-waiting.test.tsx
 * @description P1748: the host's waiting bar (polls only for the host, Let in outcomes) and the meeting chat menu.
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  svc: { getMeetingInfo: vi.fn(), getWaiting: vi.fn(), letIn: vi.fn(), declineAsk: vi.fn(), leaveMeeting: vi.fn(), makeNewMeetingLink: vi.fn() },
  refresh: vi.fn(),
}));
vi.mock('@/app/data/meeting-service', () => ({ ...h.svc, meetingUrl: (c: string) => `https://x.test/m/${c}`, sendMeetingInvite: vi.fn() }));
vi.mock('@/app/pages/chat/chat-state', () => ({ useChat: () => ({ refresh: h.refresh }) }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// P1820: the ready card (now in every host call) reads the signed-in email; the app always has AuthProvider.
vi.mock('@/auth', () => ({ useAuth: () => ({ session: null }) }));

import { MeetingWaitingBar } from '@/app/pages/chat/meeting/MeetingWaitingBar';
import { HOST_RECHECK_MS } from '@/app/pages/chat/meeting/use-host-waiting'; // moved there in P1825 (the watcher shares it)
import { MeetingChatWaiting } from '@/app/pages/chat/meeting/MeetingChatWaiting';
import { resetMeetingWaitingStore } from '@/app/pages/chat/meeting/meeting-waiting-store';
import { ConversationHeader, type HeaderActions } from '@/app/pages/chat/ConversationHeader';
import type { ChatSummary } from '@/app/data/chat-service';

const person = { profileId: 'p1', name: 'Dana', avatarUrl: null, avatarColor: null, hasPledged: false, requestedAt: '2026-12-08T10:00:00Z' };
const info = (isHost: boolean) => ({ code: 'CODE', isHost, members: 2, cap: 8 });

beforeEach(() => {
  vi.clearAllMocks();
  h.svc.getWaiting.mockResolvedValue([person]);
});
afterEach(() => {
  vi.useRealTimers();
  resetMeetingWaitingStore(); // P1825: the waiting list is shared per meeting and outlives a render
});

describe('P1748 waiting bar', () => {
  it('a non-host never polls and renders nothing', async () => {
    h.svc.getMeetingInfo.mockResolvedValue(info(false));
    const { container } = render(<MeetingWaitingBar conversationId="c1" />);
    await waitFor(() => expect(h.svc.getMeetingInfo).toHaveBeenCalled());
    expect(h.svc.getWaiting).not.toHaveBeenCalled();
    expect(container.firstChild).toBeNull();
  });

  it('the host sees "{n} waiting" and it polls every 4 s', async () => {
    h.svc.getMeetingInfo.mockResolvedValue(info(true));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<MeetingWaitingBar conversationId="c1" />);
    expect(await screen.findByText('1 waiting · Let in')).toBeTruthy();
    const before = h.svc.getWaiting.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(4100); });
    expect(h.svc.getWaiting.mock.calls.length).toBeGreaterThan(before);
  });

  it('blocked says "{name} can\'t join" and drops the row', async () => {
    h.svc.getMeetingInfo.mockResolvedValue(info(true));
    h.svc.letIn.mockResolvedValue('blocked');
    render(<MeetingWaitingBar conversationId="c1" />);
    await userEvent.click(await screen.findByText('1 waiting · Let in'));
    await userEvent.click(screen.getByRole('button', { name: 'Let in' }));
    expect(await screen.findByText("Dana can't join")).toBeTruthy();
    expect(h.svc.letIn).toHaveBeenCalledWith('c1', 'p1');
  });

  it('a double click on Let in sends one request and disables the row while it runs', async () => {
    h.svc.getMeetingInfo.mockResolvedValue(info(true));
    let release: (v: string) => void = () => undefined;
    h.svc.letIn.mockReturnValue(new Promise((r) => { release = r; }));
    render(<MeetingWaitingBar conversationId="c1" />);
    await userEvent.click(await screen.findByText('1 waiting · Let in'));
    const btn = screen.getByRole('button', { name: 'Let in' });
    await userEvent.dblClick(btn);
    expect(h.svc.letIn).toHaveBeenCalledTimes(1);
    expect((btn as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Decline' }) as HTMLButtonElement).disabled).toBe(true);
    await act(async () => { release('ok'); });
  });

  it('a double click on Decline sends one request', async () => {
    h.svc.getMeetingInfo.mockResolvedValue(info(true));
    h.svc.declineAsk.mockReturnValue(new Promise(() => undefined));
    render(<MeetingWaitingBar conversationId="c1" />);
    await userEvent.click(await screen.findByText('1 waiting · Let in'));
    await userEvent.dblClick(screen.getByRole('button', { name: 'Decline' }));
    expect(h.svc.declineAsk).toHaveBeenCalledTimes(1);
  });

  // P1748 /finish round 8: switching meetings never carries the previous meeting's waiting list.
  // P1825 §3: the in-call bar is gone (chip, popup and People section replace it), so only the chat pane is a case now.
  const switchCases: Array<[string, (id: string) => ReactElement]> = [
    ['the chat pane', (id) => <MeetingChatWaiting kind="circle" embedded={false} conversationId={id} />],
  ];
  it.each(switchCases)('in %s, a new meeting starts with an empty waiting list', async (_where, el) => {
    h.svc.getMeetingInfo.mockResolvedValue(info(true));
    h.svc.getWaiting.mockImplementation(async (id: string) => {
      if (id === 'c1') return [person];
      throw new Error('offline');
    });
    const { rerender } = render(el('c1'));
    expect(await screen.findByText('1 waiting · Let in')).toBeTruthy();
    rerender(el('c2'));
    await waitFor(() => expect(h.svc.getWaiting).toHaveBeenCalledWith('c2'));
    expect(screen.queryByText('1 waiting · Let in'), 'c1 waiting list shown in c2').toBeNull();
  });

  // P1748 /finish round 9: the host leaves while a member has the meeting open; that member becomes host and must see waiters.
  it('a member who becomes host while the meeting is open starts seeing the waiting list', async () => {
    h.svc.getMeetingInfo.mockResolvedValueOnce(info(false)).mockResolvedValue(info(true));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    render(<MeetingWaitingBar conversationId="c1" />);
    await waitFor(() => expect(h.svc.getMeetingInfo).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('1 waiting · Let in')).toBeNull();
    await act(async () => { await vi.advanceTimersByTimeAsync(HOST_RECHECK_MS + 100); });
    expect(await screen.findByText('1 waiting · Let in')).toBeTruthy();
  });

  // P1748 /finish round 10: letting someone in changes the meeting's derived title, so the chat list is re-read.
  it('Let in that succeeds re-reads the chat list', async () => {
    h.svc.getMeetingInfo.mockResolvedValue(info(true));
    h.svc.letIn.mockResolvedValue('ok');
    render(<MeetingWaitingBar conversationId="c1" />);
    await userEvent.click(await screen.findByText('1 waiting · Let in'));
    await userEvent.click(screen.getByRole('button', { name: 'Let in' }));
    await waitFor(() => expect(h.refresh).toHaveBeenCalled());
  });

  // P1892: groups have no size limit; only a server from before the change still answers 'full'.
  it("an old server's full answer says the list could not be updated", async () => {
    h.svc.getMeetingInfo.mockResolvedValue(info(true));
    h.svc.letIn.mockResolvedValue('full');
    render(<MeetingWaitingBar conversationId="c1" />);
    await userEvent.click(await screen.findByText('1 waiting · Let in'));
    await userEvent.click(screen.getByRole('button', { name: 'Let in' }));
    expect(await screen.findByText("Couldn't update the list. Please try again.")).toBeTruthy();
    expect(screen.queryByText('This meeting is full')).toBeNull();
  });
});

const actions = { onBack() {}, onArchive() {}, onMarkUnread() {}, onBlock() {}, onUnblock() {}, onRename() {} } as HeaderActions;
const summary = (kind: string) => ({ conversationId: 'c1', kind, title: 'Team', other: null, org: null, event: null, archived: false } as unknown as ChatSummary);
const openMore = async (kind: string) => {
  render(<MemoryRouter><ConversationHeader chat={summary(kind)} blocked={false} actions={actions} /></MemoryRouter>);
  await userEvent.click(screen.getByRole('button', { name: 'More' }));
};

describe('P1748 meeting chat menu', () => {
  it('a circle chat has Invite link, Members and Leave group', async () => {
    await openMore('circle');
    expect(await screen.findByText('Invite link')).toBeTruthy();
    expect(screen.getByText('Leave group')).toBeTruthy();
    expect(screen.queryByText('Block')).toBeNull();
  });

  it('a blank meeting title reads Meeting in the header', () => {
    render(<MemoryRouter><ConversationHeader chat={{ ...summary('circle'), title: '   ' }} blocked={false} actions={actions} /></MemoryRouter>);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Meeting');
  });

  it('a group chat has neither', async () => {
    await openMore('group');
    await screen.findByText('Mark as unread');
    expect(screen.queryByText('Invite link')).toBeNull();
    expect(screen.queryByText('Leave group')).toBeNull();
  });

  it('Make a new link shows for the host only', async () => {
    h.svc.getMeetingInfo.mockResolvedValue(info(true));
    await openMore('circle');
    await userEvent.click(await screen.findByText('Invite link'));
    expect(await screen.findByRole('button', { name: 'Make a new link' })).toBeTruthy();
  });

  it('a double click on Make a new link sends one request and disables the button', async () => {
    h.svc.getMeetingInfo.mockResolvedValue(info(true));
    h.svc.makeNewMeetingLink.mockReturnValue(new Promise(() => undefined));
    await openMore('circle');
    await userEvent.click(await screen.findByText('Invite link'));
    const btn = await screen.findByRole('button', { name: 'Make a new link' });
    await userEvent.dblClick(btn);
    expect(h.svc.makeNewMeetingLink).toHaveBeenCalledTimes(1);
    expect((btn as HTMLButtonElement).disabled).toBe(true);
  });

  it('not for a member who is not the host', async () => {
    h.svc.getMeetingInfo.mockResolvedValue(info(false));
    await openMore('circle');
    await userEvent.click(await screen.findByText('Invite link'));
    expect(await screen.findByTestId('meeting-link')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Make a new link' })).toBeNull();
  });

  it('Leave chat confirms, then leaves', async () => {
    h.svc.leaveMeeting.mockResolvedValue(undefined);
    await openMore('circle');
    await userEvent.click(await screen.findByText('Leave group'));
    // P1837: a group's Leave names the group (or says "this group") and its button says Leave group.
    expect(await screen.findByText(/^Leave ("[^"]*"|this group)\?$/)).toBeTruthy();
    await userEvent.click(screen.getAllByRole('button', { name: 'Leave group' }).at(-1)!);
    await waitFor(() => expect(h.svc.leaveMeeting).toHaveBeenCalledWith('c1'));
  });
});
