/**
 * @file p1946-call-back-page.test.tsx
 * @description P1946: the page behind the request email. It shows who asks, the topic and one button, and rings only when that is
 * pressed; without a standing request, or where no call can be made, the chat opens instead.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CallContextValue } from '@/app/contexts/call-context';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { forgetPress, keepPress } from '@/lib/call-back-press';
import { resetOfferReads } from '@/app/pages/chat/call/call-offer-reads';
import { assertOnePrimary } from './p955-assertions';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

const h = vi.hoisted(() => ({
  ctx: { value: null as unknown },
  ios: { value: false },
  offered: { value: true as boolean | null },
  request: { value: null as unknown, error: null as { message: string } | null, hangs: false },
  filters: [] as unknown[][],
}));
vi.mock('@/lib/supabase', () => {
  const q: Record<string, unknown> = {};
  for (const f of ['select', 'eq', 'is']) q[f] = (...a: unknown[]) => { if (f !== 'select') h.filters.push(a); return q; };
  q.maybeSingle = () => h.request.hangs ? new Promise(() => {}) : Promise.resolve({ data: h.request.value, error: h.request.error });
  return { supabase: { from: () => q } };
});
vi.mock('@/lib/mixpanel', () => ({ analytics: { track: vi.fn(), stopSessionRecording: vi.fn() } }));
vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => h.ctx.value as CallContextValue | null }));
vi.mock('@/app/data/chat-calls', async (orig) => ({ ...(await orig<object>()), callOffered: () => Promise.resolve(h.offered.value) }));
vi.mock('@/lib/device/is-ios', () => ({ isIOSDevice: () => h.ios.value }));

import CallBackPage from '@/app/pages/chat/call/CallBackPage';

const dm = (over: object = {}) => ({ conversationId: 'c1', kind: 'dm', canSend: true, other: { id: 'u2', name: 'Alex Berg', slug: 'alex', avatarUrl: null, avatarColor: null }, ...over });
const request = (body = 'Can you call me? Suggested topic: tonight') => ({ id: 'm1', conversation_id: 'c1', author_id: 'u2', body, created_at: '2026-01-01T10:00:00Z', deleted_at: null, kind: 'message', call_request: true });

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}
function open(chats: object[] = [dm()], status = 'ready') {
  return render(
    <ChatContext.Provider value={{ userId: 'u1', chats, status } as never}>
      <MemoryRouter initialEntries={['/chats/c/c1/call']}>
        <Routes>
          <Route path="/chats/c/:conversationId/call" element={<CallBackPage />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </ChatContext.Provider>,
  );
}
const inTheChat = () => waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/chats/c/c1'));

beforeEach(() => {
  h.ctx.value = fakeCtx();
  h.ios.value = false;
  h.offered.value = true;
  h.request.value = request();
  h.request.error = null;
  h.request.hangs = false;
  h.filters.length = 0;
  resetOfferReads();
  forgetPress();
});

describe('P1946 the page behind the request email', () => {
  it('names the person and the topic, and rings nobody by itself', async () => {
    const { container } = open();
    expect(await screen.findByTestId('call-back-now')).toHaveTextContent('Call now');
    expect(screen.getByRole('heading')).toHaveTextContent('Alex Berg invites you to call them back');
    expect(screen.getByTestId('call-back-topic')).toHaveTextContent('Suggested topic: tonight');
    assertOnePrimary(container);
    expect(h.filters).toEqual(expect.arrayContaining([['conversation_id', 'c1'], ['author_id', 'u2'], ['call_request', true], ['deleted_at', null]]));
    expect((h.ctx.value as CallContextValue).ring).not.toHaveBeenCalled();
  });

  it('a press rings once, a voice call, with the chat underneath', async () => {
    open();
    fireEvent.click(await screen.findByTestId('call-back-now'));
    expect((h.ctx.value as CallContextValue).ring).toHaveBeenCalledTimes(1);
    expect((h.ctx.value as CallContextValue).ring).toHaveBeenCalledWith('c1', false);
    await inTheChat();
  });

  it('"Call now" pressed before the sign-in rings once, and never again when the page is opened later', async () => {
    keepPress('/chats/c/c1/call', 'call');
    const a = open();
    await inTheChat();
    expect((h.ctx.value as CallContextValue).ring).toHaveBeenCalledTimes(1);
    expect((h.ctx.value as CallContextValue).ring).toHaveBeenCalledWith('c1', false);
    a.unmount();
    open();
    expect(await screen.findByTestId('call-back-now')).toBeInTheDocument();
    expect((h.ctx.value as CallContextValue).ring).toHaveBeenCalledTimes(1);
  });

  it('"Open the chat" pressed before the sign-in opens the chat and rings nobody', async () => {
    keepPress('/chats/c/c1/call', 'chat');
    open();
    await inTheChat();
    expect((h.ctx.value as CallContextValue).ring).not.toHaveBeenCalled();
  });

  it.each([
    ['for another chat', () => keepPress('/chats/c/c2/call', 'call')],
    ['made over a minute ago', () => {
      const now = vi.spyOn(Date, 'now').mockReturnValue(Date.now() - 61_000);
      keepPress('/chats/c/c1/call', 'call');
      now.mockRestore();
    }],
    ['when a call elsewhere would have to end for it', () => {
      h.ctx.value = fakeCtx({ conversationId: 'c2', call: fakeCall({ status: 'in-call' }) });
      keepPress('/chats/c/c1/call', 'call');
    }],
  ])('a press %s rings nobody; the page shows its button', async (_what, given) => {
    given();
    open();
    expect(await screen.findByTestId('call-back-now')).toBeInTheDocument();
    expect((h.ctx.value as CallContextValue).ring).not.toHaveBeenCalled();
  });

  it('a press for a request that was withdrawn meanwhile opens the chat and rings nobody', async () => {
    h.request.value = null;
    keepPress('/chats/c/c1/call', 'call');
    open();
    await inTheChat();
    expect((h.ctx.value as CallContextValue).ring).not.toHaveBeenCalled();
  });

  it('without a topic there is no topic line; the chat is one press away', async () => {
    h.request.value = request('Can you call me?');
    open();
    fireEvent.click(await screen.findByTestId('call-back-chat'));
    expect(screen.queryByTestId('call-back-topic')).toBeNull();
    expect((h.ctx.value as CallContextValue).ring).not.toHaveBeenCalled();
    await inTheChat();
  });

  it('during a call it offers what the header does', async () => {
    h.ctx.value = fakeCtx({ conversationId: 'c2', call: fakeCall({ status: 'in-call' }) });
    const a = open();
    expect(await screen.findByTestId('call-back-now')).toHaveTextContent('Switch to this call');
    a.unmount();
    h.ctx.value = fakeCtx({ conversationId: 'c1', call: fakeCall({ status: 'in-call' }) });
    open();
    fireEvent.click(await screen.findByText('Return to call'));
    expect((h.ctx.value as CallContextValue).setScreenOpen).toHaveBeenCalledWith(true);
    expect((h.ctx.value as CallContextValue).ring).not.toHaveBeenCalled();
  });

  it('on an iPhone says calls are not available and offers the chat', async () => {
    h.ios.value = true;
    open();
    expect(await screen.findByText("Calls aren't available on iPhone yet. Write back instead.")).toBeInTheDocument();
    expect(screen.queryByTestId('call-back-now')).toBeNull();
    expect(screen.getByTestId('call-back-chat')).toBeInTheDocument();
  });

  it('waits while the chats are still loading', () => {
    open([], 'loading');
    expect(screen.queryByTestId('where')).toBeNull();
    expect(screen.queryByTestId('call-back')).toBeNull();
  });

  it('opens the chat when the request is not answered within 10 seconds', async () => {
    vi.useFakeTimers();
    try {
      h.request.hangs = true;
      open();
      await act(async () => { await vi.advanceTimersByTimeAsync(9_000); });
      expect(screen.queryByTestId('where')).toBeNull();
      await act(async () => { await vi.advanceTimersByTimeAsync(1_500); });
      expect(screen.getByTestId('where')).toHaveTextContent('/chats/c/c1');
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([
    ['the request was withdrawn', () => { h.request.value = null; }],
    ['ClarityPledge took its words down', () => { h.request.value = request('Removed by ClarityPledge'); }],
    ['the request cannot be read', () => { h.request.error = { message: 'down' }; }],
    ['no call can be made here', () => { h.offered.value = false; }],
    ['whether a call can be made is not known', () => { h.offered.value = null; }],
  ])('opens the chat when %s', async (_why, arrange) => {
    arrange();
    open();
    await inTheChat();
  });

  it.each([
    ['one blocked the other', [dm({ canSend: false })]],
    ['the account is gone', [dm({ other: null })]],
    ['it is a group', [dm({ kind: 'group' })]],
    ['the chat is not theirs', []],
  ])('opens the chat when %s', async (_why, chats) => {
    open(chats);
    await inTheChat();
    expect(h.filters).toEqual([]);
  });
});
