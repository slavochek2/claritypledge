/**
 * P1799 review round 2 (GLM 2): how the signer's HTTP status reaches the upload queue. A 409 means the segment is already
 * in the bucket (an earlier session finished it, and the device lost the answer), so it must be told apart from a
 * storage failure: one is sent, the other is retried.
 */
import { describe, expect, it, vi } from 'vitest';
import { FunctionsHttpError } from '@supabase/supabase-js';

const invoke = vi.fn();
vi.mock('@/lib/supabase', () => ({ supabase: { functions: { invoke: (...a: unknown[]) => invoke(...a) } } }));

import { RecordingSignError, signSegmentUpload } from '@/app/data/call-recordings';

const ARGS = {
  recordingId: 'rec-0001', deviceId: 'device-1234', track: 'av' as const, span: 0, seq: 3,
  contentType: 'video/webm', arrivedServerMs: null, bytes: 10,
};

async function kindFor(status: number): Promise<string> {
  invoke.mockResolvedValueOnce({ data: null, error: new FunctionsHttpError(new Response('{}', { status })) });
  const e = await signSegmentUpload(ARGS).then(() => null, (err: unknown) => err);
  expect(e).toBeInstanceOf(RecordingSignError);
  return (e as RecordingSignError).kind;
}

describe('P1799 signer status', () => {
  it('409 is "exists"; 410 "gone"; 502 "unavailable"', async () => {
    expect(await kindFor(409)).toBe('exists');
    expect(await kindFor(410)).toBe('gone');
    expect(await kindFor(502)).toBe('unavailable');
  });
});
