/**
 * P1865 review round 2: what a host mute and a host removal show on each surface the person can be on, asserted through
 * the surface itself: the minimised call bar, the floating window and the full call screen's end offer.
 */
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { CallContextValue } from '@/app/contexts/call-context';
import type { UseCall } from '@/lib/calls/use-call';

const h = vi.hoisted(() => ({ ctx: { value: null as unknown } }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));

import { CallBar } from '@/app/components/calls/CallBar';
import { FloatingCallView } from '@/app/components/calls/CallFloatingWindow';
import { AfterEndOffer } from '@/app/components/calls/AfterLeaveActions';
import { AFTER_LEAVE_COPY } from '@/app/components/calls/call-screen-model';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { fakeCall, fakeCtx } from './helpers/p1711-call-fakes';

const meeting = { conversationId: 'c1', kind: 'circle', title: 'Team' } as unknown as ChatSummary;
const remote = { identity: 'o', name: 'Alex', isLocal: false, isSpeaking: false, micMuted: false, video: null };
const bar = (ctx: CallContextValue) => {
  h.ctx.value = ctx;
  return render(
    <ChatContext.Provider value={{ chats: [meeting], goToChat: vi.fn() } as unknown as ChatContextValue}>
      <MemoryRouter><CallBar /></MemoryRouter>
    </ChatContext.Provider>,
  );
};
const inCall = (over: Partial<UseCall>) =>
  fakeCtx({ conversationId: 'c1', lastConversationId: 'c1', call: fakeCall({ status: 'in-call', tiles: [remote] as never, ...over }) });
const removed = (over: Partial<CallContextValue> = {}) =>
  fakeCtx({
    lastConversationId: 'c1',
    call: fakeCall({ status: 'failed', failure: 'removed' } as Partial<UseCall>),
    removedByHost: true,
    held: false,
    running: new Map([['c1', { id: 'call-1' }]]) as never,
    ...over,
  });

beforeEach(() => {
  h.ctx.value = null;
});

describe('P1865: the host mute is explained on the minimised bar and in the floating window', () => {
  it('bar: the spec sentence while host-muted; nothing once they unmute or for their own mute', () => {
    const { unmount } = bar(inCall({ muted: true, hostMuted: true }));
    expect(screen.getByTestId('call-bar-host-muted').textContent).toBe(ROOM_CALL_COPY.hostMuted);
    unmount();
    const own = bar(inCall({ muted: true, hostMuted: false }));
    expect(screen.queryByTestId('call-bar-host-muted')).toBeNull();
    own.unmount();
    bar(inCall({ muted: false, hostMuted: true }));
    expect(screen.queryByTestId('call-bar-host-muted')).toBeNull();
  });

  it('floating window: the same sentence, only while host-muted', () => {
    const call = fakeCall({ status: 'in-call', muted: true, hostMuted: true, sharing: false, sharePending: false, toggleShare: vi.fn() } as Partial<UseCall>);
    const { unmount } = render(<FloatingCallView call={call} onEnd={vi.fn()} shown={null} />);
    expect(screen.getByTestId('floating-call-host-muted').textContent).toBe(ROOM_CALL_COPY.hostMuted);
    unmount();
    render(<FloatingCallView call={{ ...call, hostMuted: false }} onEnd={vi.fn()} shown={null} />);
    expect(screen.queryByTestId('floating-call-host-muted')).toBeNull();
  });
});

describe('P1865: Rejoin after a host removal, through each surface', () => {
  it('the minimised bar offers Rejoin next to the host sentence', () => {
    bar(removed());
    expect(screen.getByTestId('call-bar-end-message').textContent).toContain(ROOM_CALL_COPY.removedByHost);
    expect(screen.getByTestId('call-bar-removed-rejoin').textContent).toBe(AFTER_LEAVE_COPY.rejoin);
  });

  it('the bar offers no Rejoin when the removal was not confirmed as the host\'s', () => {
    bar(removed({ removedByHost: false }));
    expect(screen.queryByTestId('call-bar-removed-rejoin')).toBeNull();
  });

  it('the call screen\'s end offer shows Rejoin for a member (a guest gets the meeting offer: p1865-removed-rejoin)', () => {
    render(<MemoryRouter><AfterEndOffer ctx={removed()} /></MemoryRouter>);
    expect(screen.getByTestId('call-removed-rejoin').textContent).toBe(AFTER_LEAVE_COPY.rejoin);
  });
});
