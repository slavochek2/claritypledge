// @vitest-environment jsdom
/**
 * @file p1763-report-ui.test.tsx
 * @description P1763: the Report form and where it sits. The form sends nothing until Send, shows the reference,
 * and offers the chat block for a person. Report shows in a card's three-dots menu, a message's menu and a direct
 * chat's More menu for a signed-in viewer on someone else's item, and nowhere for one's own, a signed-out
 * viewer, a system line or a group chat. Opening a menu sends no request.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase', () => ({ supabase: { rpc } }));
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn() } }));
vi.mock('@/app/pages/chat/chat-hooks', () => ({ useChatNavigate: () => vi.fn() }));
vi.mock('@/app/pages/chat/use-my-round-threads', () => ({ useMyRoundThreads: () => [] }));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'u1', name: 'Ann' } }) }));
vi.mock('@/app/data/chat-live-transcription', () => ({ getChatLiveTranscription: () => Promise.resolve(null) }));

import { ReportDialog } from '@/app/components/report/report-dialog';
import { CardMenu } from '@/app/components/shared/card-footer-controls';
import { buildMenuItems, type MenuContext } from '@/app/pages/chat/message-menu-items';
import { ConversationTop } from '@/app/pages/chat/MyRounds';
import { canReport } from '@/app/data/reports';
import type { ChatMessage } from '@/app/data/chat-service';
import type { ChatSummary } from '@/app/data/chat-mappers';
import type { HeaderActions } from '@/app/pages/chat/ConversationHeader';

const sentReply = { ok: true, reference: 'R-1234', code: 'sent' };

beforeEach(() => {
  cleanup();
  rpc.mockReset();
});

describe('ReportDialog', () => {
  it('sends nothing on open, and offers Send only once a reason is chosen', () => {
    render(<ReportDialog open onOpenChange={vi.fn()} kind="story" itemId="s1" />);
    expect(rpc).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Send report' })).toBeNull();
    fireEvent.click(screen.getByLabelText('Spam or scam'));
    expect(screen.getByRole('button', { name: 'Send report' })).toBeEnabled();
  });

  it('caps the note at 1000 characters', () => {
    render(<ReportDialog open onOpenChange={vi.fn()} kind="story" itemId="s1" />);
    expect(screen.getByLabelText(/Anything we should know/)).toHaveAttribute('maxlength', '1000');
  });

  it('sends the kind, id, reason and note, then shows the reference', async () => {
    rpc.mockResolvedValue({ data: sentReply, error: null });
    render(<ReportDialog open onOpenChange={vi.fn()} kind="point" itemId="p1" />);
    fireEvent.click(screen.getByLabelText('Harassment or bullying'));
    fireEvent.change(screen.getByLabelText(/Anything we should know/), { target: { value: ' rude ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    await screen.findByText('Report sent');
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('submit_report', { p_kind: 'point', p_item_id: 'p1', p_reason: 'harassment', p_note: 'rude' });
    expect(screen.getByTestId('report-reference')).toHaveTextContent('R-1234');
    expect(screen.queryByText('Block this person')).toBeNull();
  });

  it('says the daily limit plainly, and keeps the form', async () => {
    rpc.mockResolvedValue({ data: { ok: false, reference: null, code: 'daily_limit' }, error: null });
    render(<ReportDialog open onOpenChange={vi.fn()} kind="story" itemId="s1" />);
    fireEvent.click(screen.getByLabelText('Something else'));
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/most reports allowed for today/);
    expect(screen.getByRole('button', { name: 'Send report' })).toBeInTheDocument();
  });

  it('gives a missing or hidden item one plain message', async () => {
    rpc.mockResolvedValue({ data: { ok: false, reference: null, code: 'not_available' }, error: null });
    render(<ReportDialog open onOpenChange={vi.fn()} kind="chat_message" itemId="m1" />);
    fireEvent.click(screen.getByLabelText('Spam or scam'));
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('no longer available');
  });

  it('shows a plain error when the request fails', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    render(<ReportDialog open onOpenChange={vi.fn()} kind="story" itemId="s1" />);
    fireEvent.click(screen.getByLabelText('Spam or scam'));
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not send the report');
  });

  it('for a person, offers the existing block after the report and calls it', async () => {
    rpc.mockResolvedValue({ data: sentReply, error: null });
    const onBlock = vi.fn(async () => undefined);
    render(<ReportDialog open onOpenChange={vi.fn()} kind="profile" itemId="u2" onBlock={onBlock} />);
    fireEvent.click(screen.getByLabelText('Spam or scam'));
    fireEvent.click(screen.getByRole('button', { name: 'Send report' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Block this person' }));
    await waitFor(() => expect(onBlock).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Blocked.')).toBeInTheDocument();
  });
});

describe('canReport', () => {
  it('needs a viewer, an author and two different people', () => {
    expect(canReport('a', 'b')).toBe(true);
    expect(canReport('a', 'a')).toBe(false);
    expect(canReport(undefined, 'b')).toBe(false);
    expect(canReport('a', undefined)).toBe(false);
  });
});

describe('CardMenu placement', () => {
  const open = (props: Partial<React.ComponentProps<typeof CardMenu>>) => {
    render(<CardMenu type="story" id="s1" {...props} />);
    fireEvent.pointerDown(screen.getByRole('button', { name: /More actions/ }), { button: 0, ctrlKey: false, pointerType: 'mouse' });
    return screen.getByRole('menu');
  };

  it('shows Report below Share for another person, and opening sends nothing', () => {
    const menu = open({ report: { authorId: 'a1', viewerId: 'v1' } });
    expect(within(menu).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Share', 'Report']);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('hides Report on one\'s own card', () => {
    const menu = open({ report: { authorId: 'v1', viewerId: 'v1' } });
    expect(within(menu).queryByText('Report')).toBeNull();
  });

  it('hides Report when signed out, and when no report prop is passed', () => {
    expect(within(open({ report: { authorId: 'a1', viewerId: undefined } })).queryByText('Report')).toBeNull();
    cleanup();
    expect(within(open({})).queryByText('Report')).toBeNull();
  });

  it('opens the form for the story when chosen', async () => {
    const user = userEvent.setup();
    render(<CardMenu type="story" id="s1" report={{ authorId: 'a1', viewerId: 'v1' }} />);
    await user.click(screen.getByRole('button', { name: /More actions/ }));
    await user.click(await screen.findByRole('menuitem', { name: 'Report' }));
    expect(await screen.findByText('Report this story')).toBeInTheDocument();
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe('message menu placement', () => {
  const server = (over: Record<string, unknown> = {}) => ({ id: 'm1', kind: 'message', authorId: 'a1', conversationId: 'c1', threadRootId: null, body: 'hi', ...over }) as unknown as ChatMessage;
  const ctx = (s: ChatMessage, over: Partial<MenuContext> = {}): MenuContext => ({
    server: s, live: true, privateHere: false, agent: false, mine: false, ownerOnly: false, noCopy: false, voiceNote: false, viewerId: 'v1',
    actions: { onReply: vi.fn(), onForward: vi.fn(), onReport: vi.fn() } as unknown as MenuContext['actions'], startEdit: vi.fn(), ...over,
  });
  const keys = (c: MenuContext) => buildMenuItems(c).map((i) => i.key);

  it('offers Report on another person\'s message, selecting it hands over the message', () => {
    const c = ctx(server());
    expect(keys(c)).toContain('report');
    buildMenuItems(c).find((i) => i.key === 'report')!.onSelect();
    expect(c.actions.onReport).toHaveBeenCalledWith(expect.objectContaining({ id: 'm1' }));
  });

  it('hides Report on one\'s own message, signed out, a system line, or the viewer\'s own mirror', () => {
    expect(keys(ctx(server({ authorId: 'v1' }), { mine: true }))).not.toContain('report');
    expect(keys(ctx(server(), { viewerId: null }))).not.toContain('report');
    expect(keys(ctx(server({ systemKind: 'round' })))).not.toContain('report');
    expect(keys(ctx(server(), { mirrorChat: { conversationId: 'c1' } }))).not.toContain('report');
  });

  it('is absent where the host passes no onReport', () => {
    expect(keys(ctx(server(), { actions: { onReply: vi.fn(), onForward: vi.fn() } as unknown as MenuContext['actions'] }))).not.toContain('report');
  });
});

describe('direct chat header placement', () => {
  const base = {
    title: null, org: null, event: null, ownerFirstName: null, lastMessage: null, unreadCount: 0, manualUnread: false, archived: false,
    lastReadAt: null, isPartner: false, membersSince: null, canSend: true, blockedByMe: false,
  } as const;
  const dm: ChatSummary = { ...base, conversationId: 'c-dm', kind: 'dm', other: { id: 'u2', name: 'Bo', slug: 'bo' } as ChatSummary['other'] };
  const group: ChatSummary = { ...base, conversationId: 'c-g', kind: 'group', other: null, org: { id: 'o1', slug: 'org', name: 'Org' } as ChatSummary['org'] };
  const actions: HeaderActions = { onBack: vi.fn(), onArchive: vi.fn(), onMarkUnread: vi.fn(), onBlock: vi.fn(), onUnblock: vi.fn(), onRename: vi.fn(), onReport: vi.fn() };
  const menuOf = (chat: ChatSummary, a: HeaderActions = actions) => {
    render(<MemoryRouter><ConversationTop summary={chat} blocked={false} actions={a} /></MemoryRouter>);
    fireEvent.pointerDown(screen.getByRole('button', { name: 'More' }), { button: 0, ctrlKey: false, pointerType: 'mouse' });
    return screen.getByRole('menu');
  };

  it('puts Report beside Block in a direct chat and calls onReport', () => {
    const menu = menuOf(dm);
    const names = within(menu).getAllByRole('menuitem').map((i) => i.textContent);
    expect(names.slice(-2)).toEqual(['Report', 'Block']);
    fireEvent.click(within(menu).getByRole('menuitem', { name: 'Report' }));
    expect(actions.onReport).toHaveBeenCalledTimes(1);
    // The header's own probes (points, transcription) call rpc; Report itself must send nothing.
    expect(rpc.mock.calls.map((c) => c[0])).not.toContain('submit_report');
  });

  it('has no Report in a group chat', () => {
    expect(within(menuOf(group)).queryByRole('menuitem', { name: 'Report' })).toBeNull();
  });
});
