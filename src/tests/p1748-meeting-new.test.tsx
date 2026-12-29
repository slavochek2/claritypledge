/**
 * @file p1748-meeting-new.test.tsx
 * @description P1748/P1820: the New meeting choice (order of calls), the joining information, the ready card (host only,
 * any call, closable until the call ends) and the Meeting link dialog's host buttons.
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  order: [] as string[],
  go: vi.fn(),
  start: vi.fn(),
  refresh: vi.fn(),
  tiles: [] as unknown[],
  svc: {
    createMeeting: vi.fn(),
    getMeetingInfo: vi.fn(),
    sendMeetingInvite: vi.fn(),
    makeNewMeetingLink: vi.fn(),
  },
}));
vi.mock('@/app/data/meeting-service', () => ({
  ...h.svc,
  meetingUrl: (c: string) => `https://x.test/m/${c}`,
}));
vi.mock('@/app/contexts/call-context', () => ({ useRoomCall: () => ({ start: h.start, call: { tiles: h.tiles } }) }));
vi.mock('@/app/pages/chat/chat-state', () => ({ useChat: () => ({ refresh: h.refresh }) }));
vi.mock('@/app/pages/chat/chat-hooks', async (orig) => ({ ...(await orig<object>()), useChatNavigate: () => h.go }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock('@/auth', () => ({ useAuth: () => ({ session: { user: { email: 'host@example.com' } } }) }));
vi.mock('@/app/data/meeting-people-service', () => ({ addMeetingPerson: vi.fn(), getMeetingMemberIds: vi.fn(async () => []), getNeverAddedIds: vi.fn(async () => []) }));
vi.mock('@/app/data/chat-service', () => ({ searchPeople: vi.fn(async () => []) }));

import { useRef, useState } from 'react';
import { NewMeetingButton } from '@/app/pages/chat/meeting/NewMeetingButton';
import { NewMeetingDialog } from '@/app/pages/chat/meeting/NewMeetingDialog';
import { MeetingReadyCard } from '@/app/pages/chat/meeting/MeetingReadyCard';
import { MeetingLinkDialog } from '@/app/pages/chat/meeting/MeetingLinkDialog';
import { MeetingDetailsButton } from '@/app/pages/chat/meeting/MeetingCallExtras';
import { resetMeetingReady } from '@/app/pages/chat/meeting/meeting-ready-store';

beforeEach(() => {
  vi.clearAllMocks();
  h.order.length = 0;
  h.tiles = [];
  h.svc.createMeeting.mockImplementation(async () => (h.order.push('create'), { conversationId: 'c1', code: 'CODE' }));
  h.refresh.mockImplementation(async () => void h.order.push('refresh'));
  h.go.mockImplementation(() => void h.order.push('go'));
  h.start.mockImplementation(async () => void h.order.push('start'));
  h.svc.getMeetingInfo.mockResolvedValue({ code: 'CODE', isHost: true, members: 1, cap: 8 });
  resetMeetingReady('c1');
});

// P1852: the header button is labelled "Meeting" and only asks; ChatList holds the open state of the one dialog.
function Entry() {
  const [open, setOpen] = useState(false);
  const header = useRef<HTMLButtonElement>(null);
  return <><NewMeetingButton ref={header} outlined={false} onClick={() => setOpen(true)} /><NewMeetingDialog open={open} onOpenChange={setOpen} returnFocus={header} /></>;
}

const openChoice = async () => {
  render(<Entry />);
  await userEvent.click(screen.getByRole('button', { name: 'Meeting' }));
  return screen.findByTestId('new-meeting-choice');
};

describe('P1820 New meeting choice', () => {
  it('opens a centred dialog with the three choices, not a menu', async () => {
    const dialog = await openChoice();
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(dialog).toHaveTextContent('Create a meeting for later');
    expect(dialog).toHaveTextContent('Start an instant meeting');
    expect(dialog).toHaveTextContent('Schedule in calendar'); // P1852 D3
  });

  // The call screen minimises on a route change made while it is open, so the chat route comes first, then the call.
  it('Start an instant meeting: create, open the chat route, start the call, then refresh behind it', async () => {
    await openChoice();
    await userEvent.click(screen.getByRole('button', { name: 'Start an instant meeting' }));
    await waitFor(() => expect(h.order).toEqual(['create', 'go', 'start', 'refresh']));
    expect(h.go).toHaveBeenCalledWith(expect.stringContaining('c1'));
    expect(screen.queryByTestId('new-meeting-choice')).toBeNull();
  });

  it('Create a meeting for later: only the joining information and the link, no call, no invite', async () => {
    await openChoice();
    await userEvent.click(screen.getByRole('button', { name: 'Create a meeting for later' }));
    const info = await screen.findByTestId('meeting-joining-info');
    expect(info).toHaveTextContent("Here's your joining information");
    expect(screen.getByTestId('meeting-link')).toHaveTextContent('https://x.test/m/CODE');
    expect(h.start).not.toHaveBeenCalled();
    expect(h.go).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Add people' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Make a new link' })).toBeNull();
  });

  it('a failed create keeps the choice open and starts nothing', async () => {
    h.svc.createMeeting.mockRejectedValue(new Error('nope'));
    await openChoice();
    await userEvent.click(screen.getByRole('button', { name: 'Start an instant meeting' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Start an instant meeting' })).not.toBeDisabled());
    expect(screen.getByTestId('new-meeting-choice')).toBeTruthy();
    expect(h.start).not.toHaveBeenCalled();
  });

  // P1947 D6
  const nameField = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Meeting name (optional)' });

  it.each(['Start an instant meeting', 'Create a meeting for later', 'Schedule in calendar'])('P1947: "%s" uses the typed name', async (choice) => {
    await openChoice();
    await userEvent.type(nameField(), 'Product demo');
    await userEvent.click(screen.getByRole('button', { name: choice }));
    await waitFor(() => expect(h.svc.createMeeting).toHaveBeenCalledTimes(1));
    expect(h.svc.createMeeting).toHaveBeenCalledWith('Product demo');
  });

  it('P1947: opening focuses the first choice, never the name, so a phone raises no keyboard; untouched, the name is sent empty', async () => {
    await openChoice();
    expect(screen.getByRole('button', { name: 'Create a meeting for later' })).toHaveFocus();
    expect(nameField()).toHaveValue(''); // never prefilled: a default sent back would be stored
    expect(nameField()).toHaveAttribute('maxlength', '60');
    await userEvent.click(screen.getByRole('button', { name: 'Start an instant meeting' }));
    await waitFor(() => expect(h.order).toEqual(['create', 'go', 'start', 'refresh']));
    expect(h.svc.createMeeting).toHaveBeenCalledWith('');
  });

  it('P1947: Enter in the name creates nothing and leaves the field', async () => {
    await openChoice();
    await userEvent.type(nameField(), 'Product demo{Enter}');
    expect(h.svc.createMeeting).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toHaveFocus(); // not the page behind it
    expect(nameField()).toHaveValue('Product demo');
  });

  it('P1947: closing forgets the name; a failed create keeps it', async () => {
    await openChoice();
    await userEvent.type(nameField(), 'Old name');
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('new-meeting-choice')).toBeNull());
    await userEvent.click(screen.getByRole('button', { name: 'Meeting' }));
    await screen.findByTestId('new-meeting-choice');
    expect(nameField()).toHaveValue('');
    h.svc.createMeeting.mockRejectedValue(new Error('nope'));
    await userEvent.type(nameField(), 'Kept');
    await userEvent.click(screen.getByRole('button', { name: 'Create a meeting for later' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create a meeting for later' })).not.toBeDisabled());
    expect(nameField()).toHaveValue('Kept');
  });

  it('both choices are disabled while the meeting is being created', async () => {
    let finish!: (v: { conversationId: string; code: string }) => void;
    h.svc.createMeeting.mockImplementation(() => new Promise((r) => (finish = r)));
    await openChoice();
    await userEvent.click(screen.getByRole('button', { name: 'Create a meeting for later' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Start an instant meeting' })).toBeDisabled());
    await act(async () => finish({ conversationId: 'c1', code: 'CODE' }));
    expect(await screen.findByTestId('meeting-joining-info')).toBeTruthy();
  });
});

describe('P1748/P1820 ready card', () => {
  // P1748 /finish round 11: a new link made elsewhere must not leave the open card copying the dead one.
  it('after Make a new link, the open ready card shows the new link', async () => {
    let current = 'CODE';
    h.svc.getMeetingInfo.mockImplementation(async () => ({ code: current, isHost: true, members: 1, cap: 8 }));
    h.svc.makeNewMeetingLink.mockImplementation(async () => (current = 'CODE2'));
    render(<><MeetingReadyCard conversationId="c1" /><MeetingLinkDialog conversationId="c1" onClose={() => {}} /></>);
    const card = await screen.findByTestId('meeting-ready-card');
    await waitFor(() => expect(card).toHaveTextContent('https://x.test/m/CODE'));
    await userEvent.click(await screen.findByRole('button', { name: 'Make a new link' }));
    await waitFor(() => expect(card).toHaveTextContent('https://x.test/m/CODE2'));
  });

  it("shows Google's words for the host in any call, and Close hides it until the call ends", async () => {
    const { rerender } = render(<MeetingReadyCard conversationId="c1" />);
    const card = await screen.findByTestId('meeting-ready-card');
    expect(card).toHaveTextContent("Your meeting's ready");
    expect(screen.getByRole('button', { name: 'Add others' })).toBeTruthy();
    expect(card).toHaveTextContent('Or share this meeting link with others that you want in the meeting');
    expect(card).toHaveTextContent('People who use this meeting link must get your permission before they can join.');
    expect(card).toHaveTextContent('Joined as host@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('meeting-ready-card')).toBeNull();
    rerender(<MeetingReadyCard conversationId="c1" />);
    expect(screen.queryByTestId('meeting-ready-card')).toBeNull();
    act(() => resetMeetingReady('c1')); // the call ended
    expect(await screen.findByTestId('meeting-ready-card')).toBeTruthy();
  });

  // D110: the card holds no filled button any more, so there is no fill to give back; it still steps aside.
  it('P1857 D82, D110: it steps aside for a phone\'s sheet and is there again after it, with no filled button of its own', async () => {
    const { rerender } = render(<MeetingReadyCard conversationId="c1" />);
    const card = await screen.findByTestId('meeting-ready-card');
    expect(card).not.toHaveClass('hidden');
    expect(card.querySelector('.bg-blue-600')).toBeNull();
    rerender(<MeetingReadyCard conversationId="c1" aside />);
    expect(card).toHaveClass('hidden');
    rerender(<MeetingReadyCard conversationId="c1" />);
    expect(card).not.toHaveClass('hidden');
  });

  it('D110: Add others is the outline button, not the filled one', async () => {
    render(<MeetingReadyCard conversationId="c1" />);
    const add = await screen.findByRole('button', { name: 'Add others' });
    expect(add.classList.contains('bg-blue-600')).toBe(false);
    expect(add.classList.contains('border')).toBe(true);
  });

  const inCall = (n: number) => { h.tiles = Array.from({ length: n }, (_, i) => ({ identity: `user-id-${i}` })); };

  it('D110: it closes itself once a second person is in the call', async () => {
    inCall(1);
    const { rerender } = render(<MeetingReadyCard conversationId="c1" />);
    await screen.findByTestId('meeting-ready-card');
    inCall(2);
    rerender(<MeetingReadyCard conversationId="c1" />);
    await waitFor(() => expect(screen.queryByTestId('meeting-ready-card')).toBeNull());
  });

  it('D110: it waits while Add people is open, and closes once that is done', async () => {
    inCall(1);
    const { rerender } = render(<MeetingReadyCard conversationId="c1" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Add others' }));
    await screen.findByTestId('add-people');
    inCall(2);
    rerender(<MeetingReadyCard conversationId="c1" />);
    expect(screen.getByTestId('meeting-ready-card')).toBeTruthy();
    expect(screen.getByTestId('add-people')).toBeTruthy();
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByTestId('meeting-ready-card')).toBeNull());
  });

  it('D110: brought back with the (i), it stays, also while the second person is there', async () => {
    inCall(2);
    render(<><MeetingDetailsButton conversationId="c1" chat={{ kind: 'circle' }} /><MeetingReadyCard conversationId="c1" /></>);
    await waitFor(() => expect(h.svc.getMeetingInfo).toHaveBeenCalled());
    expect(screen.queryByTestId('meeting-ready-card')).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Meeting details' }));
    expect(await screen.findByTestId('meeting-ready-card')).toBeTruthy();
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(screen.getByTestId('meeting-ready-card')).toBeTruthy();
  });

  it('never shows for a non-host', async () => {
    h.svc.getMeetingInfo.mockResolvedValue({ code: 'CODE', isHost: false, members: 2, cap: 8 });
    render(<MeetingReadyCard conversationId="c1" />);
    await waitFor(() => expect(h.svc.getMeetingInfo).toHaveBeenCalled());
    expect(screen.queryByText("Your meeting's ready")).toBeNull();
  });

  it('Add others opens Add people', async () => {
    render(<MeetingReadyCard conversationId="c1" />);
    await userEvent.click(await screen.findByRole('button', { name: 'Add others' }));
    expect(await screen.findByTestId('add-people')).toBeTruthy();
  });
});

describe('P1820 Meeting link dialog', () => {
  it('the host gets Add people and Make a new link; Invite by email is gone', async () => {
    render(<MeetingLinkDialog conversationId="c1" onClose={() => {}} />);
    expect(await screen.findByRole('button', { name: 'Add people' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Make a new link' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Invite by email' })).toBeNull();
  });

  it('a member who is not the host sees the link and neither button', async () => {
    h.svc.getMeetingInfo.mockResolvedValue({ code: 'CODE', isHost: false, members: 2, cap: 8 });
    render(<MeetingLinkDialog conversationId="c1" onClose={() => {}} />);
    expect(await screen.findByTestId('meeting-link')).toHaveTextContent('https://x.test/m/CODE');
    expect(screen.queryByRole('button', { name: 'Add people' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Make a new link' })).toBeNull();
  });

  it('founder UAT 2026-12-10 (P1857 D14: the (i) is its own top-bar button): the (i) beside the call name brings the closed ready card back, host only', async () => {
    resetMeetingReady('c1');
    const { unmount } = render(<><MeetingDetailsButton conversationId="c1" chat={{ kind: 'circle' }} /><MeetingReadyCard conversationId="c1" /></>);
    await screen.findByTestId('meeting-ready-card');
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('meeting-ready-card')).toBeNull();
    await userEvent.click(await screen.findByRole('button', { name: 'Meeting details' }));
    expect(await screen.findByTestId('meeting-ready-card')).toBeTruthy();
    unmount();
    h.svc.getMeetingInfo.mockResolvedValue({ code: 'CODE', isHost: false, members: 2, cap: 8 });
    render(<MeetingDetailsButton conversationId="c2" chat={{ kind: 'circle' }} />);
    await waitFor(() => expect(h.svc.getMeetingInfo).toHaveBeenCalledWith('c2'));
    expect(screen.queryByRole('button', { name: 'Meeting details' })).toBeNull();
  });
});
