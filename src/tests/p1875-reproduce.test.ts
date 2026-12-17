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

/** Longer than any resubscribe delay the store uses. */
const PAST_RESUBSCRIBE = 5_000;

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

/** A card watches a point past the resubscribe delay, then goes away past it again. */
const watchThenLeave = () => {
  const stop = livePointPositions.watch('me', 'point-1', 'owner-1', () => undefined);
  vi.advanceTimersByTime(PAST_RESUBSCRIBE);
  stop();
  vi.advanceTimersByTime(PAST_RESUBSCRIBE);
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
  // First, so it runs before any case that (without the guard) leaves a half-stopped channel behind.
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

  it('a working channel but no removeChannel: leaving the point throws nothing', () => {
    const { client, names } = working();
    mod.supabase = { channel: client.channel };
    expect(watchThenLeave).not.toThrow();
    expect(names).toHaveLength(1); // it did subscribe; only the unsubscribe had nothing to call
  });

  it('no `supabase` export on the mock at all: throws nothing', () => {
    delete mod.supabase;
    expect(watchThenLeave).not.toThrow();
  });
});
