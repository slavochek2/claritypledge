/**
 * P1711 D24: the strip (CallBar). Hidden while the call screen is open, shown when a call is minimised, tapping its
 * name reopens the screen, and while ringing out the end button is Cancel and cancels the outgoing call.
 */
import { fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatSummary } from '@/app/data/chat-service';
import type { CallContextValue } from '@/app/contexts/call-context';

const h = vi.hoisted(() => ({ ctx: { value: null as unknown } }));
vi.mock('@/app/contexts/call-context', async (importActual) => ({
  ...(await importActual<typeof import('@/app/contexts/call-context')>()),
  useRoomCall: () => h.ctx.value as CallContextValue | null,
}));

import { CallBar } from '@/app/components/calls/CallBar';
import { ChatContext, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { CALL_HEADER_COPY, CALL_SCREEN_COPY } from '@/app/pages/chat/call/call-screen-copy';
import { ROOM_CALL_COPY } from '@/app/pages/chat/call/call-room-copy';
import { fakeCall, fakeCtx, fakeDirect } from './helpers/p1711-call-fakes';

const dm = { conversationId: 'c1', kind: 'dm', other: { name: 'Alex' } } as unknown as ChatSummary;
const remote = { identity: 'o', name: 'Alex', isLocal: false, isSpeaking: false, micMuted: false, video: null };
const show = (ctx: CallContextValue) => {
  h.ctx.value = ctx;
  return render(
    <ChatContext.Provider value={{ chats: [dm], goToChat: vi.fn() } as unknown as ChatContextValue}>
      <MemoryRouter><CallBar /></MemoryRouter>
    </ChatContext.Provider>,
  );
};
const inCall = (over: Partial<CallContextValue> = {}) =>
  fakeCtx({ conversationId: 'c1', call: fakeCall({ status: 'in-call', tiles: [remote] as never }), ...over });

beforeEach(() => {
  h.ctx.value = null;
});

describe('P1711 CallBar strip', () => {
  it('hidden while the call screen is open', () => {
    show(inCall({ screenOpen: true }));
    expect(screen.queryByTestId('call-bar')).toBeNull();
  });
  it('shown when in a call and minimised, with the chat name and the way back', () => {
    show(inCall({ screenOpen: false }));
    expect(screen.getByTestId('call-bar-label').textContent).toContain('Alex');
    // Test changed (P1863): the way back says "Return to call" in normal text; "Tap to return" is gone.
    const back = screen.getByTestId('call-bar-return');
    expect(back.getAttribute('aria-label')).toBe(`${CALL_HEADER_COPY.returnToCall}: Alex`);
    expect(back.textContent).toMatch(/^Return to callAlex/);
    expect(screen.getByTestId('call-bar-label').textContent).not.toContain(CALL_HEADER_COPY.returnToCall);
  });
  it('P1863 + P1857 D58: the bar is dark (was blue) with an arrow first, and a muted Mute is white with a dark icon', () => {
    show(inCall({ call: fakeCall({ status: 'in-call', muted: true, tiles: [remote] as never }) }));
    const back = screen.getByTestId('call-bar-return');
    expect(back.parentElement?.className).toContain('bg-neutral-900'); // P1857 D58: dark, no longer blue
    expect(back.parentElement?.className).not.toContain('blue');
    expect(screen.getByTestId('call-bar').innerHTML).not.toContain('green');
    expect(back.firstElementChild?.tagName.toLowerCase()).toBe('svg');
    expect(screen.getByTestId('call-bar-mute').className).toContain('bg-white text-zinc-900');
  });
  it('P1857 D58: the bar\'s row is the call screen\'s dark and carries no blue', () => {
    show(inCall({ screenOpen: false }));
    const row = screen.getByTestId('call-bar-return').parentElement?.className ?? '';
    expect(row).toContain('bg-neutral-900');
    expect(row).not.toMatch(/blue/);
  });
  it('tapping call-bar-return opens the call screen', () => {
    const ctx = inCall();
    show(ctx);
    fireEvent.click(screen.getByTestId('call-bar-return'));
    expect(ctx.setScreenOpen).toHaveBeenCalledWith(true);
  });
  // Test changed (P1920 D1): a one-on-one's end button is End call (it ends for both); groups keep Leave.
  it('in a direct call the end button is End call and leaves; Mute toggles the call mic', () => {
    const ctx = inCall();
    show(ctx);
    // P1920 D1: End call in a one-on-one
    expect(screen.getByTestId('call-bar-end').getAttribute('aria-label')).toBe(CALL_SCREEN_COPY.endCall);
    fireEvent.click(screen.getByTestId('call-bar-end'));
    expect(ctx.leave).toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('call-bar-mute'));
    expect(ctx.call.toggleMute).toHaveBeenCalled();
  });
  it('a group call says Leave', () => {
    const group = { conversationId: 'g1', kind: 'group', org: { name: 'Book club' } } as unknown as ChatSummary;
    h.ctx.value = fakeCtx({ conversationId: 'g1', call: fakeCall({ status: 'in-call', tiles: [] as never }) });
    render(
      <ChatContext.Provider value={{ chats: [group], goToChat: vi.fn() } as unknown as ChatContextValue}>
        <MemoryRouter><CallBar /></MemoryRouter>
      </ChatContext.Provider>,
    );
    expect(screen.getByTestId('call-bar-end').getAttribute('aria-label')).toBe(CALL_SCREEN_COPY.leave);
  });
  it('ringing out: the end button is Cancel and calls direct.closeOutgoing; Mute is the pre-call mute', () => {
    const direct = fakeDirect({ outgoing: { conversationId: 'c1', video: false, callId: 'call1', phase: 'ringing', refusal: null } });
    const ctx = fakeCtx({ direct });
    show(ctx);
    expect(screen.getByTestId('call-bar-label').textContent).toContain(CALL_SCREEN_COPY.ringing);
    const end = screen.getByTestId('call-bar-end');
    expect(end.getAttribute('aria-label')).toBe(CALL_SCREEN_COPY.cancel);
    fireEvent.click(end);
    expect(direct.closeOutgoing).toHaveBeenCalledTimes(1);
    expect(ctx.leave).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('call-bar-mute'));
    expect(direct.togglePreMute).toHaveBeenCalled();
    expect(ctx.call.toggleMute).not.toHaveBeenCalled();
    expect(screen.getByTestId('call-bar-mute').getAttribute('aria-label')).toBe(ROOM_CALL_COPY.mute);
  });
  it('an outcome (declined) still shows the strip, with Cancel but no Mute', () => {
    const direct = fakeDirect({ outgoing: { conversationId: 'c1', video: false, callId: 'call1', phase: 'declined', refusal: null } });
    show(fakeCtx({ direct }));
    expect(screen.getByTestId('call-bar-label').textContent).toContain(CALL_SCREEN_COPY.declined);
    expect(screen.queryByTestId('call-bar-mute')).toBeNull();
  });
  it('nothing when idle', () => {
    show(fakeCtx());
    expect(screen.queryByTestId('call-bar')).toBeNull();
  });
});
