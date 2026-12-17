/**
 * P1875: a unit test whose supabase mock has no working realtime must never fail on the live positions channel, however slowly it runs.
 * The store subscribes a moment after a card starts watching; under CI load a component test outlives that delay, and a mock without
 * realtime then threw from the timer ("supabase.channel is not a function"): every test passed and the run exited 1.
 * The guard lives in src/tests/setup.tsx. A mock WITH realtime must still get the real subscription, so the guard cannot work by
 * silencing every channel.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Chain = { on: (...a: unknown[]) => Chain; subscribe: (cb: (status: string) => void) => Chain };
type Client = { channel?: (name: string) => unknown; removeChannel?: (c: unknown) => Promise<unknown> };
// The factory returns this object itself, so a test can take the `supabase` export away after import.
const mod = vi.hoisted(() => ({ supabase: {} as Client }) as { supabase?: Client });
vi.mock('@/lib/supabase', () => mod);

import { livePointPositions } from '@/app/data/live-point-positions';

const working = () => {
  const names: string[] = [];
  const removed: unknown[] = [];
  const chain: Chain = { on: () => chain, subscribe: () => chain };
  const client: Client = {
    channel: (name: string) => {
      names.push(name);
      return chain;
    },
    removeChannel: async (c: unknown) => {
      removed.push(c);
      return 'ok';
    },
  };
  return { client, names, removed };
};

/** A card watches a point until the store has subscribed, then goes away until the store has let the channel go. */
const watchThenLeave = () => {
  const stop = livePointPositions.watch('me', 'point-1', 'owner-1', () => undefined);
  vi.runAllTimers();
  stop();
  vi.runAllTimers();
};

beforeEach(() => {
  vi.useFakeTimers();
  mod.supabase = {};
});
afterEach(() => {
  livePointPositions.resetForTests();
  vi.useRealTimers();
});

describe('P1875: the live positions channel in a test whose supabase has no working realtime', () => {
  // First: without the guard, a failing case below leaves a half-stopped channel in the store, which would then land on this client.
  // With the guard nothing is left behind and the order does not matter.
  it('a supabase WITH realtime still gets the real subscription and its removal (the guard does not silence every channel)', () => {
    const { client, names, removed } = working();
    mod.supabase = client;
    watchThenLeave();
    expect(names).toHaveLength(1);
    expect(names[0]).toMatch(/^point-positions:/);
    expect(removed).toHaveLength(1);
  });

  it('no channel at all: a card left watching past the resubscribe delay throws nothing', () => {
    expect(watchThenLeave).not.toThrow();
  });

  it('a channel mock that returns nothing (a bare vi.fn()): throws nothing', () => {
    mod.supabase = { channel: vi.fn(), removeChannel: vi.fn(async () => 'ok') };
    expect(watchThenLeave).not.toThrow();
  });

  it('a chain with no subscribe: throws nothing', () => {
    const half = { on: () => half }; // `.subscribe is not a function`
    mod.supabase = { channel: () => half, removeChannel: async () => 'ok' };
    expect(watchThenLeave).not.toThrow();
  });

  it('realtime taken away between subscribing and leaving: leaving the point throws nothing', () => {
    const { client, names } = working();
    mod.supabase = client;
    const stop = livePointPositions.watch('me', 'point-1', 'owner-1', () => undefined);
    vi.runAllTimers();
    expect(names).toHaveLength(1);
    mod.supabase = {}; // the test swaps its mock while the channel is open
    stop();
    expect(() => vi.runAllTimers()).not.toThrow();
  });

  it('a channel but no removeChannel: no channel is opened, and leaving the point throws nothing', () => {
    const { client, names } = working();
    mod.supabase = { channel: client.channel };
    expect(watchThenLeave).not.toThrow();
    expect(names).toHaveLength(0); // a channel that could never be removed is not opened
  });

  it("an error thrown by the store's own handler is never swallowed, even a TypeError (that is the code under test)", async () => {
    const chain: Chain = { on: () => chain, subscribe: (cb) => (cb('SUBSCRIBED'), chain) }; // joins at once, inside the call
    mod.supabase = { channel: () => chain, removeChannel: async () => 'ok' };
    const { subscribeToPositions } = await import('@/app/data/live-point-positions-service');
    const handlerBug = new TypeError("Cannot read properties of undefined (reading 'on')");
    const state = () => {
      throw handlerBug;
    };
    expect(() => subscribeToPositions(['point-1'], { change: () => undefined, remove: () => undefined, state })).toThrow(handlerBug);
  });

  it('any other error from the client is rethrown', () => {
    mod.supabase = {
      channel: () => {
        throw new Error('boom');
      },
      removeChannel: async () => 'ok',
    };
    livePointPositions.watch('me', 'point-1', 'owner-1', () => undefined);
    expect(() => vi.runAllTimers()).toThrow('boom');
  });

  it('no `supabase` export on the mock at all: throws nothing', () => {
    delete mod.supabase;
    expect(watchThenLeave).not.toThrow();
  });
});
