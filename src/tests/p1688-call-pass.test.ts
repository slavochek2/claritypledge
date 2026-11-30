/**
 * P1688: the pass request. The session lookup, the function call, sleep, randomness and page visibility are stand-ins.
 */
import { describe, expect, it, vi } from 'vitest';
import {
  CALL_PASS_BACKOFF_BASE_MS,
  CALL_PASS_BACKOFF_JITTER_MS,
  CALL_PASS_MAX_ATTEMPTS,
  PASS_REFUSALS,
  requestCallPass,
  type CallPassDeps,
  type InvokeOutcome,
} from '@/lib/calls/call-pass';

const OK: InvokeOutcome = { data: { token: 't', url: 'wss://x.example' }, error: null };
const httpError = (status: number): InvokeOutcome => ({ data: null, error: { context: new Response('{}', { status }) } });
const networkError: InvokeOutcome = { data: null, error: { message: 'fetch failed' } as { context?: unknown } };

function rig(outcomes: InvokeOutcome[], hidden = false) {
  const invoke = vi.fn(async () => outcomes[Math.min(invoke.mock.calls.length - 1, outcomes.length - 1)]);
  const sleep = vi.fn(async () => undefined);
  const getToken = vi.fn(async () => 'session-token');
  const deps: Partial<CallPassDeps> = { getToken, invoke, sleep, random: () => 0.5, isHidden: () => hidden, onHidden: () => () => undefined };
  return { invoke, sleep, getToken, deps };
}

describe('P1688 requestCallPass', () => {
  it('returns the pass on success with one request', async () => {
    const r = rig([OK]);
    expect(await requestCallPass('c1', r.deps)).toEqual({ ok: true, pass: { token: 't', url: 'wss://x.example' } });
    expect(r.invoke).toHaveBeenCalledTimes(1);
    expect(r.invoke.mock.calls[0].slice(0, 2)).toEqual(['c1', 'session-token']);
  });

  it('exhausts exactly 3 attempts on 5xx, with backoff and jitter between them', async () => {
    const r = rig([httpError(500)]);
    expect(CALL_PASS_MAX_ATTEMPTS).toBe(3);
    expect(await requestCallPass('c1', r.deps)).toEqual({ ok: false, reason: 'failed' });
    expect(r.invoke).toHaveBeenCalledTimes(3);
    expect(r.sleep).toHaveBeenCalledTimes(2);
    const jitter = Math.floor(0.5 * CALL_PASS_BACKOFF_JITTER_MS);
    expect(r.sleep.mock.calls.map((c) => c[0])).toEqual([CALL_PASS_BACKOFF_BASE_MS + jitter, CALL_PASS_BACKOFF_BASE_MS * 2 + jitter]);
  });

  it('a 503 that never heals is unavailable after 3 attempts', async () => {
    const r = rig([httpError(503)]);
    expect(await requestCallPass('c1', r.deps)).toEqual({ ok: false, reason: 'unavailable' });
    expect(r.invoke).toHaveBeenCalledTimes(3);
  });

  it('retries a network error and succeeds when the second attempt works', async () => {
    const r = rig([networkError, OK]);
    expect((await requestCallPass('c1', r.deps)).ok).toBe(true);
    expect(r.invoke).toHaveBeenCalledTimes(2);
  });

  it('a thrown request counts as a network error', async () => {
    const r = rig([OK]);
    r.invoke.mockRejectedValue(new Error('boom'));
    expect(await requestCallPass('c1', r.deps)).toEqual({ ok: false, reason: 'failed' });
    expect(r.invoke).toHaveBeenCalledTimes(3);
  });

  it.each([[403, 'refused'], [401, 'signed_out'], [400, 'failed'], [404, 'failed']] as const)(
    'a %i is final after exactly 1 attempt (%s)',
    async (status, reason) => {
      const r = rig([httpError(status)]);
      expect(await requestCallPass('c1', r.deps)).toEqual({ ok: false, reason });
      expect(r.invoke).toHaveBeenCalledTimes(1);
      expect(r.sleep).not.toHaveBeenCalled();
    },
  );

  it('no session means signed_out and no request', async () => {
    const r = rig([OK]);
    r.getToken.mockResolvedValue(null as never);
    expect(await requestCallPass('c1', r.deps)).toEqual({ ok: false, reason: 'signed_out' });
    expect(r.invoke).not.toHaveBeenCalled();
  });

  it('makes no request while the page is hidden, and does not even read the session', async () => {
    const r = rig([OK], true);
    expect(await requestCallPass('c1', r.deps)).toEqual({ ok: false, reason: 'unavailable' });
    expect(r.invoke).not.toHaveBeenCalled();
    expect(r.getToken).not.toHaveBeenCalled();
  });

  it('a page that goes hidden while the session token is being read sends nothing', async () => {
    const r = rig([OK]);
    let hidden = false;
    let release!: (t: string) => void;
    r.getToken.mockImplementation(() => new Promise<string>((res) => { release = res; }));
    const pending = requestCallPass('c1', { ...r.deps, isHidden: () => hidden });
    hidden = true; // while the lookup is deferred
    release('session-token');
    expect(await pending).toEqual({ ok: false, reason: 'unavailable' });
    expect(r.invoke).not.toHaveBeenCalled();
  });

  it('aborts a request in flight when the page becomes hidden', async () => {
    const r = rig([OK]);
    let fireHidden!: () => void;
    let seen!: AbortSignal;
    r.invoke.mockImplementation((_id: string, _tok: string, signal: AbortSignal) => {
      seen = signal;
      // like fetch: rejects when aborted
      return new Promise<InvokeOutcome>((_res, rej) => signal.addEventListener('abort', () => rej(new Error('aborted'))));
    });
    const pending = requestCallPass('c1', { ...r.deps, onHidden: (cb) => { fireHidden = cb; return () => undefined; } });
    await vi.waitFor(() => expect(seen).toBeDefined());
    fireHidden();
    expect(seen.aborted).toBe(true);
    expect(await pending).toEqual({ ok: false, reason: 'unavailable' });
    expect(r.invoke).toHaveBeenCalledTimes(1);
  });

  it('a cancelled caller stops the retries: fail once, abort during the backoff, exactly 1 request', async () => {
    const r = rig([httpError(500)]);
    const ctl = new AbortController();
    r.sleep.mockImplementation(async () => {
      ctl.abort();
    });
    const result = await requestCallPass('c1', { ...r.deps, signal: ctl.signal });
    expect(result).toEqual({ ok: false, reason: 'unavailable' });
    expect(r.invoke).toHaveBeenCalledTimes(1);
    expect(r.sleep).toHaveBeenCalledTimes(1);
  });

  it('an abort that lands after an attempt settled but before the backoff starts is not missed', async () => {
    const r = rig([httpError(500)]);
    const ctl = new AbortController();
    // the unsubscribe runs in the attempt's cleanup, after its abort listener is gone: abort exactly there
    const onHidden = () => () => ctl.abort();
    const result = await requestCallPass('c1', { ...r.deps, onHidden, signal: ctl.signal });
    expect(result).toEqual({ ok: false, reason: 'unavailable' });
    expect(r.invoke).toHaveBeenCalledTimes(1);
    expect(r.sleep).not.toHaveBeenCalled();
  });

  it('a sleep given an already-aborted signal ends at once (real sleep, fake timers)', async () => {
    vi.useFakeTimers();
    try {
      const r = rig([httpError(500)]);
      const ctl = new AbortController();
      const { sleep: _unused, ...rest } = r.deps;
      void _unused;
      r.invoke.mockImplementationOnce(async () => {
        ctl.abort();
        return httpError(500);
      });
      const result = await requestCallPass('c1', { ...rest, signal: ctl.signal });
      expect(result).toEqual({ ok: false, reason: 'unavailable' });
      expect(r.invoke).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('the backoff ends early when the page becomes hidden, and no later attempt is sent', async () => {
    const r = rig([httpError(500)]);
    let fireHidden: (() => void) | null = null;
    let waitSignal!: AbortSignal;
    r.sleep.mockImplementation(async (_ms: number, signal?: AbortSignal) => {
      waitSignal = signal!;
      fireHidden?.();
    });
    const result = await requestCallPass('c1', { ...r.deps, onHidden: (cb) => { fireHidden = cb; return () => undefined; } });
    expect(waitSignal.aborted).toBe(true);
    expect(result).toEqual({ ok: false, reason: 'unavailable' });
    expect(r.invoke).toHaveBeenCalledTimes(1);
  });

  it('hidden before the session read: the session is never read', async () => {
    const r = rig([OK], true);
    await requestCallPass('c1', r.deps);
    expect(r.getToken).not.toHaveBeenCalled();
  });

  it('an already-aborted caller sends nothing', async () => {
    const r = rig([OK]);
    const ctl = new AbortController();
    ctl.abort();
    expect(await requestCallPass('c1', { ...r.deps, signal: ctl.signal })).toEqual({ ok: false, reason: 'unavailable' });
    expect(r.invoke).not.toHaveBeenCalled();
  });

  it('the backoff wait itself ends when the caller aborts', async () => {
    vi.useFakeTimers();
    try {
      const r = rig([httpError(500)]);
      const ctl = new AbortController();
      const { sleep: _unused, ...rest } = r.deps;
      void _unused;
      const pending = requestCallPass('c1', { ...rest, signal: ctl.signal });
      await vi.advanceTimersByTimeAsync(10); // attempt 1 fails, the real sleep starts
      ctl.abort();
      await vi.advanceTimersByTimeAsync(1);
      expect(await pending).toEqual({ ok: false, reason: 'unavailable' });
      expect(r.invoke).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a malformed success is failed and not retried', async () => {
    const r = rig([{ data: { token: '', url: 'x' }, error: null }]);
    expect(await requestCallPass('c1', r.deps)).toEqual({ ok: false, reason: 'failed' });
    expect(r.invoke).toHaveBeenCalledTimes(1);
  });
});

describe('P1711 requestCallPass: the server says why it refused', () => {
  const refusedWith = (body: string): InvokeOutcome => ({ data: null, error: { context: new Response(body, { status: 403 }) } });

  it.each(PASS_REFUSALS.map((r) => [r]))('a 403 naming %s is that refusal, after 1 attempt', async (reason) => {
    const r = rig([refusedWith(JSON.stringify({ error: 'refused', reason }))]);
    expect(await requestCallPass('c1', r.deps)).toEqual({ ok: false, reason });
    expect(r.invoke).toHaveBeenCalledTimes(1);
  });

  it.each([['{}'], ['not json'], [JSON.stringify({ reason: 'something_new' })], [JSON.stringify({ reason: 7 })]])(
    'a 403 whose body is %s is a plain refusal',
    async (body) => {
      const r = rig([refusedWith(body)]);
      expect(await requestCallPass('c1', r.deps)).toEqual({ ok: false, reason: 'refused' });
    },
  );

  it('carries the call id and its end on a pass', async () => {
    const r = rig([{ data: { token: 't', url: 'wss://x.example', callId: 'call-1', endsAt: 1_900_000_000 }, error: null }]);
    expect(await requestCallPass('c1', r.deps)).toEqual({
      ok: true,
      pass: { token: 't', url: 'wss://x.example', callId: 'call-1', endsAt: 1_900_000_000 },
    });
  });
});
