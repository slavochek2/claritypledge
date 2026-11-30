/**
 * P1711 review round 127 (Codex 3, Opus R1): a change of signed-in account forgets the call, through the mounted wrapper as
 * the app runs it. The account is the session's, as the call and chat providers read it: the cached profile can stay the
 * previous person's across a switch, so it would miss one (Opus R1). Built from the round 127 Opus probe.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act } from '@testing-library/react';
import type { ReactNode } from 'react';

const h = vi.hoisted(() => ({
  ctx: null as unknown,
  start: null as unknown as ReturnType<typeof vi.fn>,
  user: { id: 'me' } as { id: string } | null,
  session: { user: { id: 'me' } } as { user: { id: string } } | null,
}));
vi.mock('@/auth', () => ({ useAuth: () => ({ user: h.user, session: h.session }) }));
vi.mock('@/app/contexts/call-context', () => ({
  useRoomCall: () => h.ctx,
  callBusy: (s: string) => ['joining', 'in-call', 'reconnecting', 'leaving'].includes(s),
}));
vi.mock('@/app/pages/chat/ChatTranscribe', async () => {
  const m = await import('@/app/contexts/call-auto-transcribe');
  return {
    CallAutoTranscribePart: () => {
      const c = h.ctx as { call: { status: string } } | null;
      m.useAutoTranscribe({
        inCall: !!c && c.call.status === 'in-call',
        live: { roomId: 'room-1', roomCode: 'ABC', starterName: 'Ada', recordingCount: 1, iAmRecording: false, recordingIds: ['a'], stoppedIds: [], roomCreatedAt: null },
        people: [{ id: 'me', name: 'ME' }, { id: 'a', name: 'Ada' }], me: 'me', myRoomId: null, recordingElsewhere: false,
        micLost: false, muted: false, starting: false, start: h.start as never, stop: () => {},
      });
      return null;
    },
  };
});
import { CallAutoTranscribe } from '@/app/components/calls/CallAutoTranscribe';
import { ChatContext } from '@/app/pages/chat/chat-state';
import { _resetAutoTranscribeForTesting } from '@/app/contexts/call-auto-transcribe';

const chats = { chats: [{ conversationId: 'X' }] } as never;
const Wrap = ({ children }: { children: ReactNode }) => <ChatContext.Provider value={chats}>{children}</ChatContext.Provider>;
const T = () => <Wrap><CallAutoTranscribe /></Wrap>;
const busy = { conversationId: 'X', call: { status: 'in-call' } };
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 30)); });

beforeEach(() => {
  _resetAutoTranscribeForTesting();
  h.start = vi.fn(async () => true);
  h.user = { id: 'me' };
  h.session = { user: { id: 'me' } };
  h.ctx = null;
});

describe('P1711 a change of account forgets the call', () => {
  it('a sign-out remounts the layer; signed back in, the next call joins the room still recording', async () => {
    h.ctx = busy;
    const v = render(<T />);
    await settle();
    expect(h.start).toHaveBeenCalledTimes(1);
    v.unmount();                                   // the account epoch remounts the layer; the call is left
    h.ctx = null; h.user = null; h.session = null;
    const w = render(<T />);
    await settle();
    h.user = { id: 'me' }; h.session = { user: { id: 'me' } }; w.rerender(<T />);
    h.ctx = busy; w.rerender(<T />);
    await settle();
    expect(h.start).toHaveBeenCalledTimes(2);
  });

  it('a switch to another account and back, with the first profile still cached, forgets it too (Opus R1)', async () => {
    h.ctx = busy;
    const v = render(<T />);
    await settle();
    v.unmount();
    h.ctx = null; h.session = { user: { id: 'other' } };   // the profile stays this person's: the other one never loaded
    const w = render(<T />);
    await settle();
    h.session = { user: { id: 'me' } }; w.rerender(<T />);
    h.ctx = busy; w.rerender(<T />);
    await settle();
    expect(h.start).toHaveBeenCalledTimes(2);
  });

  it('control: a token refresh (a new session object, the same account) forgets nothing mid-call', async () => {
    h.ctx = busy;
    const v = render(<T />);
    await settle();
    h.session = { user: { id: 'me' } }; v.rerender(<T />);
    await settle();
    expect(h.start).toHaveBeenCalledTimes(1);
  });
});
