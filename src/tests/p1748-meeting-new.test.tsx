/**
 * @file p1748-meeting-new.test.tsx
 * @description P1748: the New meeting menu (order of calls), the ready card (host only, closable) and the invite dialog's messages.
 */
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  order: [] as string[],
  go: vi.fn(),
  start: vi.fn(),
  refresh: vi.fn(),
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
vi.mock('@/app/contexts/call-context', () => ({ useRoomCall: () => ({ start: h.start }) }));
vi.mock('@/app/pages/chat/chat-state', () => ({ useChat: () => ({ refresh: h.refresh }) }));
vi.mock('@/app/pages/chat/chat-hooks', async (orig) => ({ ...(await orig<object>()), useChatNavigate: () => h.go }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { TooltipProvider } from '@/components/ui/tooltip';
import { NewMeetingButton } from '@/app/pages/chat/meeting/NewMeetingButton';
import { MeetingReadyCard } from '@/app/pages/chat/meeting/MeetingReadyCard';
import { InviteByEmailDialog } from '@/app/pages/chat/meeting/InviteByEmailDialog';
import { MeetingLinkDialog } from '@/app/pages/chat/meeting/MeetingLinkDialog';
import { dismissMeetingReady, markMeetingReady } from '@/app/pages/chat/meeting/meeting-ready-store';

beforeEach(() => {
  vi.clearAllMocks();
  h.order.length = 0;
  h.svc.createMeeting.mockImplementation(async () => (h.order.push('create'), { conversationId: 'c1', code: 'CODE' }));
  h.refresh.mockImplementation(async () => void h.order.push('refresh'));
  h.go.mockImplementation(() => void h.order.push('go'));
  h.start.mockImplementation(async () => void h.order.push('start'));
  h.svc.getMeetingInfo.mockResolvedValue({ code: 'CODE', isHost: true, members: 1, cap: 8 });
  dismissMeetingReady('c1');
});

const openMenu = async () => {
  render(<TooltipProvider><NewMeetingButton /></TooltipProvider>);
  await userEvent.click(screen.getByRole('button', { name: 'New meeting' }));
};

describe('P1748 New meeting menu', () => {
  it('Start a meeting now: create, refresh, open, start the call', async () => {
    await openMenu();
    await userEvent.click(await screen.findByText('Start a meeting now'));
    await waitFor(() => expect(h.order).toEqual(['create', 'refresh', 'go', 'start']));
    expect(h.go).toHaveBeenCalledWith(expect.stringContaining('c1'));
  });

  it('Get a link for later: create, refresh, show the link, no call', async () => {
    await openMenu();
    await userEvent.click(await screen.findByText('Get a link for later'));
    expect(await screen.findByTestId('meeting-link')).toHaveTextContent('https://x.test/m/CODE');
    expect(h.order).toEqual(['create', 'refresh']);
    expect(h.start).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Invite by email' })).toBeTruthy();
  });
});

describe('P1748 New meeting button while creating', () => {
  it('the New meeting button is disabled until the meeting exists', async () => {
    let finish!: (v: { conversationId: string; code: string }) => void;
    h.svc.createMeeting.mockImplementation(() => new Promise((r) => (finish = r)));
    await openMenu();
    await userEvent.click(await screen.findByText('Get a link for later'));
    await waitFor(() => expect(screen.getByLabelText('New meeting', { selector: 'button' })).toBeDisabled());
    await act(async () => finish({ conversationId: 'c1', code: 'CODE' }));
    await waitFor(() => expect(screen.getByLabelText('New meeting', { selector: 'button' })).not.toBeDisabled());
  });
});

describe('P1748 ready card', () => {
  // P1748 /finish round 11: a new link made elsewhere must not leave the open card copying the dead one.
  it('after Make a new link, the open ready card shows the new link', async () => {
    let current = 'CODE';
    h.svc.getMeetingInfo.mockImplementation(async () => ({ code: current, isHost: true, members: 1, cap: 8 }));
    h.svc.makeNewMeetingLink.mockImplementation(async () => (current = 'CODE2'));
    markMeetingReady('c1');
    render(<><MeetingReadyCard conversationId="c1" /><MeetingLinkDialog conversationId="c1" onClose={() => {}} /></>);
    const card = await screen.findByTestId('meeting-ready-card');
    await waitFor(() => expect(card).toHaveTextContent('https://x.test/m/CODE'));
    await userEvent.click(await screen.findByRole('button', { name: 'Make a new link' }));
    await waitFor(() => expect(card).toHaveTextContent('https://x.test/m/CODE2'));
  });

  it('shows for the host and hides on Close', async () => {
    markMeetingReady('c1');
    render(<MeetingReadyCard conversationId="c1" />);
    expect(await screen.findByText("Your meeting's ready")).toBeTruthy();
    expect(screen.getByText('People who open the link wait until you let them in.')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('meeting-ready-card')).toBeNull();
  });

  it('never shows for a non-host', async () => {
    h.svc.getMeetingInfo.mockResolvedValue({ code: 'CODE', isHost: false, members: 2, cap: 8 });
    markMeetingReady('c1');
    render(<MeetingReadyCard conversationId="c1" />);
    await waitFor(() => expect(h.svc.getMeetingInfo).toHaveBeenCalled());
    expect(screen.queryByText("Your meeting's ready")).toBeNull();
  });
});

describe('P1748 invite dialog', () => {
  const cases: Array<[string, string]> = [
    ['too_many', "You've sent a lot of invites. Try again later."],
    ['full', 'This meeting is full'],
    ['not_allowed', 'Only the host can invite people.'],
    ['bad_email', "That doesn't look like an email address."],
    ['failed', "Couldn't send the invite. Please try again."],
  ];
  it.each(cases)('maps %s to its message', async (result, text) => {
    h.svc.sendMeetingInvite.mockResolvedValue(result);
    render(<InviteByEmailDialog conversationId="c1" onClose={() => {}} />);
    await userEvent.type(screen.getByLabelText('Email address'), 'guest@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(await screen.findByText(text)).toBeTruthy();
  });

  it('sent says who and clears the field', async () => {
    h.svc.sendMeetingInvite.mockResolvedValue('sent');
    render(<InviteByEmailDialog conversationId="c1" onClose={() => {}} />);
    const input = screen.getByLabelText('Email address') as HTMLInputElement;
    await userEvent.type(input, 'guest@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(await screen.findByText('Invite sent to guest@example.com')).toBeTruthy();
    expect(input.value).toBe('');
  });

  it('Send invite is disabled while the invite is sending, then comes back', async () => {
    let finish!: (v: string) => void;
    h.svc.sendMeetingInvite.mockImplementation(() => new Promise((r) => (finish = r)));
    render(<InviteByEmailDialog conversationId="c1" onClose={() => {}} />);
    await userEvent.type(screen.getByLabelText('Email address'), 'guest@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(screen.getByRole('button', { name: 'Send invite' })).toBeDisabled();
    await act(async () => finish('sent'));
    expect(screen.getByRole('button', { name: 'Send invite' })).not.toBeDisabled();
  });

  it('a malformed address is refused on press without calling the server', async () => {
    render(<InviteByEmailDialog conversationId="c1" onClose={() => {}} />);
    await userEvent.type(screen.getByLabelText('Email address'), 'nope');
    await userEvent.click(screen.getByRole('button', { name: 'Send invite' }));
    expect(await screen.findByText("That doesn't look like an email address.")).toBeTruthy();
    expect(h.svc.sendMeetingInvite).not.toHaveBeenCalled();
  });
});
