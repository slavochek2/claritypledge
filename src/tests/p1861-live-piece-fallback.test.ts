/**
 * @file p1861-live-piece-fallback.test.ts
 * @description P1861 deploy-order safety: a client that sends the run fields to a server that does not know them yet
 * gets 400 "Unrecognised field". It resends the slice once without them, remembers it for the page's life, and sends the
 * old shape from then on; the end marker (no audio) is then not sent at all.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { SliceRefusedError } from '@/app/data/transcribe-slice-destination';
import { postLiveSlice, postRunEnd, postSlicePayload, resetLivePieceServerForTests, type LivePiece } from '@/app/data/transcribe-live-piece';

const { SIGNED_IN, getSession } = vi.hoisted(() => {
  const SIGNED_IN = { data: { session: { access_token: 'token' } } };
  return { SIGNED_IN, getSession: vi.fn(() => Promise.resolve(SIGNED_IN)) };
});
vi.mock('@/lib/supabase', () => ({ supabase: { auth: { getSession } } }));

const NOW = 1_800_000_000_000;
const RUN = 'cccccccc-3333-4333-8333-cccccccccccc';
const BASE = { roomId: 'r1', sequence: 2, audio: 'AAAA' };
const PIECE: LivePiece = { runId: RUN, endMs: 40_000, last: true, closing: true, cutAt: NOW - 14_000 };
const oldServer = () => new SliceRefusedError('transcribe-slice 400: Unrecognised field in request body', 400, null);

beforeEach(() => { getSession.mockClear(); resetLivePieceServerForTests(); vi.spyOn(Date, 'now').mockReturnValue(NOW); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('P1861: the run fields on the wire', () => {
  it('adds runId and endMs always, and last and closing only when true', async () => {
    const post = vi.fn().mockResolvedValue({ ok: 1 });
    await postLiveSlice(post, BASE, { runId: RUN, endMs: 13_000, last: false, closing: false, cutAt: NOW });
    await postLiveSlice(post, BASE, PIECE);
    expect(post.mock.calls[0][0]).toEqual({ ...BASE, runId: RUN, endMs: 13_000, ageMs: 0 });
    expect(post.mock.calls[1][0]).toEqual({ ...BASE, runId: RUN, endMs: 40_000, last: true, closing: true, ageMs: 14_000 });
  });

  it('the wait is always something the server accepts, even after the clock was moved', async () => {
    const post = vi.fn().mockResolvedValue(null);
    await postLiveSlice(post, BASE, { ...PIECE, cutAt: NOW + 60_000 });
    await postLiveSlice(post, BASE, { ...PIECE, cutAt: NOW - 3_600_000 });
    expect(post.mock.calls.map((c) => c[0].ageMs)).toEqual([0, 150_000]);
  });

  it('with no piece the body is exactly the old shape', async () => {
    const post = vi.fn().mockResolvedValue(null);
    await postLiveSlice(post, BASE, undefined);
    expect(post.mock.calls[0][0]).toEqual(BASE);
  });

  it('an old server (400 Unrecognised field): resends once without the fields, then keeps the old shape', async () => {
    const post = vi.fn().mockRejectedValueOnce(oldServer()).mockResolvedValue({ text: 'x' });
    expect(await postLiveSlice(post, BASE, PIECE)).toEqual({ text: 'x' });
    expect(post).toHaveBeenCalledTimes(2);
    expect(post.mock.calls[1][0]).toEqual(BASE);
    await postLiveSlice(post, BASE, PIECE);
    expect(post, 'the next slice goes out once, in the old shape').toHaveBeenCalledTimes(3);
    expect(post.mock.calls[2][0]).toEqual(BASE);
  });

  it('any other refusal is not mistaken for an old server', async () => {
    const gone = new SliceRefusedError('transcribe-slice 410: This room has ended', 410, null);
    const other400 = new SliceRefusedError('transcribe-slice 400: Invalid run fields', 400, null);
    for (const err of [gone, other400, new Error('network')]) {
      const post = vi.fn().mockRejectedValue(err);
      await expect(postLiveSlice(post, BASE, PIECE)).rejects.toBe(err);
      expect(post).toHaveBeenCalledTimes(1);
    }
    const post = vi.fn().mockResolvedValue(null);
    await postLiveSlice(post, BASE, PIECE);
    expect(post.mock.calls[0][0], 'still sending the new shape').toHaveProperty('runId', RUN);
  });
});

describe('P1861: the end marker', () => {
  it('sends the marker body: run, end, last and closing, no audio', async () => {
    const post = vi.fn().mockResolvedValue({ ended: true });
    await postRunEnd(post, 'r1', 3, { runId: RUN, endMs: 40_000, cutAt: NOW });
    expect(post.mock.calls[0][0]).toEqual({ roomId: 'r1', sequence: 3, runId: RUN, endMs: 40_000, last: true, closing: true, ageMs: 0 });
  });

  it('against an old server it is dropped, and a no-op from then on', async () => {
    const post = vi.fn().mockRejectedValue(oldServer());
    await expect(postRunEnd(post, 'r1', 3, { runId: RUN, endMs: 1, cutAt: NOW })).resolves.toBeUndefined();
    expect(post).toHaveBeenCalledTimes(1);
    await postRunEnd(post, 'r1', 4, { runId: RUN, endMs: 2, cutAt: NOW });
    expect(post, 'known old: nothing is sent').toHaveBeenCalledTimes(1);
  });

  it('once an old server was found by a slice, the marker is a no-op', async () => {
    const post = vi.fn().mockRejectedValueOnce(oldServer()).mockResolvedValue(null);
    await postLiveSlice(post, BASE, PIECE);
    await postRunEnd(post, 'r1', 3, { runId: RUN, endMs: 1, cutAt: NOW });
    expect(post).toHaveBeenCalledTimes(2);
  });

  it('a real refusal of the marker still surfaces', async () => {
    const err = new SliceRefusedError('transcribe-slice 410: This room has ended', 410, null);
    await expect(postRunEnd(vi.fn().mockRejectedValue(err), 'r1', 3, { runId: RUN, endMs: 1, cutAt: NOW })).rejects.toBe(err);
  });
});

describe('P1861: the wait on the wire', () => {
  it('includes the time it took to read the token', async () => {
    const fetched = vi.fn().mockResolvedValue(new Response(JSON.stringify({ text: 'x' }), { status: 200 }));
    vi.stubGlobal('fetch', fetched);
    getSession.mockImplementationOnce(() => {
      vi.mocked(Date.now).mockReturnValue(NOW + 13_000);
      return Promise.resolve(SIGNED_IN);
    });
    await postLiveSlice(postSlicePayload, BASE, PIECE);
    expect(JSON.parse(fetched.mock.calls[0][1].body).ageMs).toBe(27_000);
  });
});

describe('P1861: a cancelled send (sign-out)', () => {
  it('cuts the request under way, and never starts one after the cancel', async () => {
    const fetched = vi.fn((_url: string, init: RequestInit) => new Promise((_, reject) => {
      init.signal!.addEventListener('abort', () => reject(init.signal!.reason));
    }));
    vi.stubGlobal('fetch', fetched);
    const cancel = new AbortController();
    const sent = postSlicePayload(BASE, cancel.signal);
    const outcome = expect(sent).rejects.toMatchObject({ name: 'AbortError' });
    await vi.waitFor(() => expect(fetched).toHaveBeenCalledTimes(1));
    cancel.abort();
    await outcome;
    await expect(postSlicePayload(BASE, cancel.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(fetched).toHaveBeenCalledTimes(1);
  });

  it('a send cancelled before it starts does not even read the token', async () => {
    const cancel = new AbortController();
    cancel.abort();
    await expect(postSlicePayload(BASE, cancel.signal)).rejects.toMatchObject({ name: 'AbortError' });
    expect(getSession).not.toHaveBeenCalled();
  });

  it('works where AbortSignal.any does not exist (iPhones before iOS 17.4)', async () => {
    vi.stubGlobal('AbortSignal', new Proxy(AbortSignal, { get: (t, k) => (k === 'any' ? undefined : Reflect.get(t, k)) }));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ text: 'x' }), { status: 200 })));
    await expect(postSlicePayload(BASE, new AbortController().signal)).resolves.toBeTruthy();
  });
});
