import { describe, it, expect, vi } from 'vitest';

const bounded = vi.hoisted(() => vi.fn(<T,>(p: Promise<T>) => p));
vi.mock('@/lib/load-with-deadline', () => ({ withDeadline: bounded, LOAD_DEADLINE_MS: 15_000 }));

import * as onDemand from '@/app/data/load-on-demand';

describe('P1587: every service loaded at first use goes through the deadline', () => {
  it('each loader is bounded (a stalled download cannot leave a screen waiting forever)', async () => {
    const loaders = Object.entries(onDemand).filter(([name]) => name.endsWith('Module'));
    expect(loaders.length).toBeGreaterThanOrEqual(8);
    for (const [name, load] of loaders) {
      bounded.mockClear();
      await (load as () => Promise<unknown>)();
      expect(bounded, name).toHaveBeenCalledTimes(1);
    }
  });
});
