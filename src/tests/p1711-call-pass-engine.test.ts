/**
 * P1711 review round 5: since round 4 a pass whose engine step failed stays counted by the 6-per-5-minutes rule, and
 * the server answers 503 `engine`. The client must not retry that answer (each retry would spend another pass). The
 * control is any other 503, which is still retried up to CALL_PASS_MAX_ATTEMPTS.
 */
import { describe, expect, it, vi } from 'vitest';
import { CALL_PASS_MAX_ATTEMPTS, requestCallPass, type InvokeOutcome } from '@/lib/calls/call-pass';

vi.mock('@/lib/supabase', () => ({ supabase: {} }));

function answering(body: unknown) {
  return vi.fn(async (): Promise<InvokeOutcome> => ({
    data: null,
    error: { context: new Response(JSON.stringify(body), { status: 503 }) },
  }));
}
const base = {
  getToken: async () => 'tok',
  sleep: async () => {},
  random: () => 0,
  isHidden: () => false,
  onHidden: () => () => {},
};

describe('P1711 call pass: an engine failure after the pass was spent', () => {
  it('503 engine is final: one attempt, unavailable', async () => {
    const invoke = answering({ error: 'engine' });
    expect(await requestCallPass('c1', { ...base, invoke })).toEqual({ ok: false, reason: 'unavailable' });
    expect(invoke).toHaveBeenCalledTimes(1);
  });
  it('control: another 503 is retried to the attempt limit', async () => {
    const invoke = answering({ error: 'unavailable' });
    expect(await requestCallPass('c1', { ...base, invoke })).toEqual({ ok: false, reason: 'unavailable' });
    expect(invoke).toHaveBeenCalledTimes(CALL_PASS_MAX_ATTEMPTS);
  });
});
