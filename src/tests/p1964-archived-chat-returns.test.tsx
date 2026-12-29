/**
 * @file p1964-archived-chat-returns.test.tsx
 * @description P1964: a call I join brings an archived chat back to my Inbox, once, when I am connected. Through the real
 * ChatProvider, CallProvider and call state machine; the engine, the devices, the pass and the server calls are stand-ins.
 * The write is `set_chat_state` (setChatState): each test counts it.
 */
import { act, render } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { RoomEvent } from 'livekit-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (...args: unknown[]) => void;

const h = vi.hoisted(() => ({
  getMyChats: vi.fn(),
  setChatState: vi.fn(),
  toastError: vi.fn(),
  requestPass: vi.fn(),
  createRoom: vi.fn(),
  acquireMic: vi.fn(),
  ringCall: vi.fn(),
  respondCall: vi.fn(),
  guest: { value: false },
}));

vi.mock('@/auth', () => ({ useAuth: () => ({ user: { id: 'me', name: 'Me Test' }, session: { access_token: 't', user: { id: 'me', is_anonymous: h.guest.value } } }) }));
vi.mock('@/app/routes/home-readiness', () => ({ useHomeReadiness: () => ({ state: 'signed-in', retry: () => undefined }) }));
vi.mock('@/app/data/mirror-service', () => ({
  askMirror: vi.fn(), getMirrorAvailability: vi.fn().mockResolvedValue(false), getMirrorProfile: vi.fn().mockResolvedValue(null),
  listMirrorJobs: vi.fn().mockResolvedValue(new Map()), newMirrorFace: vi.fn(), requestMirrorReply: vi.fn(), setMirrorGender: vi.fn(),
}));
vi.mock('@/app/data/chat-service', () => ({
  getMyChats: h.getMyChats, setChatState: h.setChatState, listBody: (m: { body: string | null }) => m.body, markRead: vi.fn(), sendMessage: vi.fn(),
  blockUser: vi.fn(), unblockUser: vi.fn(), getUnseenMentions: vi.fn(async () => new Map()), subscribeToChat: vi.fn(() => () => undefined),
}));
vi.mock('@/app/data/chat-ui-helpers', () => ({ getChatAuthors: vi.fn().mockResolvedValue([]) }));
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: h.toastError, success: vi.fn() }) }));
vi.mock('@/lib/audio/mic-owner', async (importActual) => ({ ...(await importActual<object>()), acquireMic: () => h.acquireMic() }));
vi.mock('@/app/data/call-recordings', async (importActual) => ({ ...(await importActual<object>()), getLiveRecording: vi.fn().mockResolvedValue(null) }));
vi.mock('@/app/data/chat-live-transcription', () => ({ getChatLiveTranscription: vi.fn().mockResolvedValue(null) }));
vi.mock('@/app/data/chat-calls', async (importActual) => ({
  ...(await importActual<object>()),
  getRunningCall: vi.fn().mockResolvedValue(null), getCall: vi.fn().mockResolvedValue(null), getMyCalls: vi.fn().mockResolvedValue([]),
  ringCall: h.ringCall, respondCall: h.respondCall, respondCallOnUnload: vi.fn(),
}));
// The real state machine, with an engine that is not there.
vi.mock('@/lib/calls/use-call', async (importActual) => {
  const actual = await importActual<typeof import('@/lib/calls/use-call')>();
  return {
    ...actual,
    useCall: (o: Parameters<typeof actual.useCall>[0]) => actual.useCall({
      ...o, requestPass: h.requestPass as never, acquireMic: h.acquireMic, createRoom: h.createRoom as never, wrapMicTrack: wrap as never,
    }),
  };
});

import { ChatProvider } from '@/app/pages/chat/chat-provider';
import { useChat, type ChatContextValue } from '@/app/pages/chat/chat-state';
import { CallProvider } from '@/app/contexts/call-provider';
import { useRoomCall, type CallContextValue } from '@/app/contexts/call-context';
import { emitChatCall, type ChatCall, type ChatCallRow } from '@/app/data/chat-calls';
import { chatCallRow } from './helpers/p1711-call-fakes';

class FakeTrack {
  enabled = true;
  readyState: 'live' | 'ended' = 'live';
  kind = 'audio';
  clone() { return new FakeTrack(); }
  applyConstraints() { return Promise.resolve(); }
  getSettings() { return {}; }
  stop() { this.readyState = 'ended'; }
  addEventListener() {}
  removeEventListener() {}
}
const micStream = () => {
  const t = new FakeTrack();
  return { getTracks: () => [t], getAudioTracks: () => [t], getVideoTracks: () => [] };
};
function wrap(t: FakeTrack) {
  const w = { kind: 'audio', mediaStreamTrack: t, isMuted: false, mute: async () => { w.isMuted = true; }, unmute: async () => { w.isMuted = false; } };
  return w;
}
function fakeRoom() {
  const handlers = new Map<string, Set<Handler>>();
  const room = {
    connect: vi.fn(async () => undefined),
    disconnect: vi.fn(async () => undefined),
    on: (ev: string, fn: Handler) => { handlers.set(ev, (handlers.get(ev) ?? new Set()).add(fn)); return room; },
    off: (ev: string, fn: Handler) => { handlers.get(ev)?.delete(fn); return room; },
    localParticipant: {
      identity: 'me', name: 'Me', isSpeaking: false,
      publishTrack: vi.fn(async (t: unknown) => ({ track: t })), unpublishTrack: vi.fn(async () => undefined),
      getTrackPublication: () => undefined, getTrackPublications: () => [], publishData: vi.fn(async () => undefined),
    },
    remoteParticipants: new Map(),
    canPlaybackAudio: true,
    startAudio: vi.fn(async () => undefined),
  };
  return { room, emit: (ev: string, ...a: unknown[]) => handlers.get(ev)?.forEach((fn) => fn(...a)) };
}

const chat = (id: string, archived: boolean) => ({
  conversationId: id, kind: id.startsWith('dm') ? 'dm' : 'circle', title: null, other: null, org: null, event: null, lastMessage: null,
  unreadCount: 0, manualUnread: false, lastReadAt: null, archived, canSend: true, blockedByMe: false, unseenMentions: [],
});

let call: CallContextValue;
let chats: ChatContextValue;
let rooms: ReturnType<typeof fakeRoom>[] = [];
function Probe() {
  call = useRoomCall() as CallContextValue;
  chats = useChat();
  return null;
}
const settle = () => act(async () => { for (let i = 0; i < 20; i += 1) await Promise.resolve(); });
async function mount() {
  render(<MemoryRouter initialEntries={['/feed']}><ChatProvider><CallProvider><Probe /></CallProvider></ChatProvider></MemoryRouter>);
  await settle();
}
async function start(id: string, opts?: Parameters<CallContextValue['start']>[1]) {
  await act(async () => { await call.start(id, opts); });
  await settle();
}
/** The next engine room waits in its connection until the returned function lets it through. */
function heldConnection() {
  let connect: () => void = () => undefined;
  h.createRoom.mockImplementationOnce(() => {
    const r = fakeRoom();
    r.room.connect.mockImplementation(() => new Promise<undefined>((resolve) => { connect = () => resolve(undefined); }));
    rooms.push(r);
    return r.room;
  });
  return async () => {
    await act(async () => { connect(); });
    await settle();
  };
}
const archivedNow = (id: string) => chats.chats.find((c) => c.conversationId === id)?.archived;

beforeEach(() => {
  rooms = [];
  let seat = 0;
  h.guest.value = false;
  h.getMyChats.mockReset().mockResolvedValue([chat('g1', true), chat('g2', true), chat('open', false), chat('dm1', true)]);
  h.setChatState.mockReset().mockResolvedValue(undefined);
  h.toastError.mockReset();
  h.acquireMic.mockReset().mockImplementation(async () => micStream());
  h.ringCall.mockReset();
  h.respondCall.mockReset().mockResolvedValue({ ok: false, reason: 'failed' });
  h.requestPass.mockReset().mockImplementation(async (_id: string, _s: AbortSignal, _hidden: boolean, room?: string) => ({
    ok: true, pass: { token: 't', url: 'wss://engine.example', callId: 'call1', breakout: { room: !room || room === 'call1' ? null : room, muted: false, until: null, session: 's1', seat: ++seat } },
  }));
  h.createRoom.mockReset().mockImplementation(() => {
    const r = fakeRoom();
    rooms.push(r);
    return r.room;
  });
});
afterEach(() => { vi.useRealTimers(); });

describe('P1964: a call I join brings the archived chat back', () => {
  it('writes once when connected, for that chat only, and the list says so at once', async () => {
    await mount();
    expect(archivedNow('g1')).toBe(true);
    const connect = heldConnection();
    act(() => { void call.start('g1'); });
    await settle();
    await vi.waitFor(() => expect(rooms).toHaveLength(1));
    expect(call.call.status).toBe('joining');
    expect(h.setChatState).not.toHaveBeenCalled(); // not before the connection
    await connect();
    expect(call.call.status).toBe('in-call');
    expect(h.setChatState.mock.calls).toEqual([['g1', { archived: false }]]);
    expect(archivedNow('g1')).toBe(false);
    expect(archivedNow('g2')).toBe(true);
  });

  it('writes when the list is not loaded: a call joined from a meeting link', async () => {
    h.getMyChats.mockReturnValue(new Promise(() => undefined));
    await mount();
    expect(chats.status).toBe('loading');
    await start('g1');
    expect(call.call.status).toBe('in-call');
    expect(h.setChatState.mock.calls).toEqual([['g1', { archived: false }]]);
  });

  it('asks the server nothing when the list says the chat is not archived', async () => {
    await mount();
    await start('open');
    expect(call.call.status).toBe('in-call');
    expect(h.setChatState).not.toHaveBeenCalled();
  });

  it('a join that never connects writes nothing', async () => {
    h.requestPass.mockResolvedValue({ ok: false, reason: 'unavailable' });
    await mount();
    await start('g1');
    expect(call.call.status).toBe('failed');
    expect(h.setChatState).not.toHaveBeenCalled();
    expect(archivedNow('g1')).toBe(true);
  });

  it('left while still connecting: nothing is written, also when the connection comes through after that', async () => {
    await mount();
    const connect = heldConnection();
    act(() => { void call.start('g1'); });
    await vi.waitFor(() => expect(rooms[0]?.room.connect).toHaveBeenCalled());
    expect(call.call.status).toBe('joining');
    act(() => { void call.leave(); });
    await settle();
    await connect();
    expect(call.call.status).toBe('idle');
    expect(h.setChatState).not.toHaveBeenCalled();
    expect(archivedNow('g1')).toBe(true);
  });

  it('a guest writes nothing', async () => {
    h.guest.value = true;
    await mount();
    await start('g1');
    expect(call.call.status).toBe('in-call');
    expect(h.setChatState).not.toHaveBeenCalled();
  });
});

describe('P1964: archived again during the call, it stays archived', () => {
  /** In the call, then archived by hand; the server's list says archived from then on. */
  async function archivedInCall() {
    await mount();
    await start('g1');
    await act(async () => { await chats.setArchived('g1', true); });
    expect(h.setChatState.mock.calls).toEqual([['g1', { archived: false }], ['g1', { archived: true }]]);
    await act(() => new Promise((r) => setTimeout(r, 350))); // the list read that follows a write
    expect(archivedNow('g1')).toBe(true);
  }

  it('through a move to a breakout room and back', async () => {
    await archivedInCall();
    await act(async () => { await call.call.moveTo('r1'); });
    expect(call.call.place.room).toBe('r1');
    await act(async () => { await call.call.moveTo(null); });
    expect(call.call.place.room).toBeNull();
    expect(call.call.status).toBe('in-call');
    await settle();
    expect(h.setChatState).toHaveBeenCalledTimes(2);
    expect(archivedNow('g1')).toBe(true);
  });

  it('through a reconnect', async () => {
    await archivedInCall();
    await act(async () => { rooms[0]?.emit(RoomEvent.Reconnecting); });
    expect(call.call.status).toBe('reconnecting');
    await act(async () => { rooms[0]?.emit(RoomEvent.Reconnected); });
    expect(call.call.status).toBe('in-call');
    await settle();
    expect(h.setChatState).toHaveBeenCalledTimes(2);
    expect(archivedNow('g1')).toBe(true);
  });
});

describe('P1964: a one-to-one call', () => {
  const row = (over: Partial<ChatCall> = {}) => chatCallRow({ id: 'call1', conversationId: 'dm1', startedBy: 'me', ringUntil: new Date(Date.now() + 30_000).toISOString(), ...over });
  /** The same row as the chat channel delivers it. */
  const arrives = (over: Partial<ChatCallRow>) => act(async () => {
    const c = row();
    emitChatCall({ id: c.id, conversation_id: c.conversationId, started_at: c.startedAt, ends_at: c.endsAt, ended_at: null, end_reason: null, started_by: c.startedBy, ring_until: c.ringUntil, ...over });
  });
  async function ring() {
    await mount();
    h.ringCall.mockResolvedValue({ ok: true, status: 'ringing', state: { call: row(), clockOffsetMs: 0 } });
    act(() => call.ring('dm1', false));
    await settle();
    expect(call.direct.outgoing?.phase).toBe('calling');
    expect(h.setChatState).not.toHaveBeenCalled();
  }

  it('answered: the chat comes back', async () => {
    await ring();
    await arrives({ answered_at: new Date().toISOString() });
    await vi.waitFor(() => expect(call.call.status).toBe('in-call'));
    expect(h.setChatState.mock.calls).toEqual([['dm1', { archived: false }]]);
  });

  it('I answer: the chat comes back, once, and not while it only rings', async () => {
    await mount();
    await arrives({ started_by: 'other' });
    await settle();
    expect(call.direct.incoming?.callId).toBe('call1');
    expect(h.setChatState).not.toHaveBeenCalled();
    h.respondCall.mockImplementation(async (_id: string, action: string) => (action === 'accept'
      ? { ok: true, status: 'answered', state: { call: row({ startedBy: 'other', answeredAt: new Date().toISOString() }), clockOffsetMs: 0 } }
      : { ok: false, reason: 'failed' }));
    act(() => call.direct.accept());
    await vi.waitFor(() => expect(call.call.status).toBe('in-call'));
    expect(h.respondCall).toHaveBeenCalledWith('call1', 'accept');
    expect(h.setChatState.mock.calls).toEqual([['dm1', { archived: false }]]);
    expect(archivedNow('dm1')).toBe(false);
  });

  it('answered, and they hang up while I still connect: nothing is written', async () => {
    await ring();
    const connect = heldConnection();
    const answered = new Date().toISOString();
    await arrives({ answered_at: answered });
    await vi.waitFor(() => expect(rooms[0]?.room.connect).toHaveBeenCalled());
    await arrives({ answered_at: answered, ended_at: new Date().toISOString(), end_reason: 'hung_up' });
    await settle();
    await connect();
    expect(call.call.status).not.toBe('in-call');
    expect(h.setChatState).not.toHaveBeenCalled();
    expect(archivedNow('dm1')).toBe(true);
  });

  it('nobody answers: nothing is written', async () => {
    await ring();
    await arrives({ ended_at: new Date().toISOString(), end_reason: 'missed' });
    await settle();
    expect(call.direct.outgoing?.phase).toBe('no_answer');
    expect(h.setChatState).not.toHaveBeenCalled();
    expect(archivedNow('dm1')).toBe(true);
  });
});

describe('P1964: a write that fails', () => {
  it('leaves the call alone and says nothing', async () => {
    h.setChatState.mockRejectedValue(new Error('chat: conversation not available'));
    await mount();
    await start('g1');
    await act(() => new Promise((r) => setTimeout(r, 350)));
    expect(h.setChatState).toHaveBeenCalledTimes(1);
    expect(call.call.status).toBe('in-call');
    expect(call.call.failure).toBeNull();
    expect(h.toastError).not.toHaveBeenCalled();
    expect(archivedNow('g1')).toBe(true); // the server's word: still archived, as before the call
  });
});
