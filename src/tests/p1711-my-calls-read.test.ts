/**
 * @file p1711-my-calls-read.test.ts
 * @description P1711 review round 58 (Gemini 3, Codex 3): the person's calls read passes its cancel signal to the request,
 * and a read this tab cancelled returns "unknown" without a warning. The control: a read that fails on its own warns.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Test changed (review round 67, Gemini 1 and 3, Codex 4): `from` is mocked too, for the one-call read below.
const h = vi.hoisted(() => ({ rpc: vi.fn(), abortSignal: vi.fn(), from: vi.fn() }));
vi.mock('@/lib/supabase', () => ({
  supabase: { rpc: (...a: unknown[]) => h.rpc(...a), from: (...a: unknown[]) => h.from(...a) },
}));

import { getCall, getMyCalls } from '@/app/data/chat-calls';

/** The one-call read's query: select, eq, then abortSignal (when given) and maybeSingle answering `value`. */
function oneCall(value: () => Promise<unknown>) {
  const q: Record<string, unknown> = {};
  q.select = () => q;
  q.eq = () => q;
  q.abortSignal = (s: AbortSignal) => { h.abortSignal(s); return q; };
  q.maybeSingle = () => value();
  return q;
}

/** A request that answers `value`, and records the signal it was given. */
function request(value: unknown) {
  const p = Promise.resolve(value) as Promise<unknown> & { abortSignal: (s: AbortSignal) => Promise<unknown> };
  p.abortSignal = (s: AbortSignal) => { h.abortSignal(s); return Promise.resolve(value); };
  return p;
}

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  h.rpc.mockReset();
  h.from.mockReset();
  h.abortSignal.mockReset();
  warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => warn.mockRestore());

describe('getMyCalls', () => {
  it('passes its cancel signal to the request', async () => {
    h.rpc.mockReturnValue(request({ data: { calls: [], server_now: null }, error: null }));
    const ac = new AbortController();
    expect(await getMyCalls(ac.signal)).toEqual([]);
    expect(h.rpc).toHaveBeenCalledWith('chat_calls_mine');
    expect(h.abortSignal).toHaveBeenCalledWith(ac.signal);
  });

  it('a read this tab cancelled is unknown, with no warning', async () => {
    h.rpc.mockReturnValue(request({ data: null, error: { message: 'AbortError: aborted' } }));
    const ac = new AbortController();
    ac.abort();
    expect(await getMyCalls(ac.signal)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it('control: a read that fails on its own is unknown, with a warning', async () => {
    h.rpc.mockReturnValue(request({ data: null, error: { message: 'boom' } }));
    expect(await getMyCalls(new AbortController().signal)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });

  // New (review round 69, Gemini 2): calls that answer a read cancelled while it was out are not returned. Control: the
  // same answer, not cancelled, is returned.
  it('an answer to a cancelled read is not returned', async () => {
    const ac = new AbortController();
    const p = Promise.resolve() as Promise<unknown> & { abortSignal: (s: AbortSignal) => Promise<unknown> };
    p.abortSignal = () => { ac.abort(); return Promise.resolve({ data: { calls: [], server_now: null }, error: null }); };
    h.rpc.mockReturnValue(p);
    expect(await getMyCalls(ac.signal)).toBeNull();
    h.rpc.mockReturnValue(request({ data: { calls: [], server_now: null }, error: null }));
    expect(await getMyCalls(new AbortController().signal)).toEqual([]);
  });

  // Review round 59 (Codex 3, Gemini 2): the request rejecting rather than answering with an error.
  it('a rejected read this tab cancelled is unknown, with no warning; a rejected read it did not cancel warns', async () => {
    const rejecting = () => {
      const p = Promise.resolve() as Promise<unknown> & { abortSignal: (s: AbortSignal) => Promise<unknown> };
      p.abortSignal = () => Promise.reject(new Error('AbortError: aborted'));
      return p;
    };
    h.rpc.mockReturnValue(rejecting());
    const ac = new AbortController();
    ac.abort();
    expect(await getMyCalls(ac.signal)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
    h.rpc.mockReturnValue(rejecting());
    expect(await getMyCalls(new AbortController().signal)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
});

// New (review round 67, Gemini 1 and 3, Codex 4): the one-call read that gives an ended call's reason.
describe('getCall', () => {
  it('passes its cancel signal to the request', async () => {
    h.from.mockReturnValue(oneCall(async () => ({ data: null, error: null })));
    const ac = new AbortController();
    expect(await getCall('call-5', ac.signal)).toBeNull();
    expect(h.from).toHaveBeenCalledWith('chat_calls');
    expect(h.abortSignal).toHaveBeenCalledWith(ac.signal);
  });

  it('a read this tab cancelled is unknown, with no warning, whether it answers an error or rejects', async () => {
    const ac = new AbortController();
    ac.abort();
    h.from.mockReturnValue(oneCall(async () => ({ data: null, error: { message: 'AbortError: aborted' } })));
    expect(await getCall('call-5', ac.signal)).toBeNull();
    h.from.mockReturnValue(oneCall(() => Promise.reject(new Error('AbortError: aborted'))));
    expect(await getCall('call-5', ac.signal)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  // New (review round 68, Codex 3): a row that arrives after the read was cancelled is not returned. Control: the same row
  // with the signal never cancelled is returned.
  it('a row that answers a cancelled read is not returned', async () => {
    const callRow = { id: 'call-5', conversation_id: 'c1', started_at: '2026-01-01T00:00:00Z', ends_at: '2026-01-01T01:05:00Z', ended_at: '2026-01-01T01:00:00Z', end_reason: 'hour' };
    const ac = new AbortController();
    h.from.mockReturnValue(oneCall(async () => { ac.abort(); return { data: callRow, error: null }; }));
    expect(await getCall('call-5', ac.signal)).toBeNull();
    h.from.mockReturnValue(oneCall(async () => ({ data: callRow, error: null })));
    expect(await getCall('call-5', new AbortController().signal)).toMatchObject({ id: 'call-5', endReason: 'hour' });
  });

  it('control: a read that fails on its own, or throws while built, is unknown, with a warning', async () => {
    h.from.mockReturnValue(oneCall(async () => ({ data: null, error: { message: 'boom' } })));
    expect(await getCall('call-5', new AbortController().signal)).toBeNull();
    h.from.mockImplementation(() => { throw new Error('no client'); });
    expect(await getCall('call-5')).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
  });
});
