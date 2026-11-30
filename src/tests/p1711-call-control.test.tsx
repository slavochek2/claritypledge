/**
 * P1711 D22, D24, D25: the header call buttons. A direct chat has Call and Video call, which ring; a group with a running
 * call has Join, which starts; in this chat's call (or ringing from it) the one button is Return to call.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { CallContextValue } from '@/app/contexts/call-context';

const h = vi.hoisted(() => ({ ctx: { value: null as unknown } }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));
vi.mock('@/app/data/chat-calls', () => ({ callOffered: () => Promise.resolve(true) }));
vi.mock('@/lib/device/is-ios', () => ({ isIOSDevice: () => false }));
const chatState = vi.hoisted(() => ({ subscribe: () => () => {} }));
vi.mock('@/app/pages/chat/chat-state', async (importActual) => ({
  ...(await importActual<typeof import('@/app/pages/chat/chat-state')>()),
  useChat: () => chatState,
}));

import { CallControl } from '@/app/pages/chat/call/CallControl';
import { resetOfferReads } from '@/app/pages/chat/call/call-offer-reads';
import { CALL_HEADER_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { chatCallRow, fakeCall, fakeCtx, fakeDirect } from './helpers/p1711-call-fakes';

const chat = (over: Partial<ChatSummary> = {}) => ({ conversationId: 'c1', kind: 'dm', other: { name: 'Alex' }, ...over }) as ChatSummary;
async function show(ctx: CallContextValue, c: ChatSummary = chat()) {
  h.ctx.value = ctx;
  const view = render(<CallControl chat={c} />);
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return view;
}

beforeEach(() => {
  h.ctx.value = null;
  resetOfferReads();
});

describe('P1711 CallControl (D22 direct, D25 group, D24 return)', () => {
  it('a direct chat shows Call and Video call, which ring audio and video', async () => {
    const ctx = fakeCtx();
    await show(ctx);
    expect(screen.getByTestId('chat-call-control').getAttribute('aria-label')).toBe(CALL_HEADER_COPY.call);
    expect(screen.getByTestId('chat-call-video').getAttribute('aria-label')).toBe(CALL_HEADER_COPY.videoCall);
    fireEvent.click(screen.getByTestId('chat-call-control'));
    expect(ctx.ring).toHaveBeenLastCalledWith('c1', false);
    fireEvent.click(screen.getByTestId('chat-call-video'));
    expect(ctx.ring).toHaveBeenLastCalledWith('c1', true);
    expect(ctx.start).not.toHaveBeenCalled(); // a direct chat never starts a room call from the header
  });
  it('a direct chat in a call elsewhere: Call reads Switch to this call and still rings', async () => {
    const ctx = fakeCtx({ conversationId: 'other', call: fakeCall({ status: 'in-call' }) });
    await show(ctx);
    expect(screen.getByTestId('chat-call-control').getAttribute('aria-label')).toBe(ROOM_CALL_COPY.switchToThis);
    fireEvent.click(screen.getByTestId('chat-call-control'));
    expect(ctx.ring).toHaveBeenCalledWith('c1', false);
  });
  it('a group with a running call shows Join, and Join starts the call', async () => {
    const ctx = fakeCtx({ running: new Map([['c1', chatCallRow({ id: 'r1', ringUntil: null })]]) });
    await show(ctx, chat({ kind: 'group' }));
    const btn = screen.getByTestId('chat-call-control');
    expect(btn.getAttribute('data-label')).toBe('join');
    expect(btn.getAttribute('aria-label')).toBe(ROOM_CALL_COPY.joinCall);
    expect(screen.queryByTestId('chat-call-video')).toBeNull();
    fireEvent.click(btn);
    expect(ctx.start).toHaveBeenCalledWith('c1');
    expect(ctx.ring).not.toHaveBeenCalled();
  });
  it('a group with no running call shows Call, and it starts the call', async () => {
    const ctx = fakeCtx();
    await show(ctx, chat({ kind: 'group' }));
    expect(screen.getByTestId('chat-call-control').getAttribute('data-label')).toBe('call');
    fireEvent.click(screen.getByTestId('chat-call-control'));
    expect(ctx.start).toHaveBeenCalledWith('c1');
  });
  it('in this chat\'s call: one Return to call button that reopens the call screen', async () => {
    const ctx = fakeCtx({ conversationId: 'c1', call: fakeCall({ status: 'in-call' }) });
    await show(ctx);
    expect(screen.queryByTestId('chat-call-control')).toBeNull();
    expect(screen.queryByTestId('chat-call-video')).toBeNull();
    const back = screen.getByTestId('chat-call-return');
    expect(back.getAttribute('aria-label')).toBe(CALL_HEADER_COPY.returnToCall);
    fireEvent.click(back);
    expect(ctx.setScreenOpen).toHaveBeenCalledWith(true);
  });
  it('ringing out from this chat also shows Return to call', async () => {
    const direct = fakeDirect({ outgoing: { conversationId: 'c1', video: false, callId: 'call1', phase: 'calling', refusal: null } });
    await show(fakeCtx({ direct }));
    expect(screen.getByTestId('chat-call-return')).toBeTruthy();
  });
});
