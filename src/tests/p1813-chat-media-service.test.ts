/**
 * P1813: the client half of chat-media. The edge function and storage are stubbed (supabase.functions.invoke and fetch);
 * these pin the order of the calls (upload -> PUT -> commit), that a failed PUT never reaches commit, how statuses map to the
 * verbatim messages, the receipt that lets Retry skip the uploads, and the view-URL cache.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.fn();
// The service subscribes to auth changes when it is imported, so the listener slot must exist before the mock runs.
const auth = vi.hoisted(() => ({ listener: null as null | ((event: string, session: { user: { id: string } } | null) => void) }));
vi.mock('@/lib/supabase', () => ({
  supabase: {
    functions: { invoke: (...a: unknown[]) => invoke(...a) }, rpc: vi.fn(), from: vi.fn(), channel: vi.fn(), removeChannel: vi.fn(),
    auth: { onAuthStateChange: (cb: (event: string, session: { user: { id: string } } | null) => void) => { auth.listener = cb; return { data: { subscription: { unsubscribe: () => undefined } } }; } },
  },
}));
const clearCache = vi.fn();
vi.mock('@/lib/list-return-cache', () => ({ clearListReturnCache: () => clearCache() }));

import {
  DAILY_LIMIT_MESSAGE, MESSAGE_COLUMNS, MediaError, forgetMessageMediaUrls, getMessageMediaUrls, sendPhotos,
  type PreparedPhoto,
} from '@/app/data/chat-service';

const CONV = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const photo = (n = 1000): PreparedPhoto => ({ photo: new Blob([new Uint8Array(n)]), thumb: new Blob([new Uint8Array(10)]), width: 800, height: 600 });
const grant = (id: string) => ({
  uploadId: id,
  photo: { uploadUrl: `https://storage.googleapis.com/b/${id}.jpg`, uploadHeaders: { 'content-type': 'image/jpeg' } },
  thumb: { uploadUrl: `https://storage.googleapis.com/b/${id}_t.jpg`, uploadHeaders: { 'content-type': 'image/jpeg' } },
});
const msgRow = { id: 'm1', conversation_id: CONV, author_id: 'u1', body: null, created_at: '2026-12-01T10:00:00Z', edited_at: null, deleted_at: null, reply_to_id: null, thread_root_id: null, forwarded_from_message_id: null, forward_snapshot: null, kind: 'message', attachment_kind: null, attachment_id: null, media: [{ id: 'u1', w: 800, h: 600 }] };
const httpError = (status: number) => ({ message: 'x', context: new Response('{}', { status }) });

let calls: string[];
let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  calls = [];
  invoke.mockReset();
  clearCache.mockReset();
  fetchMock = vi.fn(async (url: string) => { calls.push(`PUT ${url}`); return new Response(null, { status: 200 }); });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

function happyInvoke() {
  invoke.mockImplementation(async (_fn: string, { body }: { body: { mode: string } }) => {
    calls.push(body.mode);
    if (body.mode === 'upload') return { data: { items: [grant('u1'), grant('u2')], expiresInSeconds: 300 }, error: null };
    return { data: { message: msgRow }, error: null };
  });
}

describe('P1813 sendPhotos', () => {
  it('uploads, PUTs every blob with the signed headers, then commits, in that order', async () => {
    happyInvoke();
    const m = await sendPhotos(CONV, [photo(), photo()], { body: 'hi', clientId: 'cid', replyToId: 'r1' });
    // The photos upload in parallel, so only the frame is ordered: upload first, commit last, the four PUTs between.
    expect(calls).toHaveLength(6);
    expect(calls.slice(1, 5).sort()).toEqual([
      'PUT https://storage.googleapis.com/b/u1.jpg', 'PUT https://storage.googleapis.com/b/u1_t.jpg',
      'PUT https://storage.googleapis.com/b/u2.jpg', 'PUT https://storage.googleapis.com/b/u2_t.jpg',
    ]);
    expect(calls[0]).toBe('upload');
    expect(calls.at(-1)).toBe('commit');
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ method: 'PUT', headers: { 'content-type': 'image/jpeg' } });
    expect(invoke.mock.calls[0]![1].body.items).toEqual([{ bytes: 1000, thumbBytes: 10 }, { bytes: 1000, thumbBytes: 10 }]);
    expect(invoke.mock.calls[1]![1].body).toMatchObject({ mode: 'commit', conversationId: CONV, uploadIds: ['u1', 'u2'], body: 'hi', clientId: 'cid', replyToId: 'r1' });
    expect(m.media).toEqual([{ id: 'u1', width: 800, height: 600 }]);
    expect(clearCache).toHaveBeenCalled();
  });

  it('never commits when a PUT fails', async () => {
    happyInvoke();
    fetchMock.mockImplementation(async (url: string) => new Response(null, { status: url.endsWith('u2.jpg') ? 403 : 200 }));
    const progress = vi.fn();
    await expect(sendPhotos(CONV, [photo(), photo()], { onProgress: progress })).rejects.toBeInstanceOf(MediaError);
    expect(invoke.mock.calls.map((c) => c[1].body.mode)).toEqual(['upload']);
    expect(progress).toHaveBeenCalledWith(1, 'failed');
    expect(progress).toHaveBeenCalledWith(0, 'done');
  });

  it('maps 429 to the daily-limit message, 403 to not_member and 413 to too_large', async () => {
    invoke.mockResolvedValueOnce({ data: null, error: httpError(429) });
    await expect(sendPhotos(CONV, [photo()])).rejects.toMatchObject({ reason: 'daily_limit', message: DAILY_LIMIT_MESSAGE });
    expect(DAILY_LIMIT_MESSAGE).toBe("You've shared a lot of photos today. Try again tomorrow.");
    invoke.mockResolvedValueOnce({ data: null, error: httpError(403) });
    await expect(sendPhotos(CONV, [photo()])).rejects.toMatchObject({ reason: 'not_member' });
    invoke.mockResolvedValueOnce({ data: null, error: httpError(413) });
    await expect(sendPhotos(CONV, [photo()])).rejects.toMatchObject({ reason: 'too_large' });
  });

  it('a failed commit carries a receipt, and resuming with it commits again without uploading', async () => {
    let commits = 0;
    invoke.mockImplementation(async (_fn: string, { body }: { body: { mode: string } }) => {
      if (body.mode === 'upload') return { data: { items: [grant('u1')] }, error: null };
      return ++commits === 1 ? { data: null, error: httpError(503) } : { data: { message: msgRow }, error: null };
    });
    const err = await sendPhotos(CONV, [photo()], { clientId: 'cid' }).catch((e) => e as MediaError);
    expect(err).toBeInstanceOf(MediaError);
    expect((err as MediaError).receipt).toEqual({ conversationId: CONV, uploadIds: ['u1'] });
    fetchMock.mockClear();
    await sendPhotos(CONV, [photo()], { clientId: 'cid', resume: (err as MediaError).receipt });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(invoke.mock.calls.map((c) => c[1].body.mode)).toEqual(['upload', 'commit', 'commit']);
  });

  it('a commit refused as expired (410) carries no receipt, so the next attempt uploads afresh instead of looping on 410', async () => {
    invoke.mockImplementation(async (_fn: string, { body }: { body: { mode: string } }) => {
      if (body.mode === 'upload') return { data: { items: [grant('u1')] }, error: null };
      return { data: null, error: httpError(410) };
    });
    const err = await sendPhotos(CONV, [photo()], { clientId: 'cid', resume: { conversationId: CONV, uploadIds: ['old'] } })
      .catch((e) => e as MediaError);
    expect(err).toBeInstanceOf(MediaError);
    expect((err as MediaError).status).toBe(410);
    expect((err as MediaError).reason).toBe('failed'); // still retryable
    expect((err as MediaError).receipt).toBeUndefined();
  });

  it('refuses an empty or oversized set before any call', async () => {
    await expect(sendPhotos(CONV, [])).rejects.toBeInstanceOf(MediaError);
    await expect(sendPhotos(CONV, Array.from({ length: 11 }, () => photo()))).rejects.toBeInstanceOf(MediaError);
    expect(invoke).not.toHaveBeenCalled();
  });

  it('the columns clients select include media', () => {
    expect(MESSAGE_COLUMNS).toContain('media');
  });
});

describe('P1813 getMessageMediaUrls', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(new Date('2026-12-01T10:00:00Z')); });
  afterEach(() => vi.useRealTimers());

  const view = (id: string) => ({ data: { items: [{ id, thumbUrl: 't', url: 'u' }], expiresInSeconds: 120 }, error: null });

  it('reuses the answer until 15 s before it expires, then asks again', async () => {
    invoke.mockResolvedValue(view('a'));
    await getMessageMediaUrls('msg-cache');
    await getMessageMediaUrls('msg-cache');
    expect(invoke).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date('2026-12-01T10:01:44Z')); // 104 s: inside the 105 s window
    await getMessageMediaUrls('msg-cache');
    expect(invoke).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date('2026-12-01T10:01:46Z')); // 106 s: past it
    await getMessageMediaUrls('msg-cache');
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('forgetting a message makes the next call ask again', async () => {
    invoke.mockResolvedValue(view('a'));
    await getMessageMediaUrls('msg-forget');
    forgetMessageMediaUrls('msg-forget');
    await getMessageMediaUrls('msg-forget');
    expect(invoke).toHaveBeenCalledTimes(2);
  });

  it('links are never reused by another person: a change of signed-in person drops the cache and an answer asked before it', async () => {
    const as = (id: string | null) => auth.listener?.(id ? 'SIGNED_IN' : 'SIGNED_OUT', id ? { user: { id } } : null);
    as('person-a');
    invoke.mockResolvedValue(view('a'));
    await getMessageMediaUrls('msg-owner');
    await getMessageMediaUrls('msg-owner');
    expect(invoke).toHaveBeenCalledTimes(1); // control: the same person reuses the answer
    as('person-a'); // a repeated event for the same person (token refresh) keeps it
    await getMessageMediaUrls('msg-owner');
    expect(invoke).toHaveBeenCalledTimes(1);
    as(null);
    as('person-b');
    await getMessageMediaUrls('msg-owner');
    expect(invoke).toHaveBeenCalledTimes(2); // person B asks the server, never gets A's links

    // An answer still in flight when the person changes is not stored for the next one.
    let answer: (v: unknown) => void = () => undefined;
    invoke.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    const pending = getMessageMediaUrls('msg-late');
    as('person-c');
    answer(view('late'));
    await pending;
    invoke.mockResolvedValue(view('c'));
    await getMessageMediaUrls('msg-late');
    expect(invoke).toHaveBeenCalledTimes(4);
  });

  it('a 410 or an empty answer is no items, and is not cached', async () => {
    invoke.mockResolvedValueOnce({ data: null, error: httpError(410) });
    expect(await getMessageMediaUrls('msg-gone')).toEqual({ items: [] });
    invoke.mockResolvedValueOnce({ data: { items: [], expiresInSeconds: 120 }, error: null });
    expect(await getMessageMediaUrls('msg-gone')).toEqual({ items: [] });
    expect(invoke).toHaveBeenCalledTimes(2);
  });
});
