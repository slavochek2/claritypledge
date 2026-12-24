/**
 * P1711 review round 5h (Opus F3): signing out ends this person's calls BEFORE the network sign-out, which deletes the
 * login session the calls server checks; bounded, so a request that hangs never holds the sign-out.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ order: [] as string[], signOut: vi.fn() }));

vi.mock('@/lib/supabase', () => ({
  supabase: { auth: { signOut: (...a: unknown[]) => { h.order.push('network'); return h.signOut(...a); } } },
}));
vi.mock('@/lib/canvas-link-token', () => ({ clearLinkTokens: () => { h.order.push('link-tokens'); } }));
vi.mock('@/lib/offline-read-cache', () => ({
  clearOfflineReadCacheWithin: () => { h.order.push('cache'); return Promise.resolve(); },
}));

import { SIGN_OUT_ANSWER_BOUND_MS, signOut } from '@/app/data/sign-out';
import { signOut as signOutFromApi } from '@/app/data/api';
import { onBeforeSignOut, SIGN_OUT_MARK_MS, signOutsStarted, signOutUnderWay, whileSigningOut } from '@/app/data/before-sign-out';

const off: (() => void)[] = [];
beforeEach(() => {
  h.order.length = 0;
  h.signOut.mockReset().mockResolvedValue({ error: null });
});
afterEach(() => {
  off.splice(0).forEach((f) => f());
  vi.useRealTimers();
});

describe('P1711 sign-out ends the calls first (review round 5h, Opus F3)', () => {
  it('a registered step runs, and its request settles, before the network sign-out', async () => {
    off.push(onBeforeSignOut(async () => {
      h.order.push('calls:start');
      await Promise.resolve();
      h.order.push('calls:sent');
    }));
    await signOut();
    expect(h.order.indexOf('calls:sent')).toBeGreaterThan(-1);
    expect(h.order.indexOf('calls:sent')).toBeLessThan(h.order.indexOf('network'));
    expect(h.signOut).toHaveBeenCalledTimes(1);
  });
  it('a step that hangs holds the sign-out for at most 2 seconds', async () => {
    vi.useFakeTimers();
    off.push(onBeforeSignOut(() => new Promise(() => {})));
    const done = signOut();
    await vi.advanceTimersByTimeAsync(1_999);
    expect(h.signOut).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(h.signOut).toHaveBeenCalledTimes(1);
  });
  it('a step that fails does not stop the sign-out', async () => {
    off.push(onBeforeSignOut(() => Promise.reject(new Error('offline'))));
    off.push(onBeforeSignOut(() => { throw new Error('sync'); }));
    await signOut();
    expect(h.signOut).toHaveBeenCalledTimes(1);
  });
  it('a removed step does not run', async () => {
    const step = vi.fn();
    onBeforeSignOut(step)();
    await signOut();
    expect(step).not.toHaveBeenCalled();
  });
  it('P1848: a sign-out the server did not answer still ends the session on this device', async () => {
    h.signOut.mockResolvedValueOnce({ error: new Error('offline') });
    await signOut();
    expect(h.signOut.mock.calls).toEqual([[{ scope: 'local' }]]); // P1912: this device only
  });
  it('P1848: a server that never answers holds the sign-out for a bounded time, then this device is signed out', async () => {
    vi.useFakeTimers();
    h.signOut.mockImplementation(() => new Promise(() => {}));
    const done = signOut();
    await vi.advanceTimersByTimeAsync(SIGN_OUT_ANSWER_BOUND_MS);
    expect(h.signOut.mock.calls).toEqual([[{ scope: 'local' }]]); // P1912: this device only
    await vi.advanceTimersByTimeAsync(SIGN_OUT_ANSWER_BOUND_MS);
    await done;
  });
  it('control: the scope is passed on, and api.ts still exports the same sign-out', async () => {
    await signOut({ scope: 'local' });
    expect(h.signOut).toHaveBeenCalledWith({ scope: 'local' });
    expect(signOutFromApi).toBe(signOut);
  });
});

// Review round 5m coverage (Gemini 5): Call and Accept read this mark, so it must cover the whole sign-out, network
// request included, and clear whether the sign-out succeeds or fails (a failed one leaves the person signed in).
describe('P1711 a sign-out is marked under way until it settles (review round 5m coverage, Gemini 5)', () => {
  it('marked from the first step to the end of the network sign-out, then cleared', async () => {
    const seen: boolean[] = [];
    off.push(onBeforeSignOut(() => { seen.push(signOutUnderWay()); }));
    let finish: (v: { error: null }) => void = () => {};
    h.signOut.mockImplementation(() => new Promise((r) => { seen.push(signOutUnderWay()); finish = r; }));
    expect(signOutUnderWay()).toBe(false);
    const done = signOut();
    await vi.waitFor(() => expect(h.signOut).toHaveBeenCalledTimes(1));
    expect(seen).toEqual([true, true]);
    expect(signOutUnderWay()).toBe(true);
    finish({ error: null });
    await done;
    expect(signOutUnderWay()).toBe(false);
  });
  it('a failed sign-out clears the mark too', async () => {
    h.signOut.mockRejectedValue(new Error('offline'));
    await expect(signOut()).rejects.toThrow('offline');
    expect(signOutUnderWay()).toBe(false);
  });
  // Review round 5n (Opus 2): the network sign-out has no timeout of its own, so one that hangs must not leave Call and
  // Accept doing nothing until a reload. The mark clears after SIGN_OUT_MARK_MS; the count of sign-outs begun stays, so a
  // request waiting to retry still drops.
  it('a sign-out that hangs is marked for SIGN_OUT_MARK_MS at most, and still counts as begun', async () => {
    vi.useFakeTimers();
    let settle: () => void = () => {};
    const before = signOutsStarted();
    const done = whileSigningOut(() => new Promise<void>((r) => { settle = r; }));
    expect(signOutUnderWay()).toBe(true);
    await vi.advanceTimersByTimeAsync(SIGN_OUT_MARK_MS - 1);
    expect(signOutUnderWay(), 'control: still marked just before the bound').toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(signOutUnderWay()).toBe(false);
    expect(signOutsStarted()).toBe(before + 1);
    settle();
    await done;
    expect(signOutUnderWay(), 'settling later does not unmark twice (a second sign-out would read as none)').toBe(false);
    const again = whileSigningOut(() => new Promise<void>(() => {}));
    expect(signOutUnderWay()).toBe(true);
    await vi.advanceTimersByTimeAsync(SIGN_OUT_MARK_MS);
    void again;
    expect(signOutUnderWay()).toBe(false);
  });
});
