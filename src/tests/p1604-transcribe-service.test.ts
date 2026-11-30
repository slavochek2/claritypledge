/**
 * P1604 client data layer: createRoom passes the chat, rooms carry their chat and part, the paused heartbeat reads the
 * room's state, a refused slice carries where the roll moved the caller, and history prefers clean text.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SliceRefusedError as RefusedError } from '@/app/data/transcribe-slice-destination';

const rpc = vi.fn();
const fromRows: Record<string, unknown> = {};
const fromOne: Record<string, unknown> = {};
// New (P1711 review round 21, Gemini 3): a table whose read fails, one row or many.
const failRead: Record<string, unknown> = {};
// New (P1711 review round 45, Gemini 1): a table whose read rejects (a request that throws, as past a deadline).
const throwRead: Record<string, Error> = {};
// New (round 46, Codex 2 and Gemini 1): a table whose query throws while it is built, and one whose read never answers.
const throwBuild: Record<string, Error> = {};
const hangRead: Record<string, true> = {};
// New (round 48, Gemini 2): the cancel signal the last read passed.
const lastSignal = vi.hoisted(() => ({ value: null as AbortSignal | null }));
// New (P1711 review round 65, Codex 4): each `in` filter passed (table, column, values), so the room read is shown to ask
// for exactly the rooms given, in one request.
const inCalls: Array<{ table: string; column: string; values: unknown }> = [];
// New (P1711 review round 66, Codex 2 and Gemini 2): each read that ran (awaited), with the columns it selected, so the
// test counts requests sent rather than filters built.
const ranReads: Array<{ table: string; columns: unknown }> = [];

vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: (...a: unknown[]) => rpc(...a),
    from: (t: string) => {
      // Changed (P1711 review round 66, Gemini 2): the columns selected are kept for the read that runs.
      let columns: unknown;
      const chain: Record<string, unknown> = {
        select: (c: unknown) => {
          columns = c;
          return chain;
        },
        eq: () => chain,
        // New (round 21, Codex 1): the watcher reads every room in one `in` query.
        // Changed (round 46, Codex 2): can throw while the query is built.
        // Changed (P1711 review round 65, Codex 4): records its filter.
        in: (column: string, values: unknown) => {
          if (throwBuild[t]) throw throwBuild[t];
          inCalls.push({ table: t, column, values });
          return chain;
        },
        // New (round 48, Gemini 2): the room read now passes a cancel signal; records the last one passed.
        abortSignal: (s: AbortSignal) => {
          lastSignal.value = s;
          return chain;
        },
        order: () => Promise.resolve({ data: fromRows[t] ?? [], error: null }),
        maybeSingle: () => Promise.resolve(failRead[t] ? { data: null, error: failRead[t] } : { data: fromOne[t] ?? null, error: null }),
        // Changed (review round 45, Gemini 1): takes reject too, so a read can throw.
        // Changed (round 46, Gemini 1): a hanging read never answers.
        // Changed (P1711 review round 66, Codex 2): records that the read ran.
        then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => {
          ranReads.push({ table: t, columns });
          if (hangRead[t]) return undefined;
          return throwRead[t]
            ? reject(throwRead[t])
            : resolve(failRead[t] ? { data: null, error: failRead[t] } : { data: fromRows[t] ?? [], error: null });
        },
      };
      return chain;
    },
    auth: { getSession: () => Promise.resolve({ data: { session: null } }) },
  },
}));
vi.mock('@/app/data/api', async (orig) => {
  const actual = await orig<typeof import('@/app/data/api')>();
  return { ...actual, createClaritySession: vi.fn(() => Promise.resolve({ id: 'sess-1' })) };
});

const enterRow = {
  room_id: 'room-1', room_code: 'ABC234', room_event_id: null, room_created_at: '2026-11-03T10:00:00Z', room_ended_at: null,
  member_id: 'm1', member_profile_id: 'u1', member_display_name: 'Ada', member_session_id: 'sess-1',
  member_joined_at: '2026-11-03T10:00:00Z', member_consent_given_at: '2026-11-03T10:00:00Z',
  room_conversation_id: 'chat-1', room_part_no: 1,
};

beforeEach(() => {
  rpc.mockReset();
  for (const k of Object.keys(fromRows)) Reflect.deleteProperty(fromRows, k);
  for (const k of Object.keys(fromOne)) Reflect.deleteProperty(fromOne, k);
  for (const k of Object.keys(failRead)) Reflect.deleteProperty(failRead, k);
  for (const k of Object.keys(throwRead)) Reflect.deleteProperty(throwRead, k);
  for (const k of Object.keys(throwBuild)) Reflect.deleteProperty(throwBuild, k);
  for (const k of Object.keys(hangRead)) Reflect.deleteProperty(hangRead, k);
  lastSignal.value = null;
  inCalls.length = 0;
  ranReads.length = 0;
});

describe('createRoom', () => {
  it('passes the chat to enter_transcribe_room and returns the room\'s chat and part', async () => {
    rpc.mockResolvedValue({ data: [enterRow], error: null });
    const { createRoom } = await import('@/app/data/transcribe-service');
    const { room } = await createRoom('u1', 'Ada', true, { conversationId: 'chat-1' });
    const [name, args] = rpc.mock.calls[0];
    expect(name).toBe('enter_transcribe_room');
    expect(args).toMatchObject({ p_conversation_id: 'chat-1', p_event_id: null, p_consent: true });
    expect(room.conversationId).toBe('chat-1');
    expect(room.partNo).toBe(1);
  });

  it('still takes an event id as a plain string (the event room page)', async () => {
    rpc.mockResolvedValue({ data: [{ ...enterRow, room_event_id: 'ev-1', room_conversation_id: null }], error: null });
    const { createRoom } = await import('@/app/data/transcribe-service');
    const { room } = await createRoom('u1', 'Ada', true, 'ev-1');
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_event_id: 'ev-1', p_conversation_id: null });
    expect(room.eventId).toBe('ev-1');
  });

  it('a plain start sends neither id (the server makes a new room each time)', async () => {
    rpc.mockResolvedValue({ data: [{ ...enterRow, room_conversation_id: null }], error: null });
    const { createRoom } = await import('@/app/data/transcribe-service');
    await createRoom('u1', 'Ada', true);
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_event_id: null, p_conversation_id: null });
  });
});

describe('touchRoomCapture: the heartbeat returns the room\'s state', () => {
  it('a room that ended', async () => {
    rpc.mockResolvedValue({ data: [{ room_ended: true, moved_to_room_id: null, moved_to_room_code: null, moved_to_member_id: null }], error: null });
    const { touchRoomCapture } = await import('@/app/data/transcribe-service');
    expect(await touchRoomCapture('room-1')).toEqual({ roomEnded: true, movedTo: null });
  });

  it('a person the roll moved', async () => {
    rpc.mockResolvedValue({ data: [{ room_ended: true, moved_to_room_id: 'room-2', moved_to_room_code: 'ZZZ999', moved_to_member_id: 'm2' }], error: null });
    const { touchRoomCapture } = await import('@/app/data/transcribe-service');
    expect(await touchRoomCapture('room-1')).toEqual({ roomEnded: true, movedTo: { roomId: 'room-2', roomCode: 'ZZZ999', memberId: 'm2' } });
  });

  it('a live room', async () => {
    rpc.mockResolvedValue({ data: [{ room_ended: false, moved_to_room_id: null, moved_to_room_code: null, moved_to_member_id: null }], error: null });
    const { touchRoomCapture } = await import('@/app/data/transcribe-service');
    expect(await touchRoomCapture('room-1')).toEqual({ roomEnded: false, movedTo: null });
  });

  it('an older server that returns nothing reads as "nothing known", not as ended', async () => {
    rpc.mockResolvedValue({ data: null, error: null });
    const { touchRoomCapture } = await import('@/app/data/transcribe-service');
    expect(await touchRoomCapture('room-1')).toEqual({ roomEnded: false, movedTo: null });
  });
});

describe('a refused slice says where the roll moved the caller', () => {
  it('a 410 body with movedTo becomes an error that carries it and still reads as a hard stop', async () => {
    const { settleSliceResponse, SliceRefusedError } = await import('@/app/data/transcribe-slice-destination');
    const { isHardStopError } = await import('@/app/contexts/room-capture-storage');
    const response = new Response(JSON.stringify({
      error: 'This room has ended', movedTo: { roomId: 'room-2', roomCode: 'ZZZ999', memberId: 'm2' },
    }), { status: 410 });
    const err = await settleSliceResponse(response, 1000).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(SliceRefusedError);
    expect((err as RefusedError).movedTo).toEqual({ roomId: 'room-2', roomCode: 'ZZZ999', memberId: 'm2' });
    expect(isHardStopError(err)).toBe(true);
  });

  it('a 410 with no movedTo carries null', async () => {
    const { settleSliceResponse } = await import('@/app/data/transcribe-slice-destination');
    const response = new Response(JSON.stringify({ error: 'This room has ended', movedTo: null }), { status: 410 });
    const err = await settleSliceResponse(response, 1000).then(() => null, (e: unknown) => e);
    expect((err as RefusedError).movedTo).toBeNull();
  });

  it('a malformed movedTo is ignored, never trusted', async () => {
    const { settleSliceResponse } = await import('@/app/data/transcribe-slice-destination');
    const response = new Response(JSON.stringify({ error: 'x', movedTo: { roomId: 5 } }), { status: 410 });
    const err = await settleSliceResponse(response, 1000).then(() => null, (e: unknown) => e);
    expect((err as RefusedError).movedTo).toBeNull();
  });
});

describe('history: clean text when any exists, the older text otherwise', () => {
  it('prefers the clean rows of the jobs the caller was part of, in spoken order', async () => {
    rpc.mockResolvedValue({
      data: [
        { job_id: 'j1', member_id: 'm2', display_name: 'Bo', chunk_ms: 1_000_060_000, text: 'second' },
        { job_id: 'j1', member_id: 'm1', display_name: 'Ada', chunk_ms: 1_000_000_000, text: 'first' },
      ],
      error: null,
    });
    const { fetchRoomTranscript } = await import('@/app/data/api');
    const result = await fetchRoomTranscript('room-1');
    expect(rpc).toHaveBeenCalledWith('get_my_clean_transcript', { p_room_id: 'room-1' });
    expect(result?.source).toBe('final');
    expect(result?.segments.map((s) => `${s.speakerLabel}: ${s.text}`)).toEqual(['Ada: first', 'Bo: second']);
    expect(result?.segments[0].startMs).toBe(0);
    expect(result?.segments[1].startMs).toBe(60_000);
  });

  it('marks a speaker whose audio did not all arrive (decision 4), and only that speaker', async () => {
    rpc.mockResolvedValue({
      data: [
        { job_id: 'j1', member_id: 'm1', display_name: 'Ada', chunk_ms: 1_000_000_000, text: 'whole', incomplete: false },
        { job_id: 'j1', member_id: 'm2', display_name: 'Bo', chunk_ms: 1_000_060_000, text: 'cut short', incomplete: true },
      ],
      error: null,
    });
    const { fetchRoomTranscript } = await import('@/app/data/api');
    const result = await fetchRoomTranscript('room-1');
    expect(result?.segments.map((s) => s.fromIncompleteRecording)).toEqual([false, true]);
  });

  it('falls back to the older text when there is no clean text', async () => {
    rpc.mockResolvedValue({ data: [], error: null });
    fromRows.transcribe_room_members = [{ id: 'm1', display_name: 'Ada' }];
    fromRows.transcribe_messages = [{ id: 'x1', room_id: 'room-1', member_id: 'm1', text: 'older words', spoken_at: '2026-11-03T10:00:00Z', is_final: true }];
    const { fetchRoomTranscript } = await import('@/app/data/api');
    const result = await fetchRoomTranscript('room-1');
    expect(result?.segments.map((s) => s.text)).toContain('older words');
  });

  it('a failing clean read never hides the older text', async () => {
    rpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    fromRows.transcribe_room_members = [{ id: 'm1', display_name: 'Ada' }];
    fromRows.transcribe_messages = [{ id: 'x1', room_id: 'room-1', member_id: 'm1', text: 'older words', spoken_at: '2026-11-03T10:00:00Z', is_final: true }];
    const { fetchRoomTranscript } = await import('@/app/data/api');
    const result = await fetchRoomTranscript('room-1');
    expect(result?.segments.map((s) => s.text)).toContain('older words');
  });
});

describe('getCaptureRoomState: has my room ended, and did the roll seat me in the next one?', () => {
  it('a rolled room: ended, with the seat I was given', async () => {
    fromOne.transcribe_rooms = { id: 'room-1', ended_at: '2026-11-04T10:00:00Z', code: 'ZZZ999' };
    fromOne.transcribe_room_members = { id: 'm2' };
    const { getCaptureRoomState } = await import('@/app/data/transcribe-capture-status');
    const state = await getCaptureRoomState('room-1', 'u1');
    expect(state.ended).toBe(true);
    expect(state.movedTo).toEqual({ roomId: 'room-1', roomCode: 'ZZZ999', memberId: 'm2' });
  });
  it('a room that simply ended has no seat to follow', async () => {
    fromOne.transcribe_rooms = { id: 'room-1', ended_at: '2026-11-04T10:00:00Z' };
    const { getCaptureRoomState } = await import('@/app/data/transcribe-capture-status');
    expect(await getCaptureRoomState('room-1', 'u1')).toEqual({ ended: true, movedTo: null });
  });
  it('a live room is not ended and not moved', async () => {
    fromOne.transcribe_rooms = { id: 'room-1', ended_at: null };
    const { getCaptureRoomState } = await import('@/app/data/transcribe-capture-status');
    expect(await getCaptureRoomState('room-1', 'u1')).toEqual({ ended: false, movedTo: null });
  });
});

// New (P1711 review round 20, Codex 2; one read for every room since round 21, Codex 1): the transcript-ready watcher's read.
// Changed (round 22, Codex 1): `endedRooms` became `readRoomEnds`, which tells an ended room from one that is gone, so the
// watcher can let a gone room go even when the status read gave no answer for it.
describe('readRoomEnds: which rooms have ended and which are gone, in one read', () => {
  // Changed (round 21, Gemini 1): a room that is gone is let go rather than kept 4 hours.
  it('an ended room is ended, a missing one is gone, a live one is neither', async () => {
    const { readRoomEnds } = await import('@/app/data/transcribe-capture-status');
    fromRows.transcribe_rooms = [{ id: 'r-ended', ended_at: '2026-11-04T10:00:00Z' }, { id: 'r-live', ended_at: null }];
    const ends = await readRoomEnds(['r-ended', 'r-live', 'r-gone']);
    expect([...(ends?.ended ?? [])]).toEqual(['r-ended']);
    expect([...(ends?.gone ?? [])]).toEqual(['r-gone']);
    // New (round 48, Gemini 2): the request carries a cancel signal, so a stalled one is closed at the deadline.
    expect(lastSignal.value).toBeInstanceOf(AbortSignal);
    // New (P1711 review round 65, Codex 4): one request, filtered to exactly the rooms given.
    expect(inCalls).toEqual([{ table: 'transcribe_rooms', column: 'id', values: ['r-ended', 'r-live', 'r-gone'] }]);
    // New (round 66, Codex 2 and Gemini 2): and exactly one request ran, for only the two columns it needs.
    expect(ranReads).toEqual([{ table: 'transcribe_rooms', columns: 'id, ended_at' }]);
  });
  // New (round 21, Gemini 3): a failed read is unknown, not ended, so the watcher keeps waiting.
  it('a failed read answers unknown', async () => {
    const { readRoomEnds } = await import('@/app/data/transcribe-capture-status');
    fromRows.transcribe_rooms = [{ id: 'r-ended', ended_at: '2026-11-04T10:00:00Z' }];
    failRead.transcribe_rooms = { message: 'boom' };
    expect(await readRoomEnds(['r-ended'])).toBeNull();
  });
  // New (review round 45, Gemini 1): a read that throws (or runs past its deadline) is unknown too, never a rejection.
  it('a read that throws answers unknown', async () => {
    const { readRoomEnds } = await import('@/app/data/transcribe-capture-status');
    throwRead.transcribe_rooms = new Error('network');
    expect(await readRoomEnds(['r-ended'])).toBeNull();
  });
  // New (round 46, Codex 2): a throw while the query is built is unknown as well.
  it('a query that throws while it is built answers unknown', async () => {
    const { readRoomEnds } = await import('@/app/data/transcribe-capture-status');
    throwBuild.transcribe_rooms = new Error('builder');
    expect(await readRoomEnds(['r-ended'])).toBeNull();
  });
  // New (round 46, Gemini 1): a read that never answers is unknown once its deadline passes.
  it('a read that never answers is unknown at its deadline', async () => {
    const { readRoomEnds, ROOM_ENTRY_TIMEOUT_MS } = await import('@/app/data/transcribe-capture-status');
    hangRead.transcribe_rooms = true;
    vi.useFakeTimers();
    try {
      let settled = false;
      const ends = readRoomEnds(['r-ended']).finally(() => {
        settled = true;
      });
      // Changed (round 47, Codex 3): still waiting 1 ms before the deadline, so an early answer fails this test.
      await vi.advanceTimersByTimeAsync(ROOM_ENTRY_TIMEOUT_MS - 1);
      expect(settled).toBe(false);
      // New (round 49, Gemini 1 and Codex 2): the request is not cancelled before the deadline, and is cancelled at it.
      expect(lastSignal.value?.aborted).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      // Changed (round 48, Codex 4): settled right at the deadline, so a late answer fails here rather than timing out.
      expect(settled).toBe(true);
      expect(lastSignal.value?.aborted).toBe(true);
      expect(await ends).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
  // New (round 22, Gemini 6): no rooms, no read.
  it('no rooms makes no read and answers empty', async () => {
    const { supabase } = await import('@/lib/supabase');
    const from = vi.spyOn(supabase, 'from');
    const { readRoomEnds } = await import('@/app/data/transcribe-capture-status');
    const ends = await readRoomEnds([]);
    expect(ends?.ended.size).toBe(0);
    expect(ends?.gone.size).toBe(0);
    expect(from).not.toHaveBeenCalled();
    from.mockRestore();
  });
});

// New (P1711 review round 32, Gemini 1): the transcript-ready watcher keeps a lookup's answer, so it asks a failed read to
// reject rather than answer "no thread"; every other caller keeps the null answer.
describe('getMyTranscriptThread', () => {
  it('a failed read answers null by default, and rejects when asked to', async () => {
    const quiet = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { getMyTranscriptThread } = await import('@/app/data/transcript-thread');
    rpc.mockResolvedValue({ data: null, error: { message: 'offline' } });
    await expect(getMyTranscriptThread('room-1')).resolves.toBeNull();
    await expect(getMyTranscriptThread('room-1', { throwOnError: true })).rejects.toThrow('offline');
    rpc.mockResolvedValue({ data: [], error: null });
    await expect(getMyTranscriptThread('room-1', { throwOnError: true }), 'no thread is still an answer').resolves.toBeNull();
    // New (round 33, Gemini 4): a row maps to the chat and its root message; a row missing either is no thread.
    rpc.mockResolvedValue({ data: [{ conversation_id: 'chat-1', root_message_id: 'm1' }], error: null });
    await expect(getMyTranscriptThread('room-1', { throwOnError: true })).resolves.toEqual({ conversationId: 'chat-1', rootMessageId: 'm1' });
    rpc.mockResolvedValue({ data: [{ conversation_id: 'chat-1', root_message_id: null }], error: null });
    await expect(getMyTranscriptThread('room-1', { throwOnError: true }), 'a row with no root message').resolves.toBeNull();
    // New (round 34, Gemini 5): and the other half, a row with no chat.
    rpc.mockResolvedValue({ data: [{ conversation_id: null, root_message_id: 'm1' }], error: null });
    await expect(getMyTranscriptThread('room-1', { throwOnError: true }), 'a row with no chat').resolves.toBeNull();
    quiet.mockRestore();
  });
});
