/**
 * @file p1892-call-pass.test.ts
 * @description P1892: what the call pass tells a host about their hours, and the refusal of a guest whose host has none left.
 */
import { describe, expect, it } from 'vitest';
import { PASS_REFUSALS, hostHoursLeftOf, requestCallPass, type CallPassDeps } from '@/lib/calls/call-pass';

async function ask(answer: { data: unknown; error: { context?: unknown } | null }) {
  const deps: Partial<CallPassDeps> = {
    getToken: async () => 'session-token', invoke: async () => answer, sleep: async () => undefined,
    random: () => 0.5, isHidden: () => false, onHidden: () => () => undefined,
  };
  return requestCallPass('c1', deps);
}

async function passed(extra: Record<string, unknown>) {
  const result = await ask({ data: { token: 't', url: 'wss://x.example', ...extra }, error: null });
  if (!result.ok) throw new Error(result.reason);
  return result.pass;
}

describe('the hours on a pass', () => {
  it.each([30, 0])('keeps %i minutes left, with the call they belong to', async (minutes) => {
    const pass = await passed({ callId: 'call-a', hostMinutesLeft: minutes });
    expect(pass.hostMinutesLeft).toBe(minutes);
    expect(hostHoursLeftOf(pass)).toEqual({ callId: 'call-a', minutes });
  });
  it('a pass that says nothing of them tells the host nothing', async () => {
    expect(hostHoursLeftOf(await passed({ callId: 'call-a' }))).toBeNull();
  });
  it('without a call id there is nothing to remember it by, so nothing is told', async () => {
    expect(hostHoursLeftOf(await passed({ hostMinutesLeft: 30 }))).toBeNull();
  });
});

describe("the host's hours are used up", () => {
  it('is a known refusal, so the guest is not told a general one', async () => {
    expect(PASS_REFUSALS).toContain('host_hours_used');
    const context = new Response(JSON.stringify({ reason: 'host_hours_used' }), { status: 403 });
    expect(await ask({ data: null, error: { context } })).toEqual({ ok: false, reason: 'host_hours_used' });
  });
});
