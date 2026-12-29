/**
 * @file p1946-request-a-call.test.tsx
 * @description P1946: asking someone in a one-to-one chat to call. The menu item (only there, and what it says within the 7
 * days), the box (its words, the line about devices, a failed send), and the card (a Call button that follows the header's,
 * for the person asked only; my own card; iPhone; blocked). The server's rules are in scripts/test-p1946-request-a-call.sql.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { ChatMessage, ChatSummary } from '@/app/data/chat-service';
import { mapMessageRow, type ChatMessageRow } from '@/app/data/chat-mappers';

const h = vi.hoisted(() => ({
  ctx: { value: null as unknown },
  ios: { value: false },
  rpc: vi.fn(),
  offered: { value: true },
  chat: { value: {} as Record<string, unknown> },
}));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: h.rpc } }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));
vi.mock('@/app/data/chat-calls', () => ({ callOffered: () => Promise.resolve(h.offered.value) }));
vi.mock('@/lib/device/is-ios', () => ({ isIOSDevice: () => h.ios.value }));
vi.mock('@/app/pages/chat/chat-state', async (importActual) => ({
  ...(await importActual<typeof import('@/app/pages/chat/chat-state')>()),
  useChat: () => h.chat.value,
}));

import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { MessageContent } from '@/app/pages/chat/MessageContent';
import { RequestCallDialog } from '@/app/pages/chat/call/RequestCallDialog';
import { RequestCallMenuItem } from '@/app/pages/chat/call/RequestCallMenuItem';
import { editableWords, editErrorText, reachLine, requestLine } from '@/app/pages/chat/call/call-request';
import { readOffer, resetOfferReads } from '@/app/pages/chat/call/call-offer-reads';
import type { CallRequestState } from '@/app/data/chat-call-requests';
import { storedFromMessage } from '@/app/pages/chat/mention-text';
import { chatErrorText } from '@/app/pages/chat/chat-text';
import { assertOnePrimary } from './p955-assertions';
import { fakeCall, fakeCtx, fakeDirect } from './helpers/p1711-call-fakes';

const ME = 'u1';
const THEM = 'u2';
const dm = (over: Partial<ChatSummary> = {}) =>
  ({ conversationId: 'c1', kind: 'dm', canSend: true, other: { id: THEM, name: 'Alex Berg', slug: 'alex' }, ...over }) as ChatSummary;
const row = (over: Partial<ChatMessageRow> = {}): ChatMessageRow => ({
  id: 'm1', conversation_id: 'c1', author_id: THEM, body: 'Can you call me? Suggested topic: tonight', created_at: '2026-12-29T10:00:00Z', edited_at: null, deleted_at: null,
  reply_to_id: null, thread_root_id: null, forwarded_from_message_id: null, forward_snapshot: null, kind: 'message', attachment_kind: null, attachment_id: null, call_request: true, ...over,
}) as ChatMessageRow;
const stateRow = (over: Record<string, unknown> = {}) => ({ offered: true, last_id: null, next_at: null, phone: false, browsers: 0, browsers_not_ios: 0, emails: true, ...over });
const reach = (over: Partial<CallRequestState> = {}): CallRequestState => ({ offered: true, lastId: null, nextAt: null, phone: false, browsers: 0, browsersNotIos: 0, emails: true, emailed: false, mailsRequests: false, ...over });

beforeEach(() => {
  h.ctx.value = null;
  h.ios.value = false;
  h.offered.value = true;
  h.rpc.mockReset();
  h.chat.value = { userId: ME, authors: { [THEM]: { id: THEM, name: 'Alex Berg' } }, chats: [dm()] };
  resetOfferReads();
});

// ── The card ──────────────────────────────────────────────────────────────────────────────────────
/** `asked`: the header has asked whether I may call here (the card itself never asks). */
async function card(m: ChatMessage, { ctx = fakeCtx(), asked = true, inThread = false } = {}) {
  h.ctx.value = ctx;
  const view = render(<MessageContent server={m} note={<p>{m.body}</p>} inThread={inThread} />);
  if (asked) await act(async () => { await readOffer('c1', ctx.account); });
  return view;
}
const button = () => screen.queryByTestId('call-request-call');

describe('P1946 the card of the person asked', () => {
  it('says who invites, the topic, and one Call button with the first name, which rings a voice call', async () => {
    const ctx = fakeCtx();
    const { container } = await card(mapMessageRow(row()), { ctx });
    expect(screen.getByText('Suggested topic: tonight')).toBeInTheDocument();
    expect(screen.getByText('Alex Berg invites you to call them back')).toBeInTheDocument();
    expect(button()).toHaveTextContent('Call Alex');
    assertOnePrimary(container);
    expect(ctx.ring).not.toHaveBeenCalled(); // seeing it rings nobody
    fireEvent.click(button()!);
    expect(ctx.ring).toHaveBeenCalledTimes(1);
    expect(ctx.ring).toHaveBeenCalledWith('c1', false);
  });

  it('follows the header: Return to call, Switch to this call, and nothing while the call screen is open', async () => {
    const inCall = fakeCtx({ conversationId: 'c1', call: fakeCall({ status: 'in-call' }) });
    const a = await card(mapMessageRow(row()), { ctx: inCall });
    expect(button()).toHaveTextContent('Return to call');
    fireEvent.click(button()!);
    expect(inCall.setScreenOpen).toHaveBeenCalledWith(true);
    expect(inCall.ring).not.toHaveBeenCalled();
    a.unmount();
    const elsewhere = await card(mapMessageRow(row()), { ctx: fakeCtx({ conversationId: 'c2', call: fakeCall({ status: 'in-call' }) }) });
    expect(button()).toHaveTextContent('Switch to this call');
    elsewhere.unmount();
    const ringing = fakeDirect({ outgoing: { conversationId: 'c1', video: false, callId: 'k', phase: 'calling', refusal: null } });
    await card(mapMessageRow(row()), { ctx: fakeCtx({ direct: ringing, screenOpen: true }) });
    expect(button()).toBeNull();
    expect(screen.getByText('Suggested topic: tonight')).toBeInTheDocument();
  });

  it('has no button until the header offers a call here, and none when it does not', async () => {
    const a = await card(mapMessageRow(row()), { asked: false });
    expect(button()).toBeNull();
    a.unmount();
    h.offered.value = false;
    await card(mapMessageRow(row()));
    expect(button()).toBeNull();
    expect(screen.getByText('Suggested topic: tonight')).toBeInTheDocument();
  });

  it('has no button once either blocked the other', async () => {
    h.chat.value = { ...h.chat.value, chats: [dm({ canSend: false })] };
    await card(mapMessageRow(row()));
    expect(button()).toBeNull();
    expect(screen.getByText('Can you call me? Suggested topic: tonight')).toBeInTheDocument();
  });

  it('has no button once ClarityPledge has taken the message down', async () => {
    await card(mapMessageRow(row({ body: 'Removed by ClarityPledge' })));
    expect(screen.getByText('Removed by ClarityPledge')).toBeInTheDocument();
    expect(button()).toBeNull();
  });

  it('has no button on an ordinary message with the same words, a deleted request, or in a thread', async () => {
    const plain = await card(mapMessageRow(row({ call_request: false })));
    expect(button()).toBeNull();
    plain.unmount();
    expect(mapMessageRow(row({ deleted_at: '2026-12-29T11:00:00Z' })).callRequest).toBeUndefined();
    await card(mapMessageRow(row()), { inThread: true });
    expect(button()).toBeNull();
  });

  it('on an iPhone says calls are not available, with no button', async () => {
    h.ios.value = true;
    await card(mapMessageRow(row()));
    expect(screen.getByText("Calls aren't available on iPhone yet. Write back instead.")).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('keeps the first name as its owner writes it', async () => {
    h.chat.value = { ...h.chat.value, authors: { [THEM]: { id: THEM, name: 'Anne-Marie DeShawn' } } };
    await card(mapMessageRow(row()));
    expect(button()).toHaveTextContent('Call Anne-Marie');
  });

  it('a long name is cut inside the button', async () => {
    h.chat.value = { ...h.chat.value, authors: { [THEM]: { id: THEM, name: 'A'.repeat(90) } } };
    await card(mapMessageRow(row()));
    expect(button()!.className).toMatch(/max-w-full/);
    expect(button()!.className).toMatch(/min-h-11/);
    expect(button()!.querySelector('span')!.className).toMatch(/truncate/);
  });
});

describe('P1946 my own card', () => {
  it('says whom I asked and the topic; no button at all', async () => {
    await card(mapMessageRow(row({ author_id: ME })));
    expect(screen.getByText('You asked Alex Berg to call you back')).toBeInTheDocument();
    expect(screen.getByText('Suggested topic: tonight')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });

  it('says "Email sent" only for the request the email was about, and nothing when none went out', async () => {
    const own = () => mapMessageRow(row({ author_id: ME }));
    h.rpc.mockResolvedValue({ data: stateRow({ last_id: 'm1', emailed: true }), error: null });
    const a = await card(own());
    expect(await screen.findByText('We emailed Alex an invitation to call you back')).toBeInTheDocument();
    a.unmount();
    for (const data of [stateRow({ last_id: 'm1' }), stateRow({ last_id: 'another', emailed: true })]) {
      h.rpc.mockResolvedValue({ data, error: null });
      const { unmount } = await card(own());
      expect(screen.queryByTestId('call-request-emailed')).toBeNull();
      unmount();
    }
    h.rpc.mockResolvedValue({ data: null, error: { message: 'offline' } });
    await card(own());
    expect(screen.queryByTestId('call-request-emailed')).toBeNull();
  });

  it('says an email will go out for the first 10 minutes, then nothing if none did; and nothing where such emails are off', async () => {
    vi.useFakeTimers();
    try {
      const answered = () => act(async () => { await vi.advanceTimersByTimeAsync(0); });
      const soon = "We'll email Alex in a few minutes if the chat isn't opened";
      const fresh = () => mapMessageRow(row({ author_id: ME, created_at: new Date().toISOString() }));
      h.rpc.mockResolvedValue({ data: stateRow({ last_id: 'm1' }), error: null });
      const off = await card(fresh(), { asked: false });
      await answered();
      expect(screen.queryByTestId('call-request-will-email')).toBeNull();
      off.unmount();
      h.rpc.mockResolvedValue({ data: stateRow({ last_id: 'm1', mails_requests: true }), error: null });
      await card(fresh(), { asked: false });
      await answered();
      expect(screen.getByText(soon)).toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(9 * 60_000); });
      expect(screen.getByText(soon)).toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(2 * 60_000); });
      expect(screen.queryByText(soon)).toBeNull();
      expect(screen.queryByTestId('call-request-emailed')).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks again every minute while a fresh request may still be mailed, and never for an old one', async () => {
    vi.useFakeTimers();
    try {
      h.rpc.mockResolvedValue({ data: stateRow({ last_id: 'm1' }), error: null });
      const asks = () => h.rpc.mock.calls.filter(([fn]) => fn === 'chat_call_request_state').length;
      const fresh = await card(mapMessageRow(row({ author_id: ME, created_at: new Date().toISOString() })), { asked: false });
      expect(asks()).toBe(1);
      h.rpc.mockResolvedValue({ data: stateRow({ last_id: 'm1', emailed: true }), error: null });
      await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
      expect(screen.getByText('We emailed Alex an invitation to call you back')).toBeInTheDocument();
      await act(async () => { await vi.advanceTimersByTimeAsync(300_000); });
      expect(asks()).toBe(2); // told: no more questions
      fresh.unmount();
      h.rpc.mockClear();
      h.rpc.mockResolvedValue({ data: stateRow({ last_id: 'm1' }), error: null });
      await card(mapMessageRow(row({ author_id: ME, created_at: new Date(Date.now() - 3_600_000).toISOString() })), { asked: false });
      await act(async () => { await vi.advanceTimersByTimeAsync(300_000); });
      expect(asks()).toBe(1);
      // back in the app after the watch has ended: asked again, and told
      h.rpc.mockResolvedValue({ data: stateRow({ last_id: 'm1', emailed: true }), error: null });
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
      expect(screen.getByText('We emailed Alex an invitation to call you back')).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it('looks once at a request too old to be mailed; coming back to the app asks nothing more', async () => {
    h.rpc.mockResolvedValue({ data: stateRow({ last_id: 'm1' }), error: null });
    await card(mapMessageRow(row({ author_id: ME, created_at: new Date(Date.now() - 4 * 3_600_000).toISOString() })), { asked: false });
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(h.rpc.mock.calls.filter(([fn]) => fn === 'chat_call_request_state')).toHaveLength(1);
  });

  it('says once that it was edited, with a line or without one', async () => {
    const edited = '2026-12-29T11:00:00Z';
    const { unmount } = await card(mapMessageRow(row({ author_id: ME, body: 'Can you call me?', edited_at: edited })));
    expect(screen.getAllByTestId('edited-mark')).toHaveLength(1);
    unmount();
    await card(mapMessageRow(row({ author_id: ME, edited_at: edited })));
    expect(screen.getAllByTestId('edited-mark')).toHaveLength(1);
  });

  it('is the plain message once ClarityPledge has taken it down', async () => {
    await card(mapMessageRow(row({ author_id: ME, body: 'Removed by ClarityPledge' })));
    expect(screen.queryByText(/^You asked/)).toBeNull();
    expect(screen.getByText('Removed by ClarityPledge')).toBeInTheDocument();
  });
});

// ── The box ───────────────────────────────────────────────────────────────────────────────────────
const box = (known: CallRequestState | null = reach({ phone: true })) => {
  const onClose = vi.fn();
  const onSent = vi.fn();
  render(<MemoryRouter><RequestCallDialog conversationId="c1" name="Alex Berg" known={known} onClose={onClose} onSent={onSent} /></MemoryRouter>);
  return { onClose, onSent };
};

describe('P1946 the box', () => {
  it('names the person, says nothing about devices when a phone rings, and sends the line', async () => {
    h.rpc.mockResolvedValue({ data: row({ author_id: ME }), error: null });
    const { onClose, onSent } = box();
    expect(screen.getByRole('heading', { name: 'Ask Alex to call you back' })).toBeInTheDocument();
    expect(screen.queryByTestId('request-call-devices')).toBeNull();
    const input = screen.getByRole('textbox');
    expect(input).toHaveAttribute('maxlength', '200');
    fireEvent.change(input, { target: { value: 'tonight' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(onSent).toHaveBeenCalled();
    expect(h.rpc).toHaveBeenCalledTimes(1);
    expect(h.rpc).toHaveBeenCalledWith('request_chat_call', { p_conversation: 'c1', p_line: 'tonight', p_client_id: expect.any(String) });
  });

  it('a failed send keeps the words and tries again with the same key', async () => {
    h.rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } }).mockResolvedValueOnce({ data: row({ author_id: ME }), error: null });
    const { onClose } = box();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'tonight' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('textbox')).toHaveValue('tonight');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const [first, second] = h.rpc.mock.calls.map((c) => (c[1] as { p_client_id: string }).p_client_id);
    expect(second).toBe(first);
  });

  it('other words after a failed send are a new request, never dropped for the first ones', async () => {
    h.rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } })
      .mockResolvedValueOnce({ data: null, error: { message: 'chat: call already requested' } });
    box();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'tonight' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByRole('alert');
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'tomorrow' } });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('You already asked in the last 7 days.')).toBeInTheDocument();
    const [first, second] = h.rpc.mock.calls.map((c) => c[1]) as [{ p_client_id: string; p_line: string }, { p_client_id: string; p_line: string }];
    expect(second.p_line).toBe('tomorrow');
    expect(second.p_client_id).not.toBe(first.p_client_id);
  });

  it('so are words typed while the first send was still running', async () => {
    let fail = (_: unknown) => {};
    h.rpc.mockReturnValueOnce(new Promise((resolve) => { fail = resolve; })).mockResolvedValueOnce({ data: row({ author_id: ME }), error: null });
    const { onClose } = box();
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'tomorrow' } });
    await act(async () => fail({ data: null, error: { message: 'Failed to fetch' } }));
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    const ids = h.rpc.mock.calls.map((c) => (c[1] as { p_client_id: string }).p_client_id);
    expect(ids[1]).not.toBe(ids[0]);
  });

  it('two presses send once', async () => {
    h.rpc.mockReturnValue(new Promise(() => {}));
    box();
    const send = screen.getByRole('button', { name: 'Send' });
    fireEvent.click(send);
    fireEvent.click(send);
    expect(h.rpc).toHaveBeenCalledTimes(1);
  });

  it('a send that never answers is given up after 10 seconds, and trying again uses the same key', async () => {
    vi.useFakeTimers();
    try {
      h.rpc.mockReturnValue(new Promise(() => {}));
      box();
      fireEvent.click(screen.getByRole('button', { name: 'Send' }));
      await act(async () => { await vi.advanceTimersByTimeAsync(9_900); });
      expect(screen.queryByRole('alert')).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(200); });
      expect(screen.getByRole('alert')).toHaveTextContent('Could not send. Try again.');
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
      const ids = h.rpc.mock.calls.map((c) => (c[1] as { p_client_id: string }).p_client_id);
      expect(ids).toHaveLength(2);
      expect(ids[1]).toBe(ids[0]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('opened before the menu had its answer, it reads once itself', async () => {
    h.rpc.mockResolvedValue({ data: stateRow(), error: null });
    box(null);
    expect(await screen.findByTestId('request-call-devices')).toHaveTextContent('Keep ClarityPledge open to get the call.');
    expect(h.rpc).toHaveBeenCalledTimes(1);
    expect(h.rpc).toHaveBeenCalledWith('chat_call_request_state', { p_conversation: 'c1' });
  });
});

describe('P1946 what can ring me', () => {
  it.each([
    [reach({ phone: true, browsers: 2 }), false, null],
    [reach({ browsers: 1, browsersNotIos: 1 }), false, null],
    [reach({ browsers: 1 }), false, "Keep ClarityPledge open to get the call. If you miss it, we'll email you."],
    [reach(), false, "Keep ClarityPledge open to get the call. If you miss it, we'll email you."],
    [reach({ emails: false }), false, 'Keep ClarityPledge open to get the call.'],
    [reach({ phone: true }), true, "Calls don't ring on iPhone yet. Your other phone will ring."],
    [reach({ browsers: 2, browsersNotIos: 1 }), true, "Calls don't ring on iPhone yet. You can answer on your computer."],
    [reach({ browsers: 1 }), true, "Calls don't ring on iPhone yet. Keep ClarityPledge open on a computer to get the call. If you miss it, we'll email you."],
  ])('%j on iPhone %s: %s', (s, ios, text) => {
    expect(reachLine(s, ios)).toBe(text);
  });
});

// ── The menu ──────────────────────────────────────────────────────────────────────────────────────
async function menu(chat: ChatSummary) {
  const onRequest = vi.fn();
  const onJumpTo = vi.fn();
  render(
    <DropdownMenu>
      <DropdownMenuTrigger>More</DropdownMenuTrigger>
      <DropdownMenuContent><RequestCallMenuItem chat={chat} onRequest={onRequest} onJumpTo={onJumpTo} /></DropdownMenuContent>
    </DropdownMenu>,
  );
  expect(h.rpc).not.toHaveBeenCalled(); // nothing is read until the menu opens
  await userEvent.click(screen.getByText('More'));
  return { onRequest, onJumpTo };
}

describe('P1946 the menu item', () => {
  it('opens the box with what it read', async () => {
    h.rpc.mockResolvedValue({ data: stateRow({ phone: true }), error: null });
    const { onRequest } = await menu(dm());
    const item = await screen.findByTestId('request-call-item');
    expect(item).toHaveTextContent(/^Request a call back$/);
    await userEvent.click(item);
    expect(onRequest).toHaveBeenCalledWith(expect.objectContaining({ phone: true }));
  });

  it('works when the read fails', async () => {
    h.rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    const { onRequest } = await menu(dm());
    await userEvent.click(await screen.findByTestId('request-call-item'));
    expect(onRequest).toHaveBeenCalledWith(null);
  });

  it('within the 7 days says when I can ask again and goes to my last request', async () => {
    h.rpc.mockResolvedValue({ data: stateRow({ next_at: '2027-01-05T12:00:00Z', last_id: 'm9' }), error: null });
    const { onRequest, onJumpTo } = await menu(dm());
    await userEvent.click(await screen.findByText('You can ask again on 5 January'));
    expect(onJumpTo).toHaveBeenCalledWith('m9');
    expect(onRequest).not.toHaveBeenCalled();
  });

  it('after I deleted that request it still says when, and does nothing', async () => {
    h.rpc.mockResolvedValue({ data: stateRow({ next_at: '2027-01-05T12:00:00Z' }), error: null });
    const { onRequest, onJumpTo } = await menu(dm());
    await screen.findByText('You can ask again on 5 January');
    expect(screen.getByTestId('request-call-item')).toHaveAttribute('aria-disabled', 'true');
    expect(onRequest).not.toHaveBeenCalled();
    expect(onJumpTo).not.toHaveBeenCalled();
  });

  it.each([
    ['a group', dm({ kind: 'group' })],
    ['a meeting', dm({ kind: 'circle' })],
    ['an event', dm({ kind: 'event' })],
    ['the mirror', dm({ kind: 'mirror' })],
    ['a blocked chat', dm({ canSend: false })],
    ['a deleted account', dm({ other: { id: null, name: 'Deleted user', slug: null, avatarUrl: null, avatarColor: null } })],
  ])('is not in %s, and reads nothing', async (_n, c) => {
    await menu(c);
    expect(screen.queryByTestId('request-call-item')).toBeNull();
    expect(h.rpc).not.toHaveBeenCalled();
  });

  it('is not there when the server does not offer it (an agent)', async () => {
    h.rpc.mockResolvedValue({ data: { offered: false }, error: null });
    await menu(dm());
    await waitFor(() => expect(screen.queryByTestId('request-call-item')).toBeNull());
  });
});

// ── Words ─────────────────────────────────────────────────────────────────────────────────────────
describe('P1946 words', () => {
  it('editing a request offers only my line; any other message whole', () => {
    const m = mapMessageRow(row());
    expect(editableWords(m, 'Can you call me? tonight')).toBe('tonight');
    expect(editableWords(m, 'Can you call me?')).toBe('');
    expect(editableWords(mapMessageRow(row({ call_request: false })), 'Can you call me? tonight')).toBe('Can you call me? tonight');
    const tag = { id: '00000000-0000-4000-8000-000000000001', name: 'Alex Berg', at: 21 };
    expect(editableWords(m, storedFromMessage('Can you call me? ask @Alex Berg', [tag]))).toBe(`ask <@${tag.id}|Alex Berg>`);
    expect(editableWords(m, 'Can you call me? Suggested topic: tonight')).toBe('tonight');
    expect(requestLine(null)).toBe('');
  });
  it('says why an edit or a request was refused', () => {
    expect(editErrorText(new Error('chat edit_chat_message failed: chat: call request too long'))).toBe('That is too long (200 characters at most).');
    expect(editErrorText(new Error('chat edit_chat_message failed: chat: empty message'))).toBe('A message cannot be empty.');
    expect(chatErrorText(new Error('chat request_chat_call failed: chat: call already requested'))).toBe('You already asked in the last 7 days.');
    expect(chatErrorText(new Error('chat request_chat_call failed: chat: a call can only be requested in a one-to-one chat'))).toBe("You can't ask for a call in this chat.");
    expect(chatErrorText(new Error('chat request_chat_call failed: chat: call request too long'))).toBe('That is too long (200 characters at most).');
  });
});
