/**
 * P1908: moves between the main call and a breakout room. The engine, the devices and the pass request are stand-ins; the
 * state machine is the real one. The point of most tests: one microphone opening for the whole call.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { DisconnectReason, RoomEvent } from 'livekit-client';
import { useCall, type CallRoom, type RoomGoneAnswer } from '@/lib/calls/use-call';

type Handler = (...args: unknown[]) => void;

class FakeTrack {
  enabled = true;
  readyState: 'live' | 'ended' = 'live';
  constructor(readonly kind: 'audio' | 'video') {}
  clone() { return new FakeTrack(this.kind); }
  applyConstraints() { return Promise.resolve(); }
  getSettings() { return {}; }
  stop() { this.readyState = 'ended'; }
  addEventListener() {}
  removeEventListener() {}
}

const streamOf = (t: FakeTrack) => ({
  getTracks: () => [t], getAudioTracks: () => (t.kind === 'audio' ? [t] : []), getVideoTracks: () => (t.kind === 'video' ? [t] : []),
}) as unknown as MediaStream;

const wrap = (t: FakeTrack) => {
  const w = { kind: 'audio', mediaStreamTrack: t, isMuted: false, mute: async () => { t.enabled = false; w.isMuted = true; }, unmute: async () => { t.enabled = true; w.isMuted = false; } };
  return w;
};

function fakeRoom(log: string[], n: number) {
  const handlers = new Map<string, Set<Handler>>();
  const sent: { kind: string; source?: string; track: { mediaStreamTrack: FakeTrack }; muted: boolean }[] = [];
  let mic: { isMuted: boolean; track: unknown } | undefined;
  const room = {
    connect: vi.fn(async () => { log.push(`connect ${n}`); }),
    disconnect: vi.fn(async () => { log.push(`disconnect ${n}`); }),
    on: (ev: string, fn: Handler) => { handlers.set(ev, (handlers.get(ev) ?? new Set()).add(fn)); return room; },
    off: (ev: string, fn: Handler) => { handlers.get(ev)?.delete(fn); return room; },
    localParticipant: {
      identity: 'me', name: 'Me', isSpeaking: false,
      publishTrack: vi.fn(async (given: FakeTrack | ReturnType<typeof wrap>, opts?: { source?: string }) => {
        const w = 'mediaStreamTrack' in given ? given : given.kind === 'audio' ? wrap(given) : null;
        const t = w ? w.mediaStreamTrack : (given as FakeTrack);
        sent.push({ kind: t.kind, source: opts?.source, track: { mediaStreamTrack: t }, muted: !t.enabled || w?.isMuted === true });
        if (opts?.source !== 'microphone' || !w) return {};
        mic = { get isMuted() { return w.isMuted; }, track: w };
        return { track: w };
      }),
      unpublishTrack: vi.fn(async () => undefined),
      getTrackPublication: (source: string) => (source === 'microphone' ? mic : undefined),
      getTrackPublications: () => [...sent],
    },
    remoteParticipants: new Map(),
    canPlaybackAudio: true,
    startAudio: vi.fn(async () => undefined),
  };
  return { room, sent, emit: (ev: string, ...a: unknown[]) => handlers.get(ev)?.forEach((fn) => fn(...a)) };
}

const pass = (room: string | null, seat: number, muted = false) => ({ ok: true as const, pass: { token: 't', url: 'wss://engine.example', callId: 'call1', breakout: { room, muted, until: null, session: 's1', seat } } });

function rig() {
  const log: string[] = [];
  const rooms: ReturnType<typeof fakeRoom>[] = [];
  let seat = 0;
  return {
    log, rooms,
    acquireMic: vi.fn(async () => streamOf(new FakeTrack('audio'))),
    openCamera: vi.fn(async () => streamOf(new FakeTrack('video'))),
    requestPass: vi.fn(async (_id: string, _signal: AbortSignal, _hidden: boolean, room?: string) => {
      log.push(`pass ${room ?? 'join'}`);
      return pass(!room || room === 'call1' ? null : room, ++seat) as unknown;
    }),
    createRoom: vi.fn(() => {
      const r = fakeRoom(log, rooms.length + 1);
      rooms.push(r);
      return r.room as unknown as CallRoom;
    }),
    onRoomGone: vi.fn((): RoomGoneAnswer => ({ quiet: true })),
  };
}

async function inCall(r: ReturnType<typeof rig>, opts?: { muted?: boolean; room?: string; roomOf?: string }) {
  const hook = renderHook(() => useCall({
    signedIn: true, requestPass: r.requestPass as never, acquireMic: r.acquireMic, openCamera: r.openCamera, createRoom: r.createRoom, wrapMicTrack: wrap as never, onRoomGone: r.onRoomGone,
  }));
  await act(async () => { await hook.result.current.join('chat1', opts); });
  expect(hook.result.current.status).toBe('in-call');
  return hook;
}
const micOf = (x: ReturnType<typeof fakeRoom> | undefined) => x?.sent.find((s) => s.kind === 'audio');
const cameraOf = (x: ReturnType<typeof fakeRoom> | undefined) => x?.sent.find((s) => s.kind === 'video');

beforeEach(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); });
afterEach(() => { vi.useRealTimers(); });

describe('P1908 a move between rooms', () => {
  it('leaves the old engine room before it asks for the next pass, and sends the same microphone', async () => {
    const r = rig();
    const { result } = await inCall(r);
    expect(result.current.place).toEqual({ room: null, session: 's1', seat: 1 });
    r.log.length = 0;
    await act(async () => { await result.current.moveTo('r1'); });
    expect(r.log).toEqual(['disconnect 1', 'pass r1', 'connect 2']);
    expect(result.current.place).toEqual({ room: 'r1', session: 's1', seat: 2 });
    expect(result.current.status).toBe('in-call');
    expect(micOf(r.rooms[1])?.track.mediaStreamTrack).toBe(micOf(r.rooms[0])?.track.mediaStreamTrack);
    expect(micOf(r.rooms[1])?.track.mediaStreamTrack.readyState).toBe('live');
    await act(async () => { await result.current.moveTo(null); });
    expect(r.log.slice(3)).toEqual(['disconnect 2', 'pass call1', 'connect 3']); // the call's own id: never starts another call
    expect(r.acquireMic).toHaveBeenCalledTimes(1);
  });
  it('a screen share ends on a move: stopped, and not sent to the next room', async () => {
    const r = rig();
    const { result } = await inCall(r);
    const share = new FakeTrack('video');
    await r.rooms[0]?.room.localParticipant.publishTrack(share, { source: 'screen_share' });
    expect(share.readyState).toBe('live');
    await act(async () => { await result.current.moveTo('r1'); });
    expect(share.readyState).toBe('ended');
    expect(r.rooms[1]?.sent.map((s) => s.source)).toEqual(['microphone']);
  });
  it('takes the camera along without opening it again', async () => {
    const r = rig();
    const { result } = await inCall(r);
    await act(async () => { await result.current.toggleCamera(); });
    expect(result.current.cameraOn).toBe(true);
    await act(async () => { await result.current.moveTo('r1'); });
    expect(cameraOf(r.rooms[1])?.track.mediaStreamTrack.readyState).toBe('live');
    expect(result.current.cameraOn).toBe(true);
    expect(r.openCamera).toHaveBeenCalledTimes(1);
  });
  it('a muted person arrives muted; one who was not arrives unmuted (control)', async () => {
    const muted = rig();
    const a = await inCall(muted, { muted: true });
    await act(async () => { await a.result.current.moveTo('r1'); });
    expect(a.result.current.muted).toBe(true);
    expect(micOf(muted.rooms[1])?.muted).toBe(true);
    const open = rig();
    const b = await inCall(open);
    await act(async () => { await b.result.current.moveTo('r1'); });
    expect(b.result.current.muted).toBe(false);
    expect(micOf(open.rooms[1])?.muted).toBe(false);
  });
  it('the rooms closed: back in the main call, muted and with the camera off', async () => {
    const r = rig();
    const { result } = await inCall(r);
    await act(async () => { await result.current.moveTo('r1'); });
    await act(async () => { await result.current.toggleCamera(); });
    await act(async () => { await result.current.moveTo(null, { quiet: true }); });
    expect([result.current.place.room, result.current.muted, result.current.cameraOn]).toEqual([null, true, false]);
    expect(micOf(r.rooms[2])?.muted).toBe(true);
    expect(cameraOf(r.rooms[2])).toBeUndefined();
    expect(r.acquireMic).toHaveBeenCalledTimes(1);
  });
  it('muted by the host while in no room: arrives muted, and is told so', async () => {
    const r = rig();
    const { result } = await inCall(r);
    r.requestPass.mockResolvedValueOnce(pass('r1', 2, true));
    await act(async () => { await result.current.moveTo('r1'); });
    expect([result.current.muted, result.current.hostMuted]).toEqual([true, true]);
    expect(micOf(r.rooms[1])?.muted).toBe(true);
  });
});

describe('P1908 a move that does not get there', () => {
  it('a room that is closed: the main call at once, and the caller learns where it is', async () => {
    const r = rig();
    const { result } = await inCall(r);
    r.requestPass.mockResolvedValueOnce({ ok: false, reason: 'room_closed' });
    let at: unknown;
    await act(async () => { at = await result.current.moveTo('r1'); });
    expect(at).toMatchObject({ room: null });
    expect(result.current.status).toBe('in-call');
    expect(r.requestPass.mock.calls.slice(1).map((c) => c[3])).toEqual(['r1', 'call1']);
  });
  it('a room that cannot be connected is tried twice, then the main call', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const r = rig();
    const { result } = await inCall(r);
    const make = r.createRoom.getMockImplementation() as () => CallRoom;
    for (let i = 0; i < 2; i++) r.createRoom.mockImplementationOnce(() => {
      const room = make();
      vi.mocked(room.connect).mockRejectedValueOnce(new Error('no route'));
      return room;
    });
    let p: Promise<unknown> = Promise.resolve();
    act(() => { p = result.current.moveTo('r1'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); await p; });
    // The last value: the main call was not their choice, so the server keeps their place in the room.
    expect((r.requestPass.mock.calls.slice(1) as unknown[][]).map((c) => [c[3], c[5]])).toEqual([['r1', false], ['r1', false], ['call1', true]]);
    expect([result.current.status, result.current.place.room]).toEqual(['in-call', null]);
    expect(r.acquireMic).toHaveBeenCalledTimes(1);
  });
  it('the call ended meanwhile: the call ends here and the microphone is released', async () => {
    const r = rig();
    const { result } = await inCall(r);
    r.requestPass.mockResolvedValueOnce({ ok: false, reason: 'call_over' });
    await act(async () => { await result.current.moveTo('r1'); });
    expect(result.current.failure).toBe('ended');
    expect(micOf(r.rooms[0])?.track.mediaStreamTrack.readyState).toBe('ended');
  });
  it('Leave during a move: no connection opens afterwards, and the microphone is released', async () => {
    const r = rig();
    const { result } = await inCall(r);
    let answer: (v: unknown) => void = () => undefined;
    r.requestPass.mockImplementationOnce(() => new Promise((res) => { answer = res; }));
    let p: Promise<unknown> = Promise.resolve();
    await act(async () => { p = result.current.moveTo('r1'); await Promise.resolve(); });
    await act(async () => { await vi.waitFor(() => expect(r.requestPass).toHaveBeenCalledTimes(2)); });
    await act(async () => { await result.current.leave(); answer(pass('r1', 2)); await p; });
    expect(result.current.status).toBe('idle');
    expect(r.rooms).toHaveLength(1);
    expect(micOf(r.rooms[0])?.track.mediaStreamTrack.readyState).toBe('ended');
  });
  it('a second press while a move runs does nothing', async () => {
    const r = rig();
    const { result } = await inCall(r);
    await act(async () => { await Promise.all([result.current.moveTo('r1'), result.current.moveTo('r2')]); });
    expect(result.current.place.room).toBe('r1');
    expect(r.requestPass).toHaveBeenCalledTimes(2);
  });
});

describe('P1908 review round 1', () => {
  it('the rooms close during a move between two rooms: a quiet return, muted and with the camera off', async () => {
    const r = rig();
    const { result } = await inCall(r);
    await act(async () => { await result.current.moveTo('r1'); });
    await act(async () => { await result.current.toggleCamera(); });
    r.requestPass.mockResolvedValueOnce({ ok: false, reason: 'room_closed' });
    await act(async () => { await result.current.moveTo('r2'); });
    expect(r.onRoomGone).toHaveBeenLastCalledWith('ended', expect.objectContaining({ room: 'r2', session: 's1' }));
    expect([result.current.place.room, result.current.muted, result.current.cameraOn]).toEqual([null, true, false]);
    expect(cameraOf(r.rooms[2])).toBeUndefined();
  });
  it('control: the host deleted only that room, so the microphone and the camera come along', async () => {
    const r = rig();
    const { result } = await inCall(r);
    await act(async () => { await result.current.moveTo('r1'); });
    await act(async () => { await result.current.toggleCamera(); });
    r.onRoomGone.mockReturnValue({ quiet: false });
    r.requestPass.mockResolvedValueOnce({ ok: false, reason: 'room_closed' });
    await act(async () => { await result.current.moveTo('r2'); });
    expect([result.current.place.room, result.current.muted, result.current.cameraOn]).toEqual([null, false, true]);
  });
  it('a room that is not for them, while the rooms are open: back in the room they were in, with microphone and camera', async () => {
    const r = rig();
    const { result } = await inCall(r);
    await act(async () => { await result.current.moveTo('r1'); });
    await act(async () => { await result.current.toggleCamera(); });
    r.requestPass.mockResolvedValueOnce({ ok: false, reason: 'room_not_yours' });
    let at: unknown;
    await act(async () => { at = await result.current.moveTo('r2'); });
    expect(at).toMatchObject({ room: 'r1', refused: true });
    expect([result.current.place.room, result.current.muted, result.current.cameraOn]).toEqual(['r1', false, true]);
    expect(r.requestPass.mock.calls.slice(2).map((c) => c[3])).toEqual(['r2', 'r1']);
    expect(r.onRoomGone).not.toHaveBeenCalled();
  });
  it.each(['too_many', 'sweep_down', 'busy', 'call_full'] as const)('no pass for any room at this moment (%s): the main call at once, microphone and camera as they were', async (reason) => {
    const r = rig();
    const { result } = await inCall(r);
    await act(async () => { await result.current.moveTo('r1'); });
    await act(async () => { await result.current.toggleCamera(); });
    r.onRoomGone.mockReturnValue({ quiet: false }); // the rooms are open
    r.requestPass.mockResolvedValueOnce({ ok: false, reason });
    let at: unknown;
    await act(async () => { at = await result.current.moveTo('r2'); });
    expect(at).toMatchObject({ room: null });
    expect(at).not.toHaveProperty('refused'); // the host refused nothing
    expect([result.current.place.room, result.current.muted, result.current.cameraOn]).toEqual([null, false, true]);
    expect(r.requestPass.mock.calls.slice(2).map((c) => c[3])).toEqual(['r2', 'call1']);
    expect(r.onRoomGone).toHaveBeenCalledExactlyOnceWith('removed', expect.objectContaining({ room: 'r2' })); // never told as rooms that ended
  });
  it('the same from the main call: they stay there', async () => {
    const r = rig();
    const { result } = await inCall(r);
    r.requestPass.mockResolvedValueOnce({ ok: false, reason: 'room_not_yours' });
    let at: unknown;
    await act(async () => { at = await result.current.moveTo('r2'); });
    expect(at).toMatchObject({ room: null, refused: true });
    expect(result.current.muted).toBe(false);
  });
  it('refused, and the rooms closed on the way back: the quiet return, once', async () => {
    const r = rig();
    const { result } = await inCall(r);
    await act(async () => { await result.current.moveTo('r1'); });
    r.requestPass.mockResolvedValueOnce({ ok: false, reason: 'room_not_yours' }).mockResolvedValueOnce({ ok: false, reason: 'room_closed' });
    await act(async () => { await result.current.moveTo('r2'); });
    expect([result.current.place.room, result.current.muted]).toEqual([null, true]);
    expect(r.requestPass.mock.calls.slice(2).map((c) => c[3])).toEqual(['r2', 'r1', 'call1']);
  });
  it('refused, then an outage: still at most six requests for one move', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const r = rig();
    const { result } = await inCall(r);
    await act(async () => { await result.current.moveTo('r1'); });
    const before = r.requestPass.mock.calls.length;
    r.requestPass.mockResolvedValueOnce({ ok: false, reason: 'failed' }).mockResolvedValueOnce({ ok: false, reason: 'room_not_yours' }).mockResolvedValue({ ok: false, reason: 'failed' });
    let p: Promise<unknown> = Promise.resolve();
    act(() => { p = result.current.moveTo('r2'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(40_000); await p; });
    expect(r.requestPass.mock.calls.length - before).toBe(6);
    expect(result.current.status).toBe('failed');
  });
  it('someone who was in the main call keeps their microphone when the room they press is closed', async () => {
    const r = rig();
    const { result } = await inCall(r);
    r.requestPass.mockResolvedValueOnce({ ok: false, reason: 'room_closed' });
    await act(async () => { await result.current.moveTo('r1'); });
    expect(result.current.muted).toBe(false);
    expect(r.onRoomGone).not.toHaveBeenCalled();
  });
  it('an outage: at most six requests for one move, one per try, then the call ends (metered-services rule 4)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const r = rig();
    const { result } = await inCall(r);
    r.requestPass.mockResolvedValue({ ok: false, reason: 'sweep_down' });
    r.requestPass.mockResolvedValueOnce({ ok: false, reason: 'failed' });
    r.requestPass.mockResolvedValueOnce({ ok: false, reason: 'unavailable' });
    let p: Promise<unknown> = Promise.resolve();
    act(() => { p = result.current.moveTo('r1'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); await p; });
    const calls = r.requestPass.mock.calls.slice(1) as unknown[][];
    expect(calls.map((c) => c[3])).toEqual(['r1', 'r1', 'call1', 'call1', 'call1', 'call1']);
    expect(calls.every((c) => c[4] === true)).toBe(true);
    expect(result.current.failure).toBe('connection_lost');
  });
  it('a passing refusal on the way back is tried again, not the end of the call', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const r = rig();
    const { result } = await inCall(r);
    await act(async () => { await result.current.moveTo('r1'); });
    r.requestPass.mockResolvedValueOnce({ ok: false, reason: 'busy' });
    let p: Promise<unknown> = Promise.resolve();
    act(() => { p = result.current.moveTo(null); });
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); await p; });
    expect([result.current.status, result.current.place.room]).toEqual(['in-call', null]);
  });
  it('Camera off pressed between two rooms stops the camera at once, and it is not sent on', async () => {
    const r = rig();
    const { result } = await inCall(r);
    await act(async () => { await result.current.toggleCamera(); });
    let answer: (v: unknown) => void = () => undefined;
    r.requestPass.mockImplementationOnce(() => new Promise((res) => { answer = res; }));
    let p: Promise<unknown> = Promise.resolve();
    await act(async () => { p = result.current.moveTo('r1'); await Promise.resolve(); });
    await act(async () => { await vi.waitFor(() => expect(r.requestPass).toHaveBeenCalledTimes(2)); });
    await act(async () => { await result.current.toggleCamera(); });
    expect(cameraOf(r.rooms[0])?.track.mediaStreamTrack.readyState).toBe('ended');
    await act(async () => { answer(pass('r1', 2)); await p; });
    expect([result.current.cameraOn, result.current.cameraError]).toEqual([false, false]);
    expect(cameraOf(r.rooms[1])).toBeUndefined();
  });
  it('a page that is not on screen moves too, with the same bound on its requests (founder decision, seventh exception)', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const r = rig();
    const { result } = await inCall(r);
    await act(async () => { await result.current.moveTo('r1'); });
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    await act(async () => { await result.current.moveTo(null, { quiet: true }); });
    expect([result.current.status, result.current.place.room, result.current.muted]).toEqual(['in-call', null, true]);
    expect((r.requestPass.mock.calls.at(-1) as unknown[]).slice(2)).toEqual([true, 'call1', true, false]); // sent although hidden, and by choice
    r.requestPass.mockClear();
    r.requestPass.mockResolvedValue({ ok: false, reason: 'failed' });
    let p: Promise<unknown> = Promise.resolve();
    act(() => { p = result.current.moveTo('r1'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); await p; });
    expect(r.requestPass).toHaveBeenCalledTimes(6);
  });
  it('control: a join by its own press still leaves the hidden-page wait on', async () => {
    const r = rig();
    await inCall(r);
    expect((r.requestPass.mock.calls[0] as unknown[])[2]).toBe(false);
  });
  it('a join the host muted moments before arrives muted, and is told so', async () => {
    const r = rig();
    r.requestPass.mockResolvedValueOnce(pass('r1', 1, true));
    const { result } = await inCall(r);
    expect([result.current.muted, result.current.hostMuted]).toEqual([true, true]);
    expect(micOf(r.rooms[0])?.muted).toBe(true);
  });
  it('a join whose room closed asks for the main room of the same call by name', async () => {
    const r = rig();
    r.requestPass.mockResolvedValueOnce({ ok: false, reason: 'room_closed' });
    await inCall(r, { room: 'r1', roomOf: 'call1' });
    expect(r.requestPass.mock.calls.map((c) => c[3])).toEqual(['r1', 'call1']);
  });
});

describe('P1908 the engine closes the room', () => {
  const gone = async (r: ReturnType<typeof rig>, n: number, reason: DisconnectReason) => {
    await act(async () => { r.rooms[n]?.emit(RoomEvent.Disconnected, reason); });
    await act(async () => { await vi.waitFor(() => expect(r.log.at(-1)).toMatch(/connect/)); });
  };
  it('a breakout room deleted under the person brings them back; the call goes on', async () => {
    const r = rig();
    const { result } = await inCall(r);
    await act(async () => { await result.current.moveTo('r1'); });
    await gone(r, 1, DisconnectReason.ROOM_DELETED);
    await act(async () => { await vi.waitFor(() => expect(r.rooms).toHaveLength(3)); });
    await act(async () => { await vi.waitFor(() => expect(result.current.moving).toBeNull()); });
    expect(r.onRoomGone).toHaveBeenCalledWith('ended', expect.objectContaining({ room: 'r1' }));
    expect([result.current.status, result.current.place.room, result.current.muted]).toEqual(['in-call', null, true]);
  });
  it('control: the main room deleted ends the call', async () => {
    const r = rig();
    r.onRoomGone.mockReturnValue('end');
    const { result } = await inCall(r);
    await act(async () => { r.rooms[0]?.emit(RoomEvent.Disconnected, DisconnectReason.ROOM_DELETED); });
    await act(async () => { await vi.waitFor(() => expect(result.current.status).toBe('failed')); });
    expect(result.current.failure).toBe('ended');
    expect(r.rooms).toHaveLength(1);
  });
  it('another device took over: this one stops and does not rejoin', async () => {
    const r = rig();
    r.onRoomGone.mockReturnValue('taken_over');
    const { result } = await inCall(r);
    await act(async () => { await result.current.moveTo('r1'); });
    await act(async () => { r.rooms[1]?.emit(RoomEvent.Disconnected, DisconnectReason.PARTICIPANT_REMOVED); });
    await act(async () => { await vi.waitFor(() => expect(result.current.status).toBe('failed')); });
    expect(result.current.failure).toBe('taken_over');
    expect(r.rooms).toHaveLength(2);
  });
});
