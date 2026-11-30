/**
 * @file p1711-ring-answered-here.test.ts
 * @description P1711 review round 5j (Opus N3, Codex 2): whether an "answered" ring reply was answered BY that request
 * (both pressed Call, D17) or before it (on another device of mine, D8) is read from the reply itself: the server's
 * crossing branch stamps `answered_at = now()` in the transaction whose `server_now` is the same now(), so the two are
 * equal exactly then. The round-5i rule guessed from the answer's age (within 1 s), which called an answer on another
 * device less than a second old, or one stamped while the ring waited on the lock, a crossing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabase', () => ({ supabase: { rpc: (...a: unknown[]) => h.rpc(...a) } }));

import { ringCall } from '@/app/data/chat-calls';

const reply = (over: Record<string, unknown>) => ({
  call_id: 'call-1', conversation_id: 'dm-1', started_at: '2026-11-26T10:00:00.1+00:00', ends_at: '2026-11-26T11:00:00.1+00:00',
  started_by: 'other', video: false, ring_until: '2026-11-26T10:00:45.1+00:00', rang_at: '2026-11-26T10:00:01+00:00',
  ended_at: null, end_reason: null, people: 0, ...over,
});

beforeEach(() => h.rpc.mockReset());

describe('P1711 a ring reply says whether its own request answered the call (review round 5j)', () => {
  it('both pressed Call: answered_at equals server_now, so answeredHere is true', async () => {
    const now = '2026-11-26T10:00:05.123456+00:00';
    h.rpc.mockResolvedValue({ data: reply({ status: 'answered', answered_at: now, server_now: now }), error: null });
    const r = await ringCall('dm-1', false);
    expect(r).toMatchObject({ ok: true, status: 'answered', answeredHere: true });
  });
  it('answered on another device 0.3 s before this request (the old rule called this a crossing): false', async () => {
    h.rpc.mockResolvedValue({
      data: reply({ status: 'answered', answered_at: '2026-11-26T10:00:04.823456+00:00', server_now: '2026-11-26T10:00:05.123456+00:00' }),
      error: null,
    });
    const r = await ringCall('dm-1', false);
    expect(r).toMatchObject({ ok: true, status: 'answered', answeredHere: false });
  });
  it('answered while the ring waited on the lock (answered_at after server_now): false', async () => {
    h.rpc.mockResolvedValue({
      data: reply({ status: 'answered', answered_at: '2026-11-26T10:00:05.200001+00:00', server_now: '2026-11-26T10:00:05.123456+00:00' }),
      error: null,
    });
    const r = await ringCall('dm-1', false);
    expect(r).toMatchObject({ ok: true, status: 'answered', answeredHere: false });
  });
  it('control: a ringing reply is not answered here, whatever its stamps', async () => {
    const now = '2026-11-26T10:00:05.123456+00:00';
    h.rpc.mockResolvedValue({ data: reply({ status: 'ringing', answered_at: null, server_now: now }), error: null });
    const r = await ringCall('dm-1', false);
    expect(r).toMatchObject({ ok: true, status: 'ringing', answeredHere: false });
  });
});
