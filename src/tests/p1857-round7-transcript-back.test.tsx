/**
 * P1857 round 7, D103 (founder, on the transcript page during a call: "why another back button?!"): while the "Return to call" bar is on screen it is the one way back,
 * and the transcript page's own Back is not drawn. With no call the page's Back shows. The page's actions keep their place on the right either way.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const call = vi.hoisted(() => ({ value: null as null | Record<string, unknown>, mode: 'in-call' as string | null }));
vi.mock('@/lib/supabase', () => ({ supabase: { from: vi.fn() } }));
vi.mock('@/app/contexts/room-capture-context', () => ({ useRoomCapture: () => ({ eventId: null, roomId: 'r1', conversationId: 'chat-1' }) }));
vi.mock('@/app/contexts/call-context', async (orig) => ({ ...(await orig<object>()), useRoomCall: () => call.value }));
vi.mock('@/app/pages/chat/use-chat-home', () => ({ useRecordingOff: () => true }));
// The strip's own model (call-screen-model.ts) is not under test here: what it says the strip shows is.
vi.mock('@/app/components/calls/call-screen-model', async (orig) => ({ ...(await orig<object>()), screenModel: () => (call.mode ? { mode: call.mode } : null) }));
vi.mock('@/app/components/layout/focus-header', () => ({ FocusHeader: () => <button type="button" data-testid="page-back">Back</button> }));
vi.mock('@/app/components/session/capture-chat-link', () => ({ CaptureChatLink: () => null }));

import { ChatContext } from '@/app/pages/chat/chat-state';
import { TranscribeRoomTop } from '@/app/pages/transcribe-room-event-links';

afterEach(cleanup);
beforeEach(() => { call.value = null; call.mode = 'in-call'; });

const draw = (running = true) => render(
  <MemoryRouter>
    <ChatContext.Provider value={{ chats: [] } as never}>
      <TranscribeRoomTop running={running} fallback="/x" actions={<button type="button" data-testid="page-action">Stop</button>} />
    </ChatContext.Provider>
  </MemoryRouter>,
);
const inCall = { screenOpen: false, call: { status: 'in-call' }, direct: { outgoing: null }, dismissed: false, lastConversationId: 'chat-1' };

describe('P1857 round 7, D103: the transcript page gives way to the call bar', () => {
  it('no call: the page\'s own Back shows', () => {
    draw();
    expect(screen.getByTestId('page-back')).toBeTruthy();
  });

  it('a call whose bar is on screen: no page Back, and the actions stay', () => {
    call.value = inCall;
    draw();
    expect(screen.queryByTestId('page-back')).toBeNull();
    expect(screen.getByTestId('page-action').parentElement!.className).toContain('ml-auto');
  });

  it('the same in the ended and read-only views (running false)', () => {
    call.value = inCall;
    draw(false);
    expect(screen.queryByTestId('page-back')).toBeNull();
  });

  it('the call screen open, so no bar: the page Back shows', () => {
    call.value = { ...inCall, screenOpen: true };
    draw();
    expect(screen.getByTestId('page-back')).toBeTruthy();
  });

  it('a ringing outgoing call counts as the bar; a refused one draws no bar, so the page Back shows', () => {
    call.value = { ...inCall, call: { status: 'idle' }, direct: { outgoing: { phase: 'ringing' } } };
    call.mode = 'ringing';
    draw();
    expect(screen.queryByTestId('page-back')).toBeNull();
    cleanup();
    call.mode = 'refused';
    draw();
    expect(screen.getByTestId('page-back')).toBeTruthy();
  });

  it('a call that ended draws no strip: the page Back shows', () => {
    call.value = inCall;
    call.mode = 'ended';
    draw();
    expect(screen.getByTestId('page-back')).toBeTruthy();
  });

  it('a failed call: its end message has no way back, so the page Back shows', () => {
    call.value = { ...inCall, call: { status: 'failed', failure: 'x' } };
    draw();
    expect(screen.getByTestId('page-back')).toBeTruthy();
  });
});
