/**
 * P1799 review r1 (Opus 7): the upload queue is one person's. While the browser is signed in as someone else (an account
 * switch under way), it signs nothing and sends no finish report, so the signer never answers "not yours" and the
 * person's segments are never dropped. Signed in as its own person, it signs and uploads as before.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, cleanup, waitFor } from '@testing-library/react';
import { SegmentStore } from '@/lib/recording/segment-store';

const h = vi.hoisted(() => ({
  who: vi.fn(),
  sign: vi.fn(),
  finish: vi.fn(),
  store: null as unknown as SegmentStore,
}));

vi.mock('@/app/data/call-recordings', () => ({
  signedInUserId: () => h.who(),
  signSegmentUpload: (...a: unknown[]) => h.sign(...a),
  reportFinish: (...a: unknown[]) => h.finish(...a),
  RecordingSignError: class extends Error {},
  getLiveRecording: vi.fn(), joinRecording: vi.fn(), markPresent: vi.fn(), recordingServerNow: vi.fn(),
  startRecording: vi.fn(), stopRecording: vi.fn(), startSpan: vi.fn(),
}));
vi.mock('@/lib/recording/segment-store', async (orig) => ({
  ...(await orig<typeof import('@/lib/recording/segment-store')>()),
  recordingSegmentStore: () => h.store,
}));

import { useRecordingUploads } from '@/app/contexts/use-call-recording';

const USER = 'user-id-1234';

async function storeOne() {
  await h.store.save(
    { userId: USER, recordingId: 'rec-1', deviceId: 'dev-1', track: 'av', span: 0, seq: 0, mime: 'video/webm', arrivedServerMs: null, storedAt: Date.now() },
    new Blob([new Uint8Array(5)]),
  );
}

describe('useRecordingUploads: signed in as someone else (P1799 review r1)', () => {
  beforeEach(() => {
    h.store = new SegmentStore(null);
    h.who.mockReset();
    h.sign.mockReset();
    h.finish.mockReset();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 200 })));
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('signs nothing and keeps the segment while the login is another person', async () => {
    h.who.mockResolvedValue('someone-else');
    await storeOne();
    renderHook(() => useRecordingUploads(USER));
    await waitFor(() => expect(h.who).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 50));
    expect(h.sign).not.toHaveBeenCalled();
    expect(await h.store.pending(USER)).toHaveLength(1);
  });

  it('signed in as its own person, it signs the segment and sends its size', async () => {
    h.who.mockResolvedValue(USER);
    h.sign.mockResolvedValue({ uploadUrl: 'https://upload.test/s1', object: 'x' });
    await storeOne();
    renderHook(() => useRecordingUploads(USER));
    await waitFor(() => expect(h.sign).toHaveBeenCalledTimes(1));
    expect(h.sign.mock.calls[0][0]).toMatchObject({ recordingId: 'rec-1', seq: 0, bytes: 5 });
    await waitFor(async () => expect(await h.store.pending(USER)).toHaveLength(0));
  });
});
